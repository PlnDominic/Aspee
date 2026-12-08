'use client';

import React, { useMemo, useState } from 'react';
import Modal from './Modal';
import { Search } from 'lucide-react';
import { formatWithBulk } from '@/lib/unitConversions';

interface LocationStockModalProps {
    isOpen: boolean;
    onClose: () => void;
    location: { id: string; name: string } | null;
    rows: any[];
}

export default function LocationStockModal({ isOpen, onClose, location, rows }: LocationStockModalProps) {
    const [search, setSearch] = useState('');

    const items = useMemo(() => {
        if (!location) return [];
        const query = search.trim().toLowerCase();
        return rows
            .filter(r => (r.locations[location.id] || 0) > 0)
            .filter(r => !query || `${r.product_name} ${r.sku}`.toLowerCase().includes(query))
            .sort((a, b) => String(a.product_name).localeCompare(String(b.product_name)));
    }, [rows, location, search]);

    const totalUnits = items.reduce((sum, r) => sum + (r.locations[location?.id ?? ''] || 0), 0);

    const handleClose = () => {
        setSearch('');
        onClose();
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={location?.name ?? 'Location stock'}
            subtitle={`${items.length} items · ${totalUnits.toLocaleString()} units on hand`}
            width={720}
        >
            <div className="loc-stock-search">
                <Search size={14} />
                <input
                    type="text"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search item or SKU..."
                />
            </div>
            <div className="loc-stock-table-wrap">
                <table className="loc-stock-table">
                    <thead>
                        <tr>
                            <th>Item</th>
                            <th>SKU</th>
                            <th>Type</th>
                            <th className="loc-stock-num">Qty on hand</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.length === 0 ? (
                            <tr><td colSpan={4} className="loc-stock-empty">No items found at this location</td></tr>
                        ) : items.map(r => {
                            const qty = r.locations[location!.id] || 0;
                            return (
                                <tr key={r.product_id}>
                                    <td className="loc-stock-name">{r.product_name}</td>
                                    <td>{r.sku || '-'}</td>
                                    <td>{r.material_type || '-'}</td>
                                    <td className="loc-stock-num">
                                        {formatWithBulk(qty, r.unit, r.bulk_unit, r.bulk_to_base_ratio)}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </Modal>
    );
}
