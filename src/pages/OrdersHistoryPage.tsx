import { useMemo, useState } from 'react';
import { ArrowLeft, Download, Eye, ImageDown, Pencil, Printer, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge, type BadgeTone } from '../components/ui/StatusBadge';
import { cancelOrder, deleteOrder } from '../services/firestoreService';
import { extractPenFromProductName, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { getInvoicePaymentStatus } from '../utils/invoiceStatus';
import {
  downloadInvoiceImage,
  downloadInvoicePdf,
  downloadPaymentReceiptImage,
  downloadPaymentReceiptPdf,
} from '../utils/transactionDocuments';
import { DEFAULT_FARM_INFO, DEFAULT_GENERAL_SETTINGS } from '../services/farmConfigService';
import { userFriendlyError } from '../utils/userFriendlyError';

function settlementTone(status: string): BadgeTone {
  switch (status) {
    case 'Paid':
      return 'success';
    case 'Partially Paid':
      return 'warning';
    case 'Unpaid':
      return 'danger';
    case 'Cancelled':
      return 'neutral';
    default:
      return 'info';
  }
}

export function OrdersHistoryPage({ mode }: { mode: 'sales' | 'purchases' }) {
  const isSales = mode === 'sales';
  const pageBase = isSales ? '/sales' : '/purchases';
  const navigate = useNavigate();
  const { confirm } = useDialog();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const {
    recentOrders: orders,
    recentPayments: payments,
    customers,
    farmConfig,
    fullHistoryLoaded,
    loadFullHistory,
    refreshSummariesAndRecent,
  } = useFarmData();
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
  const [actionError, setActionError] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<(typeof orders)[number] | null>(null);

  const authorizedOrders = useMemo(
    () =>
      orders.filter((order) => {
        const orderIsSales =
          order.orderType === 'Sale' ||
          order.orderType === 'Return' ||
          (order.orderType === 'Other' && order.partyType !== 'supplier');
        return (
          isSales === orderIsSales &&
          order.items.every(
            (item) => !item.productName.startsWith('Pen ') || hasUnitAccess(extractPenFromProductName(item.productName))
          )
        );
      }),
    [orders, hasUnitAccess, isSales]
  );

  const filteredOrders = useMemo(
    () =>
      authorizedOrders
        .filter((order) => {
          if (filterType && order.orderType !== filterType) return false;
          if (filterPartyType && (order.partyType || (order.orderType === 'Purchase' ? 'supplier' : 'customer')) !== filterPartyType)
            return false;
          if (filterCustomer && String(order.customerId) !== filterCustomer) return false;
          if (
            filterSearch &&
            !`${order.invoiceId} ${order.purchaseId} ${order.notes} ${order.items.map((item) => item.productName).join(' ')}`
              .toLowerCase()
              .includes(filterSearch.toLowerCase())
          )
            return false;
          if (filterFromDate && order.recordDate < filterFromDate) return false;
          if (filterToDate && order.recordDate > filterToDate) return false;
          if (filterStatus && getInvoicePaymentStatus(order, payments, orders).status !== filterStatus) return false;
          return true;
        })
        .sort((a, b) => b.recordDate.localeCompare(a.recordDate) || b.purchaseId - a.purchaseId),
    [authorizedOrders, payments, orders, filterType, filterPartyType, filterCustomer, filterSearch, filterFromDate, filterToDate, filterStatus]
  );

  function customerFor(order: (typeof filteredOrders)[number]) {
    return customers.find((entry) => entry.customerId === order.customerId);
  }

  function invoicePayments(order: (typeof filteredOrders)[number]) {
    const invoiceRef = order.invoiceId || String(order.purchaseId);
    return payments.filter(
      (payment) =>
        payment.customerId === order.customerId &&
        (payment.allocations?.some(
          (allocation) => allocation.invoiceId === invoiceRef || allocation.invoiceId === String(order.purchaseId)
        ) ||
          (!payment.allocations?.length && payment.purchaseId === order.purchaseId))
    );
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
    void downloadInvoiceImage({
      order,
      customer: customerFor(order),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
      settlement: getInvoicePaymentStatus(order, payments, orders),
    });
  }

  function downloadReceiptPng(payment: (typeof payments)[number], order: (typeof filteredOrders)[number]) {
    void downloadPaymentReceiptImage({
      payment,
      customer: customerFor(order),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
    });
  }

  async function handleCancelOrder(order: (typeof filteredOrders)[number]) {
    if (!profile) return;
    const confirmed = await confirm({
      title: `Cancel ${order.invoiceId || `#${order.purchaseId}`}?`,
      message: 'The order remains in history and its summary and stock impact will be reversed.',
      confirmLabel: 'Cancel Order',
      tone: 'danger',
    });
    if (!confirmed) return;
    setActionError('');
    setBusyId(order.id);
    try {
      await cancelOrder(order.id, profile.email, profile.role);
      await refreshSummariesAndRecent();
    } catch (error) {
      setActionError(userFriendlyError(error, 'cancel this order'));
    } finally {
      setBusyId('');
    }
  }

  async function handleDeleteOrder(order: (typeof filteredOrders)[number]) {
    if (!profile) return;
    const confirmed = await confirm({
      title: `Delete ${order.invoiceId || `#${order.purchaseId}`}?`,
      message: 'This permanently deletes the transaction record and reverses its balances. This cannot be undone.',
      confirmLabel: 'Delete Order',
      tone: 'danger',
    });
    if (!confirmed) return;
    setActionError('');
    setBusyId(order.id);
    try {
      await deleteOrder(order.id, profile.email, profile.role);
      if (selectedOrder?.id === order.id) setSelectedOrder(null);
      await refreshSummariesAndRecent();
    } catch (error) {
      setActionError(userFriendlyError(error, 'delete this order'));
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <button
          type="button"
          onClick={() => navigate(pageBase)}
          className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-700 hover:text-emerald-900 dark:text-emerald-400 dark:hover:text-emerald-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to {isSales ? 'Sales' : 'Purchases'}
        </button>

        <PageHeader
          eyebrow={isSales ? 'Commercial Ledger' : 'Procurement Ledger'}
          title={isSales ? 'Sales History' : 'Purchase History'}
          description={`Search ${isSales ? 'sales, returns, customers,' : 'purchases, suppliers,'} products, and dates.`}
          actions={
            !fullHistoryLoaded ? (
              <button type="button" onClick={loadFullHistory} className="erp-btn-secondary">
                Load Full History
              </button>
            ) : undefined
          }
        />
      </div>

      {actionError && (
        <p role="alert" className="erp-banner-error">
          {actionError}
        </p>
      )}

      <section className="erp-card overflow-hidden">
        <div className="grid grid-cols-1 gap-2.5 border-b border-slate-200 p-4 dark:border-slate-800 sm:grid-cols-2 xl:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={filterSearch}
              onChange={(e) => setFilterSearch(e.target.value)}
              placeholder="Search invoice, transaction, product…"
              className="erp-input !pl-9"
            />
          </div>
          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="erp-select">
            {isSales ? (
              <>
                <option value="">All sales & returns</option>
                <option value="Sale">Sale</option>
                <option value="Return">Return</option>
                <option value="Other">Other customer transaction</option>
              </>
            ) : (
              <>
                <option value="">All purchases</option>
                <option value="Purchase">Purchase</option>
                <option value="Other">Other supplier transaction</option>
              </>
            )}
          </select>
          <select value={filterPartyType} onChange={(e) => setFilterPartyType(e.target.value)} className="erp-select">
            <option value="">{isSales ? 'Customers' : 'Suppliers'}</option>
            <option value="customer">Customers</option>
            <option value="supplier">Suppliers</option>
          </select>
          <select value={filterCustomer} onChange={(e) => setFilterCustomer(e.target.value)} className="erp-select">
            <option value="">{isSales ? 'All customers' : 'All suppliers'}</option>
            {customers.map((customer) => (
              <option key={customer.customerId} value={customer.customerId}>
                {customer.companyName}
              </option>
            ))}
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="erp-select">
            <option value="">All settlement statuses</option>
            <option value="Unpaid">Unpaid</option>
            <option value="Partially Paid">Partially paid</option>
            <option value="Paid">Paid</option>
            <option value="Cancelled">Cancelled</option>
            <option value="Draft">Draft</option>
          </select>
          <FormattedDateInput
            value={filterFromDate}
            onChange={setFilterFromDate}
            dateFormat={dateFormat}
            aria-label="From date"
            className="erp-input"
          />
          <FormattedDateInput
            value={filterToDate}
            onChange={setFilterToDate}
            dateFormat={dateFormat}
            aria-label="To date"
            className="erp-input"
          />
        </div>

        <p className="border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1721] dark:text-slate-400">
          {filteredOrders.length} transactions{!fullHistoryLoaded ? ' in the current history cache' : ''}
        </p>

        <div className="overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Invoice / ID</th>
                <th>Date</th>
                <th>Type</th>
                <th>Settlement</th>
                <th>{isSales ? 'Customer' : 'Supplier'}</th>
                <th className="text-right">Items</th>
                <th className="text-right">Total</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500 dark:text-slate-400">
                    No transactions match these filters.
                  </td>
                </tr>
              ) : (
                filteredOrders.slice(0, 100).map((order) => {
                  const customerName =
                    customers.find((customer) => customer.customerId === order.customerId)?.companyName ||
                    `#${order.customerId}`;
                  const settlement = getInvoicePaymentStatus(order, payments, orders);
                  return (
                    <tr
                      key={order.id}
                      tabIndex={0}
                      aria-label={`Open invoice details for ${order.invoiceId || order.purchaseId}`}
                      onClick={() => setSelectedOrder(order)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedOrder(order);
                        }
                      }}
                      className="cursor-pointer focus:outline-none"
                    >
                      <td className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedOrder(order);
                          }}
                          className="inline-flex items-center gap-1.5 hover:underline"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {order.invoiceId || `#${order.purchaseId}`}
                        </button>
                      </td>
                      <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDisplayDate(order.recordDate, dateFormat)}
                      </td>
                      <td className="text-slate-700 dark:text-slate-300">{order.orderType}</td>
                      <td>
                        <StatusBadge tone={settlementTone(settlement.status)}>{settlement.status}</StatusBadge>
                      </td>
                      <td className="font-medium text-slate-900 dark:text-slate-100">{customerName}</td>
                      <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">{order.items.length}</td>
                      <td className="text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                        {formatNaira(order.totalAmount)}
                      </td>
                      <td className="space-x-2 whitespace-nowrap">
                        {canEdit && settlement.status !== 'Cancelled' && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              navigate(`${pageBase}?edit=${encodeURIComponent(order.id)}`);
                            }}
                            className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          title="Open the print dialog for a physical printer"
                          onClick={(event) => {
                            event.stopPropagation();
                            printInvoice(order, 'print');
                          }}
                          className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print
                        </button>
                        <button
                          type="button"
                          title="Download a PDF file"
                          onClick={(event) => {
                            event.stopPropagation();
                            printInvoice(order, 'download');
                          }}
                          className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                        <button
                          type="button"
                          title="Download a PNG image"
                          onClick={(event) => {
                            event.stopPropagation();
                            downloadInvoicePng(order);
                          }}
                          className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400"
                        >
                          <ImageDown className="h-3.5 w-3.5" />
                          PNG
                        </button>
                        {canCancel && settlement.status !== 'Cancelled' && (
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleCancelOrder(order);
                            }}
                            className="text-amber-700 hover:underline disabled:opacity-50 dark:text-amber-400"
                          >
                            Cancel
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleDeleteOrder(order);
                            }}
                            className="text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredOrders.length > 100 && (
          <p className="border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Showing 100 of {filteredOrders.length}. Add search or date filters to narrow the list.
          </p>
        )}
      </section>

      <Modal
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        eyebrow={
          selectedOrder?.orderType === 'Return'
            ? 'Credit note'
            : isSales
              ? 'Sales invoice'
              : 'Purchase invoice'
        }
        title={selectedOrder ? selectedOrder.invoiceId || `#${selectedOrder.purchaseId}` : ''}
        subtitle={
          selectedOrder
            ? `${formatDisplayDate(selectedOrder.recordDate, dateFormat)} · ${getInvoicePaymentStatus(selectedOrder, payments, orders).status}`
            : undefined
        }
        maxWidthClass="max-w-4xl"
        footer={
          selectedOrder ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => printInvoice(selectedOrder, 'print')}
                  className="erp-btn-primary"
                >
                  <Printer className="h-4 w-4" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => printInvoice(selectedOrder, 'download')}
                  className="erp-btn-secondary"
                >
                  <Download className="h-4 w-4" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => downloadInvoicePng(selectedOrder)}
                  className="erp-btn-secondary"
                >
                  <ImageDown className="h-4 w-4" />
                  Download PNG
                </button>
              </div>
              <button type="button" onClick={() => setSelectedOrder(null)} className="erp-btn-secondary">
                Close
              </button>
            </div>
          ) : undefined
        }
      >
        {selectedOrder && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isSales ? 'Customer' : 'Supplier'}
                </p>
                <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {customerFor(selectedOrder)?.companyName || 'Account not found'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {customerFor(selectedOrder)?.contactPerson || customerFor(selectedOrder)?.businessPhone || '—'}
                </p>
              </div>

              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Invoice Date
                </p>
                <p className="mt-1 font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatDisplayDate(selectedOrder.recordDate, dateFormat)}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  Due {formatDisplayDate(selectedOrder.dueDate || selectedOrder.recordDate, dateFormat)}
                </p>
              </div>

              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total · Balance Due
                </p>
                <p className="mt-1 font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatNaira(selectedOrder.totalAmount)}
                </p>
                <p className="mt-1 font-mono text-xs font-medium text-amber-700 tabular-nums dark:text-amber-400">
                  {formatNaira(getInvoicePaymentStatus(selectedOrder, payments, orders).outstanding)} outstanding
                </p>
              </div>
            </div>

            <div className="erp-table-wrap">
              <table className="erp-table min-w-[540px]">
                <thead>
                  <tr>
                    <th>Product / Service</th>
                    <th className="text-right">Qty</th>
                    <th className="text-right">Unit price</th>
                    <th className="text-right">Discount</th>
                    <th className="text-right">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrder.items.map((item, index) => (
                    <tr key={`${item.productName}-${index}`}>
                      <td className="font-medium text-slate-900 dark:text-slate-100">{item.productName}</td>
                      <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {item.quantity.toLocaleString()}
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatNaira(item.unitPrice)}
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {formatNaira(item.discount)}
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatNaira(item.totalPrice)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-[#0F1721]">
                  <tr>
                    <td colSpan={4} className="px-3.5 py-3 text-right font-bold text-slate-700 dark:text-slate-300">
                      Total
                    </td>
                    <td className="px-3.5 py-3 text-right font-mono text-base font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                      {formatNaira(selectedOrder.totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {selectedOrder.notes && (
              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Notes
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">
                  {selectedOrder.notes}
                </p>
              </div>
            )}

            {invoicePayments(selectedOrder).length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Payments against this invoice
                </h3>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {invoicePayments(selectedOrder).map((payment) => (
                    <div
                      key={payment.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3"
                    >
                      <div>
                        <p className="font-medium text-slate-900 tabular-nums dark:text-slate-100">
                          {formatDisplayDate(payment.paymentDate, dateFormat)} ·{' '}
                          <span className="font-mono">{formatNaira(payment.amountPaid)}</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {payment.paymentType === 'refund' ? 'Bank refund' : 'Receipt'} #
                          {String(payment.paymentId).padStart(6, '0')} · {payment.paymentChannel}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => printReceipt(payment, selectedOrder, 'print')}
                          className="erp-btn-secondary !px-2.5 !py-1.5 text-xs"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => printReceipt(payment, selectedOrder, 'download')}
                          className="erp-btn-secondary !px-2.5 !py-1.5 text-xs"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadReceiptPng(payment, selectedOrder)}
                          className="erp-btn-secondary !px-2.5 !py-1.5 text-xs"
                        >
                          <ImageDown className="h-3.5 w-3.5" />
                          PNG
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
