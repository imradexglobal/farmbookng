import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { History, Minus, Plus, Search, ShoppingBag, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { saveOrder } from '../services/firestoreService';
import type { OrderItem, OrderType, Product } from '../types/farm';
import { extractPenFromProductName, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { numberToWordsNaira } from '../utils/numberToWords';
import { formatTransactionReference, getNextLocalSequence, validateOrderItems } from '../utils/transactionValidation';
import { getInvoicePaymentStatus } from '../utils/invoiceStatus';
import { userFriendlyError } from '../utils/userFriendlyError';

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

  const sectionOrders = orders.filter((order) =>
    isSales
      ? order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier')
      : order.orderType === 'Purchase' || (order.orderType === 'Other' && order.partyType === 'supplier')
  );
  const nextPurchaseId = editingId
    ? orders.find((order) => order.id === editingId)?.purchaseId || getNextLocalSequence(sectionOrders.map((order) => order.purchaseId))
    : getNextLocalSequence(sectionOrders.map((order) => order.purchaseId));
  const invoicePreview = editingId ? invoiceId : orderType ? formatTransactionReference(orderType, nextPurchaseId) : 'Select order type';

  useEffect(() => {
    const requestedId = searchParams.get('edit');
    const order = requestedId ? orders.find((candidate) => candidate.id === requestedId) : undefined;
    if (!order || editingId === order.id) return;
    const orderIsSales = order.orderType === 'Sale' || order.orderType === 'Return' || (order.orderType === 'Other' && order.partyType !== 'supplier');
    if ((isSales !== orderIsSales) || !canEditOrder) {
      setFormError('This transaction does not belong to this page or your account cannot edit it.');
      navigate(pageBase, { replace: true });
      return;
    }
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

  const allMatchingCount = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    if (!query) return 0;
    return visibleProducts.filter((product) => `${product.productName} ${product.category}`.toLowerCase().includes(query)).length;
  }, [visibleProducts, productSearch]);

  const orderTotal = useMemo(() => items.reduce((s, it) => s + it.totalPrice, 0), [items]);
  const editingOrder = editingId ? orders.find((order) => order.id === editingId) : undefined;
  const editingSettlement = editingOrder ? getInvoicePaymentStatus(editingOrder, payments, orders) : null;
  const visibleParties = customers.filter(
    (customer) => !customer.partyType || customer.partyType === 'both' || customer.partyType === (isSales ? 'customer' : 'supplier')
  );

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
    if (editingId && !canEditOrder) {
      setFormError(`You do not have permission to edit ${isSales ? 'sales' : 'purchases'}.`);
      return;
    }
    if (!editingId && !canCreateOrder) {
      setFormError(`You do not have permission to create ${isSales ? 'sales' : 'purchases'}.`);
      return;
    }
    if ((isSales && !['Sale', 'Return', 'Other'].includes(orderType)) || (!isSales && !['Purchase', 'Other'].includes(orderType))) {
      setFormError('The transaction type does not match this page.');
      return;
    }
    if (!orderType) {
      setFormError('Select an order type before saving.');
      return;
    }
    if (!customerId) {
      setFormError('Select a customer or supplier before saving.');
      return;
    }
    setFormError('');
    setSuccessMessage('');
    const issues = validateOrderItems(items, orderType, orderTotal);
    const eggIssues =
      orderType === 'Sale'
        ? items
            .filter((item) => item.productName.startsWith('Pen '))
            .flatMap((item) => {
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
      if (!returnOfInvoiceId) {
        allIssues.push({ field: 'returnOfInvoiceId', message: 'Select the original sale invoice for this return.' });
      } else if (!original) {
        allIssues.push({ field: 'returnOfInvoiceId', message: 'The original sale invoice was not found or is not eligible for return.' });
      } else {
        items.forEach((item) => {
          const originalItem = original.items.find((candidate) => candidate.productName === item.productName);
          if (!originalItem || item.quantity > originalItem.quantity) {
            allIssues.push({ field: item.productName, message: `${item.productName}: return quantity cannot exceed the original sale quantity.` });
          }
        });
      }
      if (original) {
        const otherReturns = orders
          .filter(
            (order) =>
              order.id !== editingId &&
              order.orderType === 'Return' &&
              order.status !== 'Cancelled' &&
              order.status !== 'Draft' &&
              (order.returnOfInvoiceId === original.invoiceId || order.returnOfInvoiceId === String(original.purchaseId))
          )
          .reduce((sum, order) => sum + order.totalAmount, 0);
        if (orderTotal > original.totalAmount - otherReturns + 0.005) {
          allIssues.push({
            field: 'returnOfInvoiceId',
            message: `Returns against ${original.invoiceId} cannot exceed its remaining value of ${formatNaira(Math.max(0, original.totalAmount - otherReturns))}.`,
          });
        }
      }
    }
    if (editingId) {
      const previous = orders.find((order) => order.id === editingId);
      if (previous) {
        const settlement = getInvoicePaymentStatus(previous, payments, orders);
        if (customerId !== previous.customerId && (settlement.paid > 0.005 || settlement.credits > 0.005)) {
          allIssues.push({
            field: 'customerId',
            message: 'This order has payments or return credits. Keep its current customer, or resolve those transactions before changing the customer.',
          });
        }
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

  const orderTypeOptions: Array<{ value: OrderType; label: string }> = isSales
    ? [
        { value: 'Sale', label: 'Sale' },
        { value: 'Return', label: 'Return' },
        { value: 'Other', label: 'Other' },
      ]
    : [
        { value: 'Purchase', label: 'Purchase' },
        { value: 'Other', label: 'Other' },
      ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow={isSales ? 'Commercial · Point of Sale' : 'Procurement · Stock Intake'}
          title={isSales ? 'Sales' : 'Purchases'}
          description={isSales ? 'Record customer sales, credit returns, and invoice lines.' : 'Record supplier purchases and incoming feed or medication stock.'}
          actions={
            <>
              <button
                type="button"
                onClick={() => navigate(`${pageBase}/history`)}
                className="erp-btn-secondary"
              >
                <History className="h-4 w-4" />
                {isSales ? 'Sales' : 'Purchase'} History ({sectionOrders.length})
              </button>
              {editingId && canCreateOrder && (
                <button type="button" onClick={resetForm} className="erp-btn-secondary">
                  <Plus className="h-4 w-4" />
                  New {isSales ? 'Sale' : 'Purchase'}
                </button>
              )}
            </>
          }
        />
      </div>

      {/* Frozen Mobile Order Type & Quick History Bar */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1.5">
          <div
            className={`grid flex-1 gap-1 rounded-xl border border-[var(--erp-border)] bg-[var(--erp-surface)] p-1 ${
              orderTypeOptions.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
            }`}
            role="group"
            aria-label="Order type"
          >
            {orderTypeOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setOrderType(opt.value)}
                aria-pressed={orderType === opt.value}
                className={`h-7 rounded-lg px-2 text-xs font-semibold transition ${
                  orderType === opt.value
                    ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {editingId && canCreateOrder && (
            <button
              type="button"
              onClick={resetForm}
              className="erp-btn-secondary h-9 shrink-0 px-2.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" /> New
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(`${pageBase}/history`)}
            aria-label={`${isSales ? 'Sales' : 'Purchase'} history (${sectionOrders.length})`}
            className="erp-btn-secondary h-9 shrink-0 px-2.5 text-xs tabular-nums"
          >
            <History className="h-3.5 w-3.5" />
            <span>{sectionOrders.length}</span>
          </button>
        </div>
      </div>

      {(editingId && canEditOrder) || (!editingId && canCreateOrder) ? (
        <form onSubmit={handleSave} className="erp-card space-y-4 p-4 sm:space-y-5 sm:p-5">
          {editingId && editingSettlement && (editingSettlement.paid > 0.005 || editingSettlement.credits > 0.005) && (
            <div role="note" className="erp-banner-warning text-xs sm:text-sm">
              <p className="font-semibold">Invoice correction for a transaction with settlement activity</p>
              <p className="mt-1 leading-relaxed">
                This invoice has {formatNaira(editingSettlement.paid + editingSettlement.credits)} already covered by payments or credits. If the correct price is higher, edit and save the invoice; the difference will remain outstanding. If the correct price is lower, edit and save the corrected invoice; the excess will remain as customer credit. If quantity must be reversed, use a Return/Credit Note linked to the original invoice with the corrected quantity and price.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <div className="hidden md:block">
              <label className="erp-label">Order Type</label>
              <select
                required
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as OrderType | '')}
                className="erp-select"
              >
                {isSales ? (
                  <>
                    <option value="Sale">Sale</option>
                    <option value="Return">Return</option>
                    <option value="Other">Other (customer)</option>
                  </>
                ) : (
                  <>
                    <option value="Purchase">Purchase</option>
                    <option value="Other">Other (supplier)</option>
                  </>
                )}
              </select>
            </div>

            <div className="col-span-2 md:col-span-1 xl:order-3">
              <label className="erp-label">{orderType === 'Purchase' ? 'Supplier' : 'Customer'}</label>
              <select
                required
                value={customerId || ''}
                onChange={(e) => setCustomerId(Number(e.target.value))}
                className="erp-select h-9 text-sm sm:h-10"
              >
                <option value="">Select {orderType === 'Purchase' ? 'supplier' : 'customer'}…</option>
                {visibleParties.map((c) => (
                  <option key={c.customerId} value={c.customerId}>
                    {c.companyName}
                  </option>
                ))}
              </select>
            </div>

            <div className="xl:order-2">
              <label className="erp-label">Date</label>
              <FormattedDateInput
                required
                value={recordDate}
                onChange={(date) => {
                  setRecordDate(date);
                  if (!dueDate || dueDate === recordDate) setDueDate(date);
                }}
                dateFormat={dateFormat}
                className="erp-input h-9 text-xs font-semibold tabular-nums sm:h-10 sm:text-sm sm:font-normal"
              />
            </div>

            <div className="xl:order-5">
              <label className="erp-label">Due Date</label>
              <FormattedDateInput
                value={dueDate || recordDate}
                onChange={setDueDate}
                dateFormat={dateFormat}
                className="erp-input h-9 text-xs font-semibold tabular-nums sm:h-10 sm:text-sm sm:font-normal"
              />
            </div>

            <div className="xl:order-4">
              <label className="erp-label">Invoice ID</label>
              <input
                type="text"
                readOnly
                value={invoicePreview}
                className="erp-input h-9 font-mono text-xs font-semibold sm:h-10 sm:text-sm"
              />
            </div>

            <div className="xl:order-6">
              <label className="erp-label">Delivered By</label>
              <input
                type="text"
                value={deliveredBy}
                onChange={(e) => setDeliveredBy(e.target.value)}
                placeholder="Driver / staff"
                className="erp-input h-9 text-sm sm:h-10"
              />
            </div>
          </div>

          {orderType === 'Return' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-500/30 dark:bg-amber-500/10 sm:p-3.5">
              <label className="erp-label text-amber-800 dark:text-amber-300">Original Sale Invoice</label>
              <select
                required
                value={returnOfInvoiceId}
                onChange={(e) => setReturnOfInvoiceId(e.target.value)}
                className="erp-select h-9 text-sm sm:h-10"
              >
                <option value="">Select invoice to return</option>
                {orders
                  .filter((order) => order.orderType === 'Sale' && order.status !== 'Cancelled')
                  .map((order) => (
                    <option key={order.id} value={order.invoiceId}>
                      {order.invoiceId} — {formatDisplayDate(order.recordDate, dateFormat)}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Product Quick-Add */}
          <div className="space-y-2">
            <label className="erp-label">
              Find product{' '}
              <span className="font-normal text-slate-400 dark:text-slate-500">
                ({visibleProducts.length.toLocaleString()} available)
              </span>
            </label>
            <div className="relative max-w-2xl">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                disabled={!orderType}
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
                placeholder={orderType ? 'Search product name or category…' : 'Select an order type first'}
                className="erp-input h-9 !pl-9 text-sm sm:h-10"
              />
            </div>
            {productSearch.trim() && (
              <div className="max-h-60 max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-[#121B25]">
                {matchingProducts.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">No matching products.</p>
                ) : (
                  matchingProducts.map((product) => {
                    const alreadyAdded = items.some((it) => it.productName === product.productName);
                    return (
                      <button
                        type="button"
                        key={product.productId}
                        disabled={alreadyAdded}
                        onClick={() => {
                          addProductLine(product);
                          setProductSearch('');
                        }}
                        className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left transition-colors last:border-0 hover:bg-emerald-50/70 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:hover:bg-emerald-500/10 sm:px-3.5 sm:py-2.5"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100 sm:text-sm">
                            {product.productName}
                            {alreadyAdded && (
                              <span className="ml-2 text-xs font-normal text-slate-400">(Added)</span>
                            )}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">{product.category}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-emerald-700 tabular-nums dark:text-emerald-400 sm:text-sm">
                          {formatNaira(isSales ? product.listPrice : product.standardCost)}
                        </span>
                      </button>
                    );
                  })
                )}
                {allMatchingCount > 25 && (
                  <p className="border-t border-slate-100 p-2 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Showing first 25 of {allMatchingCount} results. Refine your search.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Line Items */}
          {items.length > 0 ? (
            <>
              {/* Mobile Line Item Cards */}
              <div className="space-y-2.5 md:hidden">
                {items.map((it, idx) => (
                  <section key={it.productName} className="erp-card-muted space-y-2.5 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">{it.productName}</h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{it.category}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        aria-label={`Remove ${it.productName}`}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 active:bg-red-50 dark:border-red-500/30 dark:bg-[#131C26] dark:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 items-end gap-2.5">
                      <div>
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Qty
                        </span>
                        <div className="flex h-9 items-stretch overflow-hidden rounded-lg border border-slate-300 bg-white dark:border-slate-700 dark:bg-[#0F1721]">
                          <button
                            type="button"
                            aria-label={`Decrease quantity for ${it.productName}`}
                            disabled={it.quantity <= 1}
                            onClick={() => updateLine(idx, { quantity: Math.max(0.01, Number((it.quantity - 1).toFixed(2))) })}
                            className="flex w-8 shrink-0 items-center justify-center border-r border-slate-200 text-slate-600 active:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="0.01"
                            value={it.quantity}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            className="min-w-0 flex-1 bg-transparent px-1 text-center text-sm font-bold text-slate-900 tabular-nums focus:outline-none dark:text-slate-100"
                          />
                          <button
                            type="button"
                            aria-label={`Increase quantity for ${it.productName}`}
                            onClick={() => updateLine(idx, { quantity: Number((it.quantity + 1).toFixed(2)) })}
                            className="flex w-8 shrink-0 items-center justify-center border-l border-slate-200 text-slate-600 active:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Unit Price (₦)
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          value={it.unitPrice}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) })}
                          className="erp-input mt-1 h-9 px-2.5 text-right text-sm font-semibold tabular-nums"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 items-end gap-2.5">
                      <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Discount (₦)
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          value={it.discount}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => updateLine(idx, { discount: Number(e.target.value) })}
                          className="erp-input mt-1 h-9 px-2.5 text-right text-sm tabular-nums"
                        />
                      </label>
                      <div className="flex h-9 items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 dark:border-emerald-500/25 dark:bg-emerald-500/10">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Line</span>
                        <strong className="font-mono text-xs font-bold text-emerald-800 tabular-nums dark:text-emerald-300">
                          {formatNaira(it.totalPrice)}
                        </strong>
                      </div>
                    </div>
                  </section>
                ))}
              </div>

              {/* Desktop Line Item Table */}
              <div className="erp-table-wrap hidden md:block">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="text-right">Qty</th>
                      <th className="text-right">Unit Price (₦)</th>
                      <th className="text-right">Discount (₦)</th>
                      <th className="text-right">Total (₦)</th>
                      <th className="w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, idx) => (
                      <tr key={it.productName}>
                        <td className="font-medium text-slate-900 dark:text-slate-100">
                          {it.productName}
                          <span className="block text-xs text-slate-500 dark:text-slate-400">{it.category}</span>
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={it.quantity}
                            onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            className="erp-input !w-24 text-right tabular-nums"
                          />
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={it.unitPrice}
                            onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) })}
                            className="erp-input !w-32 text-right tabular-nums"
                          />
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={it.discount}
                            onChange={(e) => updateLine(idx, { discount: Number(e.target.value) })}
                            className="erp-input !w-28 text-right tabular-nums"
                          />
                        </td>
                        <td className="text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {formatNaira(it.totalPrice)}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => setItems(items.filter((_, i) => i !== idx))}
                            aria-label={`Remove ${it.productName}`}
                            className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3.5 py-5 text-xs text-slate-500 dark:border-slate-700/80 dark:bg-slate-900/40 dark:text-slate-400 sm:px-4 sm:py-6 sm:text-sm">
              <ShoppingBag className="h-4 w-4 shrink-0 text-slate-400 sm:h-5 sm:w-5" />
              <span>Search and add one or more products above to build this {isSales ? 'invoice' : 'purchase order'}.</span>
            </div>
          )}

          <div>
            <label className="erp-label">Transaction Notes (optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Waybill number, delivery details, or settlement instructions…"
              className="erp-input h-9 text-sm sm:h-10"
            />
          </div>

          {formError && (
            <p role="alert" className="erp-banner-error">
              {formError}
            </p>
          )}
          {successMessage && (
            <p role="status" className="erp-banner-success">
              {successMessage}
            </p>
          )}

          {/* Frozen Bottom Order Total & Post Bar */}
          <div className="sticky bottom-[calc(3.25rem+1px+env(safe-area-inset-bottom))] z-20 -mx-4 flex items-center justify-between gap-3 rounded-b-[0.875rem] border-t border-slate-200 bg-white/95 px-4 py-2.5 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur dark:border-slate-800 dark:bg-[#121A24]/95 dark:shadow-[0_-4px_16px_rgba(0,0,0,0.35)] sm:-mx-5 sm:px-5 md:static md:mx-0 md:bg-transparent md:px-0 md:pb-0 md:pt-4 md:shadow-none md:backdrop-blur-none">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 sm:text-xs">
                Order Total <span className="sm:hidden">· {items.length} {items.length === 1 ? 'item' : 'items'}</span>
              </span>
              <div className="truncate text-lg font-bold text-emerald-700 tabular-nums dark:text-emerald-400 sm:text-2xl">
                {formatNaira(orderTotal)}
              </div>
              <span className="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
                {numberToWordsNaira(orderTotal)}
              </span>
            </div>
            <button type="submit" disabled={saving} className="erp-btn-primary h-9 shrink-0 px-4 text-xs shadow-sm sm:h-auto sm:px-5 sm:py-2 sm:text-sm">
              <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              {saving ? 'Saving...' : editingId ? 'Update Order' : `Post ${orderType || mainType}`}
            </button>
          </div>
        </form>
      ) : (
        <div className="erp-card p-6 text-sm text-slate-600 dark:text-slate-300">
          {formError || 'Your account can view order history but cannot create or edit transactions.'}
        </div>
      )}
    </div>
  );
}
