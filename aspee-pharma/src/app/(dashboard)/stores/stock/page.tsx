'use client';

import React, { useState } from 'react';
import PageHeader from '@/components/PageHeader';
import DataTable from '@/components/DataTable';
import StatCard from '@/components/StatCard';
import StatusBadge from '@/components/StatusBadge';
import EntityLink from '@/components/EntityLink';
import { Boxes, Package, AlertTriangle, MapPin, Download, RefreshCw, Send, PackagePlus } from 'lucide-react';
import { formatWithBulk } from '@/lib/unitConversions';
import { supabase } from '@/lib/supabase';
import { useFetch, useAction } from '@/lib/hooks';
import { logAudit } from '@/lib/auditLog';
import { toast } from 'sonner';
import SendToMDModal from '@/components/SendToMDModal';
import OpeningStockModal from '@/components/OpeningStockModal';
import LocationStockModal from '@/components/LocationStockModal';

interface Location {
    id: string;
    name: string;
    type: string;
}

interface StockRow {
    product_id: string;
    product_name: string;
    sku: string;
    unit: string;
    bulk_unit: string | null;
    bulk_to_base_ratio: number | null;
    material_type: string;
    reorder_level: number;
    locations: Record<string, number>;
    total: number;
    approved_qty: number;
    status: string;
}

interface StockData {
    rows: StockRow[];
    locations: Location[];
}

export default function StockLevelsPage() {
    const [filterType, setFilterType] = useState<string>('All');
    const [isReportModalOpen, setIsReportModalOpen] = useState(false);
    const [isOpeningStockOpen, setIsOpeningStockOpen] = useState(false);
    const [selectedLocation, setSelectedLocation] = useState<Location | null>(null);

    const { data: stockData, isLoading: loading, refetch } = useFetch<StockData>(
        ['stock-levels-matrix'],
        async () => {
            const [locRes, prodRes, stockRes, qaRes] = await Promise.all([
                supabase.from('stock_locations').select('*').order('name'),
                supabase.from('products').select('id, name, sku, unit, bulk_unit, bulk_to_base_ratio, material_type, reorder_level').order('name'),
                supabase.from('stock_levels').select('product_id, location_id, qty_on_hand'),
                supabase.from('grn_items').select('product_id, quantity_received').eq('qa_status', 'Approved'),
            ]);

            if (locRes.error) throw locRes.error;
            if (prodRes.error) throw prodRes.error;
            if (stockRes.error) throw stockRes.error;
            if (qaRes.error) throw qaRes.error;

            const locs = locRes.data || [];
            const products = prodRes.data || [];
            const levels = stockRes.data || [];
            const qaItems = qaRes.data || [];

            // Build a lookup: product_id -> location_id -> qty
            const stockMap: Record<string, Record<string, number>> = {};
            for (const level of levels) {
                if (!stockMap[level.product_id]) stockMap[level.product_id] = {};
                stockMap[level.product_id][level.location_id] =
                    (stockMap[level.product_id][level.location_id] || 0) + Number(level.qty_on_hand || 0);
            }

            // Build lookup for approved QA qty
            const approvedMap: Record<string, number> = {};
            for (const item of qaItems) {
                approvedMap[item.product_id] = (approvedMap[item.product_id] || 0) + (item.quantity_received || 0);
            }

            // Build rows for every product
            const rows: StockRow[] = products.map(product => {
                const locQtys = stockMap[product.id] || {};
                const locationValues: Record<string, number> = {};
                let total = 0;

                for (const loc of locs) {
                    const qty = locQtys[loc.id] || 0;
                    locationValues[loc.id] = qty;
                    total += qty;
                }

                const approved_qty = approvedMap[product.id] || 0;

                const reorder = product.reorder_level || 0;
                let status = 'Adequate';
                if (total === 0) {
                    status = 'Out of Stock';
                } else if (reorder > 0 && total <= reorder) {
                    status = 'Low';
                } else if (reorder > 0 && total <= reorder * 1.5) {
                    status = 'Warning';
                }

                return {
                    product_id: product.id,
                    product_name: product.name,
                    sku: product.sku,
                    unit: product.unit,
                    bulk_unit: product.bulk_unit ?? null,
                    bulk_to_base_ratio: product.bulk_to_base_ratio ?? null,
                    material_type: product.material_type,
                    reorder_level: reorder,
                    locations: locationValues,
                    total,
                    approved_qty,
                    status,
                };
            });

            return { data: { rows, locations: locs }, error: null };
        }
    );

    const stockRows = stockData?.rows ?? [];
    const locations = stockData?.locations ?? [];

    // Opening stock entry — a one-off way to set the physical count for a
    // product/location/batch directly, bypassing GRN/transfer/sales workflow.
    // Sets stock_levels.qty_on_hand to the counted value (not additive) and
    // logs the resulting delta as a normal stock movement so it stays auditable.
    type OpeningStockInput = {
        product_id: string;
        location_id: string;
        batch_number: string;
        expiry_date: string | null;
        counted_qty: number;
        notes: string;
    };

    const applyOpeningStockRow = async (input: OpeningStockInput) => {
        const { data: existing, error: fetchError } = await supabase
            .from('stock_levels')
            .select('id, qty_on_hand')
            .eq('product_id', input.product_id)
            .eq('location_id', input.location_id)
            .eq('batch_number', input.batch_number)
            .maybeSingle();
        if (fetchError) throw fetchError;

        const oldQty = Number(existing?.qty_on_hand || 0);
        const newQty = input.counted_qty;
        const delta = newQty - oldQty;

        if (existing) {
            const { error } = await supabase
                .from('stock_levels')
                .update({
                    qty_on_hand: newQty,
                    expiry_date: input.expiry_date,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', existing.id);
            if (error) throw error;
        } else {
            const { error } = await supabase
                .from('stock_levels')
                .insert([{
                    product_id: input.product_id,
                    location_id: input.location_id,
                    batch_number: input.batch_number,
                    expiry_date: input.expiry_date,
                    qty_on_hand: newQty,
                }]);
            if (error) throw error;
        }

        if (delta !== 0) {
            const { error: moveError } = await supabase
                .from('stock_movements')
                .insert([{
                    product_id: input.product_id,
                    movement_type: delta > 0 ? 'IN' : 'OUT',
                    quantity: Math.abs(delta),
                    reference_type: 'Adjustment',
                    batch_number: input.batch_number,
                    expiry_date: input.expiry_date,
                    notes: `Opening stock entry: ${oldQty.toLocaleString()} → ${newQty.toLocaleString()}${input.notes ? ` — ${input.notes}` : ''}`,
                }]);
            if (moveError) throw moveError;
        }

        await logAudit({
            action: 'UPDATE',
            module: 'Stock Inventory',
            description: `Opening stock entry: set to ${newQty.toLocaleString()} (was ${oldQty.toLocaleString()})`,
            record_id: existing?.id,
            record_type: 'stock_levels',
            old_values: { qty_on_hand: oldQty },
            new_values: { qty_on_hand: newQty, batch_number: input.batch_number, notes: input.notes },
        });
    };

    const saveOpeningStock = useAction<
        OpeningStockInput[],
        { succeeded: number; failed: { row: number; message: string }[] }
    >({
        mutationFn: async (rows) => {
            const failed: { row: number; message: string }[] = [];
            let succeeded = 0;

            // Sequential, not Promise.all — rows can target the same
            // product/location/batch (e.g. corrected twice in one batch), and
            // concurrent writes to the same stock_levels row would race.
            for (let i = 0; i < rows.length; i++) {
                try {
                    await applyOpeningStockRow(rows[i]);
                    succeeded++;
                } catch (err: any) {
                    failed.push({ row: i, message: err.message || 'Failed to save' });
                }
            }

            return { succeeded, failed };
        },
        invalidateKeys: ['stock-levels-matrix', 'stock_movements'],
        onSuccess: (result) => {
            if (result.failed.length === 0) {
                toast.success(`Opening stock recorded for ${result.succeeded} item${result.succeeded === 1 ? '' : 's'}`);
            }
        },
    });

    const materialTypes = ['All', ...Array.from(new Set(stockRows.map(r => r.material_type).filter(Boolean)))];
    const filteredRows = filterType === 'All' ? stockRows : stockRows.filter(r => r.material_type === filterType);

    const stats = {
        totalProducts: stockRows.length,
        totalUnits: stockRows.reduce((sum, r) => sum + r.total, 0),
        lowStock: stockRows.filter(r => r.status === 'Low' || r.status === 'Warning').length,
        outOfStock: stockRows.filter(r => r.status === 'Out of Stock').length,
    };

    const statusVariant = (s: string): 'success' | 'warning' | 'danger' | 'default' => {
        switch (s) {
            case 'Adequate': return 'success';
            case 'Warning': return 'warning';
            case 'Low': return 'warning';
            case 'Out of Stock': return 'danger';
            default: return 'default';
        }
    };

    const handleExport = () => {
        if (filteredRows.length === 0) return;
        const locHeaders = locations.map(l => l.name);
        const headers = ['Product', 'SKU', 'Unit', 'Type', ...locHeaders, 'Total', 'Approved Qty', 'Reorder Level', 'Status'];
        const csvContent = [
            headers.join(','),
            ...filteredRows.map(r => [
                `"${r.product_name}"`,
                `"${r.sku}"`,
                `"${r.unit}"`,
                `"${r.material_type}"`,
                ...locations.map(l => r.locations[l.id] || 0),
                r.total,
                r.approved_qty,
                r.reorder_level,
                `"${r.status}"`
            ].join(','))
        ].join('\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', `stock_inventory_${new Date().toISOString().split('T')[0]}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    // Build dynamic columns based on locations
    const columns = [
        {
            key: 'product_name',
            label: 'Product',
            render: (v: any, row: any) => (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <EntityLink href={`/stores/products?search=${encodeURIComponent(v)}`}>{v}</EntityLink>
                    <span style={{ fontSize: 10, color: 'var(--slate-400)' }}>{row.material_type}</span>
                    <div style={{ display: 'flex', gap: 8, marginTop: 1 }}>
                        <EntityLink
                            href={`/stores/sales-movements?search=${encodeURIComponent(v)}`}
                            subtle
                            title="View sales movements for this product"
                        >
                            Sales movements ↗
                        </EntityLink>
                        <EntityLink
                            href={`/stores/transfers?search=${encodeURIComponent(v)}`}
                            subtle
                            title="View transfers for this product"
                        >
                            Transfers ↗
                        </EntityLink>
                    </div>
                </div>
            )
        },
        {
            key: 'sku',
            label: 'SKU',
            render: (v: any) => (
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>{v}</span>
            )
        },
        {
            key: 'unit',
            label: 'Unit',
            render: (_v: any, row: any) => (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 11, fontWeight: 600 }}>{row.unit}</span>
                    {row.bulk_unit && row.bulk_to_base_ratio && (
                        <span style={{ fontSize: 10, color: 'var(--primary-600)', fontWeight: 500 }}>
                            1 {row.bulk_unit} = {row.bulk_to_base_ratio} {row.unit}
                        </span>
                    )}
                </div>
            ),
        },
        // Dynamic location columns
        ...locations.map(loc => ({
            key: `loc_${loc.id}`,
            label: loc.name,
            render: (_: any, row: any) => {
                const qty = row.locations[loc.id] || 0;
                return (
                    <span style={{
                        fontWeight: 600,
                        color: qty === 0 ? 'var(--slate-300)' : 'var(--slate-700)',
                    }}>
                        {qty.toLocaleString()}
                    </span>
                );
            }
        })),
        {
            key: 'total',
            label: 'Total Stock',
            render: (v: any, row: any) => (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontWeight: 700, color: 'var(--slate-900)', fontSize: 12 }}>
                        {(v as number).toLocaleString()} {row.unit}
                    </span>
                    {row.bulk_unit && row.bulk_to_base_ratio && (() => {
                        const whole = Math.floor((v as number) / row.bulk_to_base_ratio);
                        const remainder = Math.round((v as number) - whole * row.bulk_to_base_ratio);
                        return (
                            <span style={{ fontSize: 10, color: 'var(--primary-600)', fontWeight: 600 }}>
                                ≈ {whole.toLocaleString()} {row.bulk_unit}{remainder > 0 ? `, ${remainder.toLocaleString()} ${row.unit}` : ''}
                            </span>
                        );
                    })()}
                </div>
            )
        },
        {
            key: 'approved_qty',
            label: 'Approved Qty',
            render: (v: any) => (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontWeight: 700, color: 'var(--success)', fontSize: 12 }}>
                        {(v as number).toLocaleString()}
                    </span>
                    <span style={{ fontSize: 9, color: 'var(--slate-400)', fontWeight: 500 }}>Quality Release</span>
                </div>
            )
        },
        {
            key: 'reorder_level',
            label: 'Reorder Lvl',
            render: (v: any) => (
                <span style={{ color: 'var(--slate-500)' }}>{v || '-'}</span>
            )
        },
        {
            key: 'status',
            label: 'Status',
            render: (v: any) => (
                <StatusBadge status={v} variant={statusVariant(v)} />
            )
        },
    ];

    return (
        <div className="animate-fade-in">
            <PageHeader
                title="Stock Inventory"
                subtitle="Real-time inventory levels across all locations"
                breadcrumbs={[
                    { label: 'Stores', href: '/stores/products' },
                    { label: 'Stock Inventory' },
                ]}
                actions={
                    <div style={{ display: 'flex', gap: 10 }}>
                        <button
                            onClick={() => setIsReportModalOpen(true)}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '10px 16px',
                                borderRadius: 10,
                                background: 'linear-gradient(135deg, #0f766e, #14b8a6)',
                                color: 'white',
                                fontSize: 13,
                                fontWeight: 700,
                                border: 'none',
                                cursor: 'pointer',
                            }}
                        >
                            <Send size={15} /> Send Weekly Report
                        </button>
                        <button
                            onClick={() => setIsOpeningStockOpen(true)}
                            title="One-time entry of stock already physically on hand"
                            style={{
                                display: 'flex', alignItems: 'center', gap: 8,
                                padding: '9px 16px', borderRadius: 8,
                                border: '1px solid #fde68a', background: '#fffbeb',
                                fontSize: 11, fontWeight: 600, color: '#92400e',
                                cursor: 'pointer',
                            }}
                        >
                            <PackagePlus size={16} /> Enter Opening Stock
                        </button>
                        <button
                            onClick={() => refetch()}
                            style={{
                                display: 'flex', alignItems: 'center', gap: 8,
                                padding: '9px 16px', borderRadius: 8,
                                border: '1px solid var(--slate-200)', background: 'var(--card-bg)',
                                fontSize: 11, fontWeight: 500, color: 'var(--slate-700)',
                                cursor: 'pointer',
                            }}
                        >
                            <RefreshCw size={16} /> Refresh
                        </button>
                        <button
                            onClick={handleExport}
                            disabled={filteredRows.length === 0}
                            style={{
                                display: 'flex', alignItems: 'center', gap: 8,
                                padding: '9px 16px', borderRadius: 8,
                                border: '1px solid var(--slate-200)', background: 'var(--card-bg)',
                                fontSize: 11, fontWeight: 500, color: 'var(--slate-700)',
                                cursor: 'pointer', opacity: filteredRows.length === 0 ? 0.5 : 1,
                            }}
                        >
                            <Download size={16} /> Export
                        </button>
                    </div>
                }
            />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
                <StatCard title="Total Products" value={stats.totalProducts.toString()} icon={<Package size={20} />} color="blue" />
                <StatCard title="Total Units in Stock" value={stats.totalUnits.toLocaleString()} icon={<Boxes size={20} />} color="teal" />
                <StatCard title="Low Stock Items" value={stats.lowStock.toString()} icon={<AlertTriangle size={20} />} color="amber" />
                <StatCard title="Out of Stock" value={stats.outOfStock.toString()} icon={<AlertTriangle size={20} />} color="red" />
            </div>

            {/* Location summary cards */}
            {locations.length > 0 && (
                <div style={{
                    display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap',
                }}>
                    {locations.map(loc => {
                        const locTotal = stockRows.reduce((sum, r) => sum + (r.locations[loc.id] || 0), 0);
                        const itemCount = stockRows.filter(r => (r.locations[loc.id] || 0) > 0).length;
                        return (
                            <button
                                type="button"
                                key={loc.id}
                                onClick={() => setSelectedLocation(loc)}
                                title="View items at this location"
                                className="loc-card"
                                style={{
                                    flex: '1 1 180px',
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                    font: 'inherit',
                                    background: 'var(--card-bg)',
                                    borderRadius: 10,
                                    border: '1px solid var(--slate-200)',
                                    padding: '14px 18px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 12,
                                }}
                            >
                                <div style={{
                                    width: 36, height: 36, borderRadius: 8,
                                    background: 'var(--primary-50)', color: 'var(--primary-500)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                }}>
                                    <MapPin size={18} />
                                </div>
                                <div>
                                    <p style={{ fontSize: 11, fontWeight: 600, color: 'var(--slate-800)', margin: 0 }}>{loc.name}</p>
                                    <p style={{ fontSize: 10, color: 'var(--slate-400)', margin: 0 }}>
                                        {locTotal.toLocaleString()} units &middot; {itemCount} items
                                    </p>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Material type filter tabs */}
            {materialTypes.length > 1 && (
                <div style={{
                    display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap',
                }}>
                    {materialTypes.map(type => (
                        <button
                            key={type}
                            onClick={() => setFilterType(type)}
                            style={{
                                padding: '6px 14px',
                                borderRadius: 20,
                                border: filterType === type ? 'none' : '1px solid var(--slate-200)',
                                background: filterType === type
                                    ? 'linear-gradient(135deg, var(--primary-600), var(--primary-500))'
                                    : 'white',
                                color: filterType === type ? 'white' : 'var(--slate-600)',
                                fontSize: 11,
                                fontWeight: filterType === type ? 600 : 400,
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                            }}
                        >
                            {type}
                        </button>
                    ))}
                </div>
            )}

            <DataTable
                columns={columns}
                data={filteredRows as unknown as Record<string, unknown>[]}
                loading={loading}
                searchPlaceholder="Search by product name, SKU, or type..."
                emptyMessage="No stock records found"
            />

            <SendToMDModal
                isOpen={isReportModalOpen}
                onClose={() => setIsReportModalOpen(false)}
                department="Stores"
            />

            <LocationStockModal
                isOpen={!!selectedLocation}
                onClose={() => setSelectedLocation(null)}
                location={selectedLocation}
                rows={stockRows}
            />

            <OpeningStockModal
                isOpen={isOpeningStockOpen}
                onClose={() => setIsOpeningStockOpen(false)}
                onSave={data => saveOpeningStock.mutateAsync(data)}
            />
        </div>
    );
}
