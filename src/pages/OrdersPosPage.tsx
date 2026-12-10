import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { saveOrder } from '../services/firestoreService';
import type { OrderItem, OrderType, Product } from '../types/farm';
import { extractPenFromProductName, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { numberToWordsNaira } from '../utils/numberToWords';
import { formatTransactionReference, getNextLocalSequence, validateOrderItems } from '../utils/transactionValidation';
import { getInvoicePaymentStatus } from '../utils/invoiceStatus';

export function OrdersPosPage({ mode }: { mode: 'sales' | 'purchases' }) {
  const isSales = mode === 'sales';
  const pageBase = isSales ? '/sales' : '/purchases';
  const mainType: OrderType = isSales ? 'Sale' : 'Purchase';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const canCreateOrder = hasPerm(isSales ? 'can_create_sales' : 'can_create_purchases');
  const canEditOrder = hasPerm(isSales ? 'can_edit_sales' : 'can_edit_purchases');
  const { recentOrders: orders, recentPayments: payments, customers, products, summaries, farmConfig, refreshSummariesAndRecent } =
    useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const visibleProducts = useMemo(
    () =>
      products.filter((p) =>
        p.productName.startsWith('Pen ') ? hasUnitAccess(extractPenFromProductName(p.productName)) : true
      ),
    [products, hasUnitAccess]
  );

  const [editingId, setEditingId] = useState<string | null>(null);

  const [orderType, setOrderType] = useState<OrderType | ''>(mainType);
  const [recordDate, setRecordDate] = useState(new Date().toISOString().slice(0, 10));
  const [customerId, setCustomerId] = useState<number>(0);
  const [invoiceId, setInvoiceId] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [returnOfInvoiceId, setReturnOfInvoiceId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [deliveredBy, setDeliveredBy] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<OrderItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const sectionOrders = orders.filter((order) => isSales
    ? order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier')
    : order.orderType === 'Purchase' || (order.orderType === 'Other' && order.partyType === 'supplier'));
  const nextPurchaseId = editingId
    ? orders.find((order) => order.id === editingId)?.purchaseId || getNextLocalSequence(sectionOrders.map((order) => order.purchaseId))
    : getNextLocalSequence(sectionOrders.map((order) => order.purchaseId));
  const invoicePreview = editingId ? invoiceId : orderType ? formatTransactionReference(orderType, nextPurchaseId) : 'Select order type';

  useEffect(() => {
    const requestedId = searchParams.get('edit');
    const order = requestedId ? orders.find((candidate) => candidate.id === requestedId) : undefined;
    if (!order || editingId === order.id) return;
    const orderIsSales = order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier');
    if ((isSales !== orderIsSales) || !canEditOrder) { setFormError('This transaction does not belong to this page or your account cannot edit it.'); navigate(pageBase, { replace: true }); return; }
    setEditingId(order.id);
    setOrderType(order.orderType);
    setRecordDate(order.recordDate);
    setCustomerId(order.customerId ?? 0);
    setInvoiceId(order.invoiceId);
    setReturnOfInvoiceId(order.returnOfInvoiceId || '');
    setDueDate(order.dueDate || order.recordDate);
    setDeliveredBy(order.deliveredBy);
    setNotes(order.notes);
    setItems(order.items);
    navigate(pageBase, { replace: true });
  }, [orders, searchParams, editingId, navigate, canEditOrder, isSales, pageBase]);

  const matchingProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    if (!query) return [];
    return visibleProducts.filter((product) => `${product.productName} ${product.category}`.toLowerCase().includes(query)).slice(0, 25);
  }, [visibleProducts, productSearch]);

  const orderTotal = useMemo(() => items.reduce((s, it) => s + it.totalPrice, 0), [items]);
  const editingOrder = editingId ? orders.find((order) => order.id === editingId) : undefined;
  const editingSettlement = editingOrder ? getInvoicePaymentStatus(editingOrder, payments, orders) : null;
  const visibleParties = customers.filter((customer) => !customer.partyType || customer.partyType === 'both' || customer.partyType === (isSales ? 'customer' : 'supplier'));

  function addProductLine(prod: Product) {
    if (items.some((it) => it.productName === prod.productName)) return;
    const price = isSales ? prod.listPrice : prod.standardCost;
    setItems([
      ...items,
      {
        productName: prod.productName,
        productUniqueId: `${prod.productName}_${editingId || 'NEW'}`,
        category: prod.category,
        quantity: 1,
        unitPrice: price,
        discount: 0,
        totalPrice: price,
      },
    ]);
  }

  function updateLine(idx: number, patch: Partial<OrderItem>) {
    const next = [...items];
    const merged = { ...next[idx], ...patch };
    merged.totalPrice = merged.quantity * merged.unitPrice - merged.discount;
    next[idx] = merged;
    setItems(next);
  }

  function resetForm() {
    setEditingId(null);
    setOrderType(mainType);
    setCustomerId(0);
    const today = new Date().toISOString().slice(0, 10);
    setRecordDate(today);
    setDueDate(today);
    setInvoiceId('');
    setProductSearch('');
    setReturnOfInvoiceId('');
    setDeliveredBy('');
    setNotes('');
    setItems([]);
    setFormError('');
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    if (editingId && !canEditOrder) { setFormError(`You do not have permission to edit ${isSales ? 'sales' : 'purchases'}.`); return; }
    if (!editingId && !canCreateOrder) { setFormError(`You do not have permission to create ${isSales ? 'sales' : 'purchases'}.`); return; }
    if ((isSales && !['Sale', 'Return', 'Other'].includes(orderType)) || (!isSales && !['Purchase', 'Other'].includes(orderType))) { setFormError('The transaction type does not match this page.'); return; }
    if (!orderType) { setFormError('Select an order type before saving.'); return; }
    if (!customerId) { setFormError('Select a customer or supplier before saving.'); return; }
    setFormError('');
    setSuccessMessage('');
    const issues = validateOrderItems(items, orderType, orderTotal);
    const eggIssues = orderType === 'Sale'
      ? items.filter((item) => item.productName.startsWith('Pen ')).flatMap((item) => {
          const pen = extractPenFromProductName(item.productName);
          const availableEggs = summaries?.eggStoreByPen?.[pen]?.balanceEggs;
          const requestedEggs = Math.round(item.quantity * 30);
          return availableEggs !== undefined && requestedEggs > availableEggs
            ? [{ field: item.productName, message: `${item.productName}: only ${availableEggs} eggs are available.` }]
            : [];
        })
      : [];
    const allIssues = [...issues, ...eggIssues];
    if (orderType === 'Return') {
      const original = orders.find((order) => order.invoiceId === returnOfInvoiceId && order.orderType === 'Sale' && order.status !== 'Cancelled');
      if (!returnOfInvoiceId) allIssues.push({ field: 'returnOfInvoiceId', message: 'Select the original sale invoice for this return.' });
      else if (!original) allIssues.push({ field: 'returnOfInvoiceId', message: 'The original sale invoice was not found or is not eligible for return.' });
      else items.forEach((item) => {
        const originalItem = original.items.find((candidate) => candidate.productName === item.productName);
        if (!originalItem || item.quantity > originalItem.quantity) {
          allIssues.push({ field: item.productName, message: `${item.productName}: return quantity cannot exceed the original sale quantity.` });
        }
      });
      if (original) {
        const otherReturns = orders.filter((order) => order.id !== editingId && order.orderType === 'Return' && order.status !== 'Cancelled' && order.status !== 'Draft' && (order.returnOfInvoiceId === original.invoiceId || order.returnOfInvoiceId === String(original.purchaseId))).reduce((sum, order) => sum + order.totalAmount, 0);
        if (orderTotal > original.totalAmount - otherReturns + 0.005) allIssues.push({ field: 'returnOfInvoiceId', message: `Returns against ${original.invoiceId} cannot exceed its remaining value of ${formatNaira(Math.max(0, original.totalAmount - otherReturns))}.` });
      }
    }
    if (editingId) {
      const previous = orders.find((order) => order.id === editingId);
      if (previous) {
        const settlement = getInvoicePaymentStatus(previous, payments, orders);
        if (customerId !== previous.customerId && (settlement.paid > 0.005 || settlement.credits > 0.005)) {
          allIssues.push({ field: 'customerId', message: 'This order has payments or return credits. Keep its current customer, or resolve those transactions before changing the customer.' });
        }
        // Downward corrections are allowed. Any amount already paid above the
        // corrected total remains on the account as customer credit. For a
        // reversed quantity, use a Return/Credit Note linked to this invoice
        // so the stock reversal and credit are documented together.
      }
    }
    if (allIssues.length > 0) {
      setFormError(allIssues.map((issue) => issue.message).join(' '));
      return;
    }
    setSaving(true);
    try {
      const sequenceId = editingId ? orders.find((o) => o.id === editingId)?.purchaseId || nextPurchaseId : nextPurchaseId;
    const docId = editingId || `${isSales ? 'sales' : 'purchases'}_${sequenceId}`;
    const normalizedItems = items.map((it) => ({
      ...it,
      productUniqueId: `${it.productName}_${sequenceId}`,
    }));

    await saveOrder(
      {
        purchaseId: sequenceId,
        recordDate,
        orderType,
        customerId,
        partyType: !isSales ? 'supplier' : 'customer',
        status: 'Posted',
        dueDate: dueDate || recordDate,
        deliveredBy,
        invoiceId: editingId ? invoiceId : formatTransactionReference(orderType, sequenceId),
        returnOfInvoiceId: orderType === 'Return' ? returnOfInvoiceId : undefined,
        notes,
        totalAmount: normalizedItems.reduce((s, it) => s + it.totalPrice, 0),
        items: normalizedItems,
      },
      docId,
      profile.email,
      profile.role,
      !editingId
    );
    resetForm();
    await refreshSummariesAndRecent();
      setSuccessMessage(`${orderType} saved successfully.`);
    } catch (error) {
      setFormError(userFriendlyError(error, 'save this transaction'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{isSales ? 'Sales' : 'Purchases'}</h1>
          <p className="text-sm text-slate-500">{isSales ? 'Record customer sales and returns.' : 'Record supplier purchases and received stock.'}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => navigate(`${pageBase}/history`)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50">{isSales ? 'Sales' : 'Purchase'} History ({orders.filter((order) => isSales ? (order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier')) : (order.orderType === 'Purchase' || (order.orderType === 'Other' && order.partyType === 'supplier'))).length})</button>
          {editingId && canCreateOrder && (
          <button onClick={resetForm} className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white">
            + New {isSales ? 'Sale' : 'Purchase'}
          </button>
          )}
        </div>
      </div>

      {((editingId && canEditOrder) || (!editingId && canCreateOrder)) ? <form onSubmit={handleSave} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        {editingId && editingSettlement && (editingSettlement.paid > 0.005 || editingSettlement.credits > 0.005) && (
          <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-semibold">Invoice correction for a transaction with settlement activity</p>
            <p className="mt-1">This invoice has {formatNaira(editingSettlement.paid + editingSettlement.credits)} already covered by payments or credits. If the correct price is higher, edit and save the invoice; the difference will remain outstanding. If the correct price is lower, edit and save the corrected invoice; the excess will remain as customer credit. If quantity must be reversed, use a Return/Credit Note linked to the original invoice with the corrected quantity and price.</p>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Order Type</label>
            <select required value={orderType} onChange={(e) => setOrderType(e.target.value as OrderType | '')} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm">
              {isSales ? <><option value="Sale">Sale</option><option value="Return">Return</option><option value="Other">Other (customer)</option></> : <><option value="Purchase">Purchase</option><option value="Other">Other (supplier)</option></>}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
            <FormattedDateInput required value={recordDate} onChange={(date) => { setRecordDate(date); if (!dueDate || dueDate === recordDate) setDueDate(date); }} dateFormat={dateFormat} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{orderType === 'Purchase' ? 'Supplier' : 'Customer'}</label>
            <select required value={customerId || ''} onChange={(e) => setCustomerId(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm">
              <option value="">Select {orderType === 'Purchase' ? 'supplier' : 'customer'}…</option>
              {visibleParties.map((c) => (
                <option key={c.customerId} value={c.customerId}>{c.companyName}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Invoice ID</label>
            <input type="text" readOnly value={invoicePreview} className="w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Due Date</label>
            <FormattedDateInput value={dueDate || recordDate} onChange={setDueDate} dateFormat={dateFormat} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Delivered By</label>
            <input type="text" value={deliveredBy} onChange={(e) => setDeliveredBy(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          </div>
        </div>
        {orderType === 'Return' && (
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Original Sale Invoice</label>
            <select required value={returnOfInvoiceId} onChange={(e) => setReturnOfInvoiceId(e.target.value)} className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm bg-amber-50">
              <option value="">Select invoice to return</option>
              {orders.filter((order) => order.orderType === 'Sale' && order.status !== 'Cancelled').map((order) => (
                <option key={order.id} value={order.invoiceId}>{order.invoiceId} — {formatDisplayDate(order.recordDate, dateFormat)}</option>
              ))}
            </select>
          </div>
        )}

        {/* Product Quick-Add */}
        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-600">Find product <span className="font-normal text-slate-400">({visibleProducts.length.toLocaleString()} available · type to search)</span></label>
          <div className="relative max-w-2xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input disabled={!orderType} value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder={orderType ? 'Search product name or category…' : 'Select an order type first'} className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-50" />
          </div>
          {productSearch.trim() && <div className="max-h-64 max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
            {matchingProducts.length === 0 ? <p className="p-3 text-sm text-slate-500">No matching products.</p> : matchingProducts.map((product) => <button type="button" key={product.productId} onClick={() => { addProductLine(product); setProductSearch(''); }} className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2.5 text-left last:border-0 hover:bg-emerald-50">
              <span><span className="block text-sm font-medium text-slate-800">{product.productName}</span><span className="text-xs text-slate-500">{product.category}</span></span><span className="whitespace-nowrap text-sm font-semibold text-emerald-800">₦{(isSales ? product.listPrice : product.standardCost).toLocaleString()}</span>
            </button>)}
            {visibleProducts.filter((product) => `${product.productName} ${product.category}`.toLowerCase().includes(productSearch.trim().toLowerCase())).length > 25 && <p className="p-2 text-center text-xs text-slate-500">Showing first 25 results. Refine your search.</p>}
          </div>}
        </div>

        {/* Line Items */}
        {items.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left">Product</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Unit Price (₦)</th>
                  <th className="px-3 py-2 text-right">Discount (₦)</th>
                  <th className="px-3 py-2 text-right">Total (₦)</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it, idx) => (
                  <tr key={it.productName}>
                    <td className="px-3 py-2 font-medium">{it.productName}</td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0.01" step="0.01" value={it.quantity} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })} className="w-20 px-2 py-1 border rounded text-right" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="0.01" value={it.unitPrice} onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) })} className="w-28 px-2 py-1 border rounded text-right" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="0.01" value={it.discount} onChange={(e) => updateLine(idx, { discount: Number(e.target.value) })} className="w-24 px-2 py-1 border rounded text-right" />
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{formatNaira(it.totalPrice)}</td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" onClick={() => setItems(items.filter((_, i) => i !== idx))} className="text-red-500 hover:text-red-700">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <div className="text-sm">
            <span className="text-slate-500">Order Total:</span>{' '}
            <strong className="text-lg text-emerald-800">{formatNaira(orderTotal)}</strong>
            <span className="block text-xs text-slate-400">{numberToWordsNaira(orderTotal)}</span>
          </div>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium rounded-lg text-sm">
            <Plus className="w-4 h-4" /> {saving ? 'Saving...' : editingId ? 'Update Order' : `Post ${orderType}`}
          </button>
        </div>
        {formError && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{formError}</p>}
        {successMessage && <p role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-700">{successMessage}</p>}
      </form> : <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{formError || 'Your account can view order history but cannot create or edit transactions.'}</div>}

    </div>
  );
}

