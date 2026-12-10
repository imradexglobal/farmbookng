import { useMemo, useState } from 'react';
import { ArrowLeft, Download, Eye, ImageDown, Printer, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { cancelOrder, deleteOrder } from '../services/firestoreService';
import { extractPenFromProductName, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { getInvoicePaymentStatus } from '../utils/invoiceStatus';
import { downloadInvoiceImage, downloadInvoicePdf, downloadPaymentReceiptImage, downloadPaymentReceiptPdf } from '../utils/transactionDocuments';
import { DEFAULT_FARM_INFO, DEFAULT_GENERAL_SETTINGS } from '../services/farmConfigService';

export function OrdersHistoryPage({ mode }: { mode: 'sales' | 'purchases' }) {
  const isSales = mode === 'sales';
  const pageBase = isSales ? '/sales' : '/purchases';
  const navigate = useNavigate();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const { recentOrders: orders, recentPayments: payments, customers, farmConfig, fullHistoryLoaded, loadFullHistory, refreshSummariesAndRecent } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canDelete = hasPerm(isSales ? 'can_delete_sales' : 'can_delete_purchases');
  const canCancel = hasPerm(isSales ? 'can_edit_sales' : 'can_edit_purchases');
  const canEdit = canCancel;
  const [filterCustomer, setFilterCustomer] = useState('');
  const [filterPartyType, setFilterPartyType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [filterFromDate, setFilterFromDate] = useState('');
  const [filterToDate, setFilterToDate] = useState('');
  const [busyId, setBusyId] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<(typeof orders)[number] | null>(null);
  const authorizedOrders = useMemo(() => orders.filter((order) => {
    const orderIsSales = order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier');
    return isSales === orderIsSales && order.items.every((item) => !item.productName.startsWith('Pen ') || hasUnitAccess(extractPenFromProductName(item.productName)));
  }), [orders, hasUnitAccess, isSales]);
  const filteredOrders = useMemo(() => authorizedOrders.filter((order) => {
    if (filterType && order.orderType !== filterType) return false;
    if (filterPartyType && (order.partyType || (order.orderType === 'Purchase' ? 'supplier' : 'customer')) !== filterPartyType) return false;
    if (filterCustomer && String(order.customerId) !== filterCustomer) return false;
    if (filterSearch && !`${order.invoiceId} ${order.purchaseId} ${order.notes} ${order.items.map((item) => item.productName).join(' ')}`.toLowerCase().includes(filterSearch.toLowerCase())) return false;
    if (filterFromDate && order.recordDate < filterFromDate) return false;
    if (filterToDate && order.recordDate > filterToDate) return false;
    if (filterStatus && getInvoicePaymentStatus(order, payments, orders).status !== filterStatus) return false;
    return true;
  }).sort((a, b) => b.recordDate.localeCompare(a.recordDate) || b.purchaseId - a.purchaseId), [authorizedOrders, payments, filterType, filterPartyType, filterCustomer, filterSearch, filterFromDate, filterToDate, filterStatus]);

  function customerFor(order: (typeof filteredOrders)[number]) {
    return customers.find((entry) => entry.customerId === order.customerId);
  }

  function invoicePayments(order: (typeof filteredOrders)[number]) {
    const invoiceRef = order.invoiceId || String(order.purchaseId);
    return payments.filter((payment) => payment.customerId === order.customerId && (
      payment.allocations?.some((allocation) => allocation.invoiceId === invoiceRef || allocation.invoiceId === String(order.purchaseId))
      || (!payment.allocations?.length && payment.purchaseId === order.purchaseId)
    ));
  }

  function printInvoice(order: (typeof filteredOrders)[number], delivery: 'download' | 'print' = 'download') {
    downloadInvoicePdf({
      order,
      customer: customerFor(order),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
      settlement: getInvoicePaymentStatus(order, payments, orders),
      delivery,
    });
  }

  function printReceipt(payment: (typeof payments)[number], order: (typeof filteredOrders)[number], delivery: 'download' | 'print' = 'download') {
    downloadPaymentReceiptPdf({
      payment,
      customer: customerFor(order),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
      delivery,
    });
  }

  function downloadInvoicePng(order: (typeof filteredOrders)[number]) {
    void downloadInvoiceImage({ order, customer: customerFor(order), farm: farmConfig?.info ?? DEFAULT_FARM_INFO, settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS, settlement: getInvoicePaymentStatus(order, payments, orders) });
  }

  function downloadReceiptPng(payment: (typeof payments)[number], order: (typeof filteredOrders)[number]) {
    void downloadPaymentReceiptImage({ payment, customer: customerFor(order), farm: farmConfig?.info ?? DEFAULT_FARM_INFO, settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS });
  }

  return <div className="space-y-5">
    <div>
      <button type="button" onClick={() => navigate(pageBase)} className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-800 hover:text-emerald-950"><ArrowLeft className="h-4 w-4" /> Back to {isSales ? 'Sales' : 'Purchases'}</button>
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold text-slate-900">{isSales ? 'Sales History' : 'Purchase History'}</h1><p className="text-sm text-slate-500">Search {isSales ? 'sales, returns, customers,' : 'purchases, suppliers,'} products, and dates.</p></div>{!fullHistoryLoaded && <button type="button" onClick={loadFullHistory} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium hover:bg-slate-200">Load Full History</button>}</div>
    </div>
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="grid grid-cols-1 gap-2 border-b border-slate-200 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <input value={filterSearch} onChange={(e) => setFilterSearch(e.target.value)} placeholder="Search invoice, transaction, product…" className="rounded-lg border px-3 py-2 text-sm sm:col-span-2" />
        <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">{isSales ? <><option value="">All sales & returns</option><option value="Sale">Sale</option><option value="Return">Return</option><option value="Other">Other customer transaction</option></> : <><option value="">All purchases</option><option value="Purchase">Purchase</option><option value="Other">Other supplier transaction</option></>}</select>
        <select value={filterPartyType} onChange={(e) => setFilterPartyType(e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">{isSales ? 'Customers' : 'Suppliers'}</option><option value="customer">Customers</option><option value="supplier">Suppliers</option></select>
        <select value={filterCustomer} onChange={(e) => setFilterCustomer(e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">{isSales ? 'All customers' : 'All suppliers'}</option>{customers.map((customer) => <option key={customer.customerId} value={customer.customerId}>{customer.companyName}</option>)}</select>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">All settlement statuses</option><option value="Unpaid">Unpaid</option><option value="Partially Paid">Partially paid</option><option value="Paid">Paid</option><option value="Cancelled">Cancelled</option><option value="Draft">Draft</option></select>
        <FormattedDateInput value={filterFromDate} onChange={setFilterFromDate} dateFormat={dateFormat} aria-label="From date" className="rounded-lg border px-3 py-2 text-sm" />
        <FormattedDateInput value={filterToDate} onChange={setFilterToDate} dateFormat={dateFormat} aria-label="To date" className="rounded-lg border px-3 py-2 text-sm" />
      </div>
      <p className="px-4 py-2 text-xs text-slate-500">{filteredOrders.length} transactions{!fullHistoryLoaded ? ' in the current history cache' : ''}</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2.5">Invoice / ID</th><th className="px-3 py-2.5">Date</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">Settlement</th><th className="px-3 py-2.5">{isSales ? 'Customer' : 'Supplier'}</th><th className="px-3 py-2.5 text-right">Items</th><th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5">Actions</th></tr></thead>
      <tbody className="divide-y divide-slate-100">{filteredOrders.length === 0 ? <tr><td colSpan={8} className="p-8 text-center text-slate-500">No transactions match these filters.</td></tr> : filteredOrders.slice(0, 100).map((order) => { const customerName = customers.find((customer) => customer.customerId === order.customerId)?.companyName || `#${order.customerId}`; const settlement = getInvoicePaymentStatus(order, payments, orders); return <tr key={order.id} tabIndex={0} aria-label={`Open invoice details for ${order.invoiceId || order.purchaseId}`} onClick={() => setSelectedOrder(order)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedOrder(order); } }} className="cursor-pointer hover:bg-emerald-50/60 focus:bg-emerald-50 focus:outline-none"><td className="px-3 py-2.5 font-medium text-emerald-800"><button type="button" onClick={(event) => { event.stopPropagation(); setSelectedOrder(order); }} className="inline-flex items-center gap-1.5 font-semibold hover:underline"><Eye className="h-3.5 w-3.5" />{order.invoiceId || `#${order.purchaseId}`}</button></td><td className="whitespace-nowrap px-3 py-2.5">{formatDisplayDate(order.recordDate, dateFormat)}</td><td className="px-3 py-2.5">{order.orderType}</td><td className="px-3 py-2.5">{settlement.status}</td><td className="px-3 py-2.5">{customerName}</td><td className="px-3 py-2.5 text-right">{order.items.length}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(order.totalAmount)}</td><td className="space-x-2 whitespace-nowrap px-3 py-2.5">{canEdit && settlement.status !== 'Cancelled' && <button type="button" onClick={(event) => { event.stopPropagation(); navigate(`${pageBase}?edit=${encodeURIComponent(order.id)}`); }} className="font-medium text-emerald-700 hover:underline">Edit</button>}<button type="button" title="Open the print dialog for a physical printer" onClick={(event) => { event.stopPropagation(); printInvoice(order, 'print'); }} className="inline-flex items-center gap-1 text-blue-700 hover:underline"><Printer className="h-3.5 w-3.5" />Print</button><button type="button" title="Download a PDF file" onClick={(event) => { event.stopPropagation(); printInvoice(order, 'download'); }} className="inline-flex items-center gap-1 text-blue-700 hover:underline"><Download className="h-3.5 w-3.5" />PDF</button><button type="button" title="Download a PNG image" onClick={(event) => { event.stopPropagation(); downloadInvoicePng(order); }} className="inline-flex items-center gap-1 text-blue-700 hover:underline"><ImageDown className="h-3.5 w-3.5" />PNG</button>{canCancel && settlement.status !== 'Cancelled' && <button type="button" disabled={Boolean(busyId)} onClick={async (event) => { event.stopPropagation(); if (!profile || !confirm('Cancel this order? The order remains in history and its summary impact is reversed.')) return; setBusyId(order.id); try { await cancelOrder(order.id, profile.email, profile.role); await refreshSummariesAndRecent(); } finally { setBusyId(''); } }} className="text-amber-700 hover:underline">Cancel</button>}{canDelete && <button type="button" disabled={Boolean(busyId)} onClick={async (event) => { event.stopPropagation(); if (!profile || !confirm('Delete this order?')) return; setBusyId(order.id); try { await deleteOrder(order.id, profile.email, profile.role); await refreshSummariesAndRecent(); } finally { setBusyId(''); } }} className="text-red-600 hover:underline">Delete</button>}</td></tr>; })}</tbody></table></div>
      {filteredOrders.length > 100 && <p className="px-4 py-2 text-xs text-slate-500">Showing 100 of {filteredOrders.length}. Add search or date filters to narrow the list.</p>}
    </section>
    {selectedOrder && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Invoice details ${selectedOrder.invoiceId}`} onClick={() => setSelectedOrder(null)}>
      <section className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-white/95 p-4 backdrop-blur sm:p-6">
          <div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">{selectedOrder.orderType === 'Return' ? 'Credit note' : isSales ? 'Sales invoice' : 'Purchase invoice'}</p><h2 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{selectedOrder.invoiceId || `#${selectedOrder.purchaseId}`}</h2><p className="mt-1 text-sm text-slate-500">{formatDisplayDate(selectedOrder.recordDate, dateFormat)} · {getInvoicePaymentStatus(selectedOrder, payments, orders).status}</p></div>
          <div className="flex items-center gap-2"><button type="button" title="Open the print dialog for a physical printer" onClick={() => printInvoice(selectedOrder, 'print')} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><Printer className="h-4 w-4" /><span className="hidden sm:inline">Print</span><span className="sm:hidden">Print</span></button><button type="button" title="Download a PDF file" onClick={() => printInvoice(selectedOrder, 'download')} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" /><span className="hidden sm:inline">Download PDF</span><span className="sm:hidden">PDF</span></button><button type="button" title="Download a PNG image" onClick={() => downloadInvoicePng(selectedOrder)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><ImageDown className="h-4 w-4" /><span className="hidden sm:inline">Download PNG</span><span className="sm:hidden">PNG</span></button><button type="button" onClick={() => setSelectedOrder(null)} aria-label="Close invoice details" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        </header>
        <div className="space-y-5 p-4 sm:p-6">
          <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">{isSales ? 'Customer' : 'Supplier'}</p><p className="mt-1 font-semibold text-slate-900">{customerFor(selectedOrder)?.companyName || 'Account not found'}</p><p className="mt-1 text-sm text-slate-500">{customerFor(selectedOrder)?.contactPerson || customerFor(selectedOrder)?.businessPhone || ''}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Invoice date</p><p className="mt-1 font-semibold text-slate-900">{formatDisplayDate(selectedOrder.recordDate, dateFormat)}</p><p className="mt-1 text-sm text-slate-500">Due {formatDisplayDate(selectedOrder.dueDate || selectedOrder.recordDate, dateFormat)}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Total · Balance due</p><p className="mt-1 font-semibold text-slate-900">{formatNaira(selectedOrder.totalAmount)}</p><p className="mt-1 text-sm text-amber-700">{formatNaira(getInvoicePaymentStatus(selectedOrder, payments, orders).outstanding)} outstanding</p></div></div>
          <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2.5">Product / Service</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5 text-right">Unit price</th><th className="px-3 py-2.5 text-right">Discount</th><th className="px-3 py-2.5 text-right">Line total</th></tr></thead><tbody className="divide-y divide-slate-100">{selectedOrder.items.map((item, index) => <tr key={`${item.productName}-${index}`}><td className="px-3 py-3 font-medium text-slate-800">{item.productName}</td><td className="px-3 py-3 text-right">{item.quantity.toLocaleString()}</td><td className="px-3 py-3 text-right">{formatNaira(item.unitPrice)}</td><td className="px-3 py-3 text-right">{formatNaira(item.discount)}</td><td className="px-3 py-3 text-right font-semibold">{formatNaira(item.totalPrice)}</td></tr>)}</tbody><tfoot className="bg-slate-50"><tr><td colSpan={4} className="px-3 py-3 text-right font-bold text-slate-700">Total</td><td className="px-3 py-3 text-right text-base font-bold text-emerald-800">{formatNaira(selectedOrder.totalAmount)}</td></tr></tfoot></table></div>
          {selectedOrder.notes && <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{selectedOrder.notes}</p></div>}
          {invoicePayments(selectedOrder).length > 0 && <section><h3 className="mb-2 font-semibold text-slate-900">Payments against this invoice</h3><div className="divide-y rounded-xl border border-slate-200">{invoicePayments(selectedOrder).map((payment) => <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><div><p className="font-medium text-slate-800">{formatDisplayDate(payment.paymentDate, dateFormat)} · {formatNaira(payment.amountPaid)}</p><p className="text-xs text-slate-500">{payment.paymentType === 'refund' ? 'Bank refund' : 'Receipt'} #{String(payment.paymentId).padStart(6, '0')} · {payment.paymentChannel}</p></div><div className="flex gap-2"><button type="button" title="Open the print dialog for a physical printer" onClick={() => printReceipt(payment, selectedOrder, 'print')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Printer className="h-3.5 w-3.5" />Print</button><button type="button" title="Download a PDF file" onClick={() => printReceipt(payment, selectedOrder, 'download')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Download className="h-3.5 w-3.5" />PDF</button><button type="button" title="Download a PNG image" onClick={() => downloadReceiptPng(payment, selectedOrder)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><ImageDown className="h-3.5 w-3.5" />PNG</button></div></div>)}</div></section>}
        </div>
      </section>
    </div>}
  </div>;
}
