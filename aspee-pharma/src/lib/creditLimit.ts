import { supabase } from '@/lib/supabase';

export interface CreditExceededRow {
    id: string;
    name: string;
    route: string;
    sales_person: string;
    credit_limit: number;
    balance: number;
    exceeded: number;
}

const normalizeName = (name: string | null | undefined) => (name || '').trim().toLowerCase();
const isIgnoredInvoice = (status: string | null) => ['DRAFT', 'CANCELLED'].includes((status || '').trim().toUpperCase());
const isIgnoredReceipt = (status: string | null) => ['VOID', 'CANCELLED'].includes((status || '').trim().toUpperCase());

// Same definition the Customers page shows: opening balance + invoices − receipts.
export async function fetchCreditExceededCustomers() {
    const [customersRes, invoicesRes, receiptsRes] = await Promise.all([
        supabase.from('customers').select('id, name, route, sales_person, credit_limit, opening_balance, status').gt('credit_limit', 0),
        supabase.from('sales_invoices').select('customer_name, total_amount, status'),
        supabase.from('sales_receipts').select('customer_name, amount, status'),
    ]);
    const error = customersRes.error || invoicesRes.error || receiptsRes.error;
    if (error) return { data: null, error: error as Error };

    const balances = new Map<string, number>();
    (invoicesRes.data || []).forEach((inv: any) => {
        if (isIgnoredInvoice(inv.status)) return;
        const key = normalizeName(inv.customer_name);
        if (key) balances.set(key, (balances.get(key) || 0) + Number(inv.total_amount || 0));
    });
    (receiptsRes.data || []).forEach((rec: any) => {
        if (isIgnoredReceipt(rec.status)) return;
        const key = normalizeName(rec.customer_name);
        if (key) balances.set(key, (balances.get(key) || 0) - Number(rec.amount || 0));
    });

    const rows: CreditExceededRow[] = (customersRes.data || [])
        .filter((c: any) => c.status !== 'Inactive')
        .map((c: any) => {
            const balance = Number(c.opening_balance || 0) + (balances.get(normalizeName(c.name)) || 0);
            const credit_limit = Number(c.credit_limit || 0);
            return {
                id: c.id,
                name: c.name,
                route: c.route || '-',
                sales_person: c.sales_person || '-',
                credit_limit,
                balance,
                exceeded: balance - credit_limit,
            };
        })
        .filter((r) => r.exceeded > 0)
        .sort((a, b) => b.exceeded - a.exceeded);

    return { data: rows, error: null as Error | null };
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (m) => `\\${m}`);

// Outstanding balance for one customer, leaving out the invoice being edited so
// it isn't counted twice when its new credit amount is added on top.
export async function fetchCustomerBalance(customerName: string, excludeInvoiceId?: string) {
    const name = customerName.trim();
    const [customerRes, invoicesRes, receiptsRes] = await Promise.all([
        supabase.from('customers').select('opening_balance').ilike('name', escapeLike(name)).limit(1).maybeSingle(),
        supabase.from('sales_invoices').select('id, total_amount, status').ilike('customer_name', escapeLike(name)),
        supabase.from('sales_receipts').select('amount, status').ilike('customer_name', escapeLike(name)),
    ]);
    const error = customerRes.error || invoicesRes.error || receiptsRes.error;
    if (error) throw error;

    const invoiced = (invoicesRes.data || [])
        .filter((inv: any) => !isIgnoredInvoice(inv.status) && inv.id !== excludeInvoiceId)
        .reduce((sum: number, inv: any) => sum + Number(inv.total_amount || 0), 0);
    const received = (receiptsRes.data || [])
        .filter((rec: any) => !isIgnoredReceipt(rec.status))
        .reduce((sum: number, rec: any) => sum + Number(rec.amount || 0), 0);
    return Number(customerRes.data?.opening_balance || 0) + invoiced - received;
}
