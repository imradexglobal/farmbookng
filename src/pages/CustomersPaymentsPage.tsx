import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CreditCard, Download, ImageDown, MoreHorizontal, Plus, Search, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { deleteCustomerVendor, deletePayment, saveCustomerVendor, savePayment } from '../services/firestoreService';
import { buildCustomerStatement, computeCustomerBalance, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { getNextLocalSequence } from '../utils/transactionValidation';
import { getInvoicePaymentStatus } from '../utils/invoiceStatus';
import { validatePaymentAllocations, type PaymentAllocationInput } from '../utils/paymentAllocation';
import { getPaymentPartySide } from '../utils/financeReporting';
import { downloadInvoiceImage, downloadInvoicePdf, downloadPaymentReceiptImage, downloadPaymentReceiptPdf } from '../utils/transactionDocuments';
import { DEFAULT_FARM_INFO, DEFAULT_GENERAL_SETTINGS } from '../services/farmConfigService';
import type { CustomerVendor, Order, Payment } from '../types/farm';

type CustomerForm = Omit<CustomerVendor, 'id' | 'customerId'>;

const emptyCustomerForm: CustomerForm = {
  companyName: '', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '',
  openingBalance: 0, partyType: 'customer',
};

export function CustomersPaymentsPage() {
  const navigate = useNavigate();
  const routeParams = useParams<{ customerId: string }>();
  const isStatementRoute = Boolean(routeParams.customerId);
  const { profile, hasPerm } = useAuth();
  const {
    customers,
    recentOrders: orders,
    recentPayments: payments,
    summaries,
    farmConfig,
    fullHistoryLoaded,
    loadFullHistory,
    refreshSummariesAndRecent,
  } = useFarmData();
  const paymentMethods = (farmConfig?.sections.paymentMethods ?? []).filter((m) => m.active);
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canRecordPayment = hasPerm('can_create_payments');
  const canEditPayment = hasPerm('can_edit_payments');
  const canCreateCustomer = hasPerm('can_create_customers');
  const canEditCustomer = hasPerm('can_edit_customers');
  const canDeleteCustomer = hasPerm('can_delete_customers');
  const canDeletePayment = hasPerm('can_delete_payments');

  const today = new Date().toISOString().slice(0, 10);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number>(() => Number(routeParams.customerId) || 0);
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`);
  const [toDate, setToDate] = useState(today);
  const [tableFromDate, setTableFromDate] = useState(`${today.slice(0, 4)}-01-01`);
  const [customerSearch, setCustomerSearch] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'phone' | 'opening' | 'charges' | 'payments' | 'balance'>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [openActionMenuId, setOpenActionMenuId] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [partySearch, setPartySearch] = useState('');
  const [partyPickerOpen, setPartyPickerOpen] = useState(false);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerVendor | null>(null);
  const [viewingCustomer, setViewingCustomer] = useState<CustomerVendor | null>(null);
  const [customerForm, setCustomerForm] = useState<CustomerForm>(emptyCustomerForm);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [customerError, setCustomerError] = useState('');
  const [customerMessage, setCustomerMessage] = useState('');
  const [customerMessageError, setCustomerMessageError] = useState(false);

  // Payment form
  const [payDate, setPayDate] = useState('');
  const [amountPaid, setAmountPaid] = useState(0);
  const [paymentType, setPaymentType] = useState<'receipt' | 'refund'>('receipt');
  const [paymentChannel, setPaymentChannel] = useState<string>('Bank');
  const [paymentAllocations, setPaymentAllocations] = useState<PaymentAllocationInput[]>([]);
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [paymentSuccess, setPaymentSuccess] = useState('');
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);
  const [paymentActionMessage, setPaymentActionMessage] = useState('');
  const [selectedTransaction, setSelectedTransaction] = useState<{ kind: 'order'; transaction: Order } | { kind: 'payment'; transaction: Payment } | null>(null);

  const balances = useMemo(() => {
      const rows = customers.map((c) => {
        const cb = summaries?.customerBalances[String(c.customerId)];
        const calculated = computeCustomerBalance(c, orders, payments);
        const priorCharges = orders.filter((order) => order.customerId === c.customerId && order.recordDate < tableFromDate && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
        const periodCharges = orders.filter((order) => order.customerId === c.customerId && order.recordDate >= tableFromDate && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
        const priorPayments = payments.filter((payment) => payment.customerId === c.customerId && payment.paymentDate < tableFromDate).reduce((sum, payment) => sum + payment.amountPaid, 0);
        const periodPayments = payments.filter((payment) => payment.customerId === c.customerId && payment.paymentDate >= tableFromDate).reduce((sum, payment) => sum + payment.amountPaid, 0);
        const openingAtDate = c.openingBalance + priorPayments - priorCharges;
        return {
          customer: c,
          openingAtDate,
          totalPurchased: periodCharges,
          totalPaid: periodPayments,
          netBalance: openingAtDate + periodPayments - periodCharges,
          summaryMismatch: Boolean(cb && (Math.abs(cb.netBalance - calculated.netBalance) > 0.01 || Math.abs(cb.totalPaid - calculated.totalPaid) > 0.01 || Math.abs(cb.totalPurchased - calculated.totalPurchased) > 0.01)),
        };
      });
      const filtered = rows.filter(({ customer }) => `${customer.companyName} ${customer.contactPerson} ${customer.businessPhone} ${customer.homePhone}`.toLowerCase().includes(customerSearch.toLowerCase()));
      const direction = sortDirection === 'asc' ? 1 : -1;
      return filtered.sort((a, b) => {
        const left = sortBy === 'name' ? a.customer.companyName.toLowerCase() : sortBy === 'phone' ? (a.customer.businessPhone || a.customer.homePhone).toLowerCase() : sortBy === 'opening' ? a.openingAtDate : sortBy === 'charges' ? a.totalPurchased : sortBy === 'payments' ? a.totalPaid : a.netBalance;
        const right = sortBy === 'name' ? b.customer.companyName.toLowerCase() : sortBy === 'phone' ? (b.customer.businessPhone || b.customer.homePhone).toLowerCase() : sortBy === 'opening' ? b.openingAtDate : sortBy === 'charges' ? b.totalPurchased : sortBy === 'payments' ? b.totalPaid : b.netBalance;
        return (typeof left === 'string' && typeof right === 'string' ? left.localeCompare(right) : Number(left) - Number(right)) * direction;
      });
    },
    [customers, summaries, orders, payments, tableFromDate, customerSearch, sortBy, sortDirection]
  );

  const selectedCustomer = customers.find((c) => c.customerId === selectedCustomerId);
  React.useEffect(() => {
    if (routeParams.customerId) setSelectedCustomerId(Number(routeParams.customerId) || 0);
  }, [routeParams.customerId]);
  const selectedCustomerOrders = useMemo(
    () => orders.filter((order) => order.customerId === selectedCustomerId).sort((a, b) => b.recordDate.localeCompare(a.recordDate)),
    [orders, selectedCustomerId]
  );
  const paymentHistoryForValidation = useMemo(() => editingPayment ? payments.filter((payment) => payment.id !== editingPayment.id) : payments, [payments, editingPayment]);
  const payableInvoices = useMemo(() => selectedCustomerOrders.map((order) => ({ order, status: getInvoicePaymentStatus(order, paymentHistoryForValidation, orders) })).filter(({ order, status }) => order.orderType !== 'Return' && order.status !== 'Draft' && order.status !== 'Cancelled' && status.outstanding > 0.005), [selectedCustomerOrders, paymentHistoryForValidation, orders]);
  const filteredParties = useMemo(() => customers.filter((customer) => `${customer.companyName} ${customer.contactPerson} ${customer.businessPhone} ${customer.homePhone}`.toLowerCase().includes(partySearch.trim().toLowerCase())).slice(0, 30), [customers, partySearch]);
  const statementRows = useMemo(() => {
    if (!selectedCustomer) return [];
    return buildCustomerStatement(selectedCustomer, orders, payments, fromDate, toDate);
  }, [selectedCustomer, orders, payments, fromDate, toDate]);
  const agingSummary = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const buckets = { current: 0, days1to30: 0, days31to60: 0, over60: 0 };
    orders
      .filter((order) => order.customerId === selectedCustomerId && order.status !== 'Cancelled' && order.status !== 'Draft' && order.orderType !== 'Return')
      .forEach((order) => {
        const outstanding = getInvoicePaymentStatus(order, payments, orders).outstanding;
        if (outstanding <= 0) return;
        if (!order.dueDate || order.dueDate >= today) {
          buckets.current += outstanding;
          return;
        }
        const ageDays = Math.floor((Date.parse(`${today}T00:00:00`) - Date.parse(`${order.dueDate}T00:00:00`)) / 86400000);
        if (ageDays <= 30) buckets.days1to30 += outstanding;
        else if (ageDays <= 60) buckets.days31to60 += outstanding;
        else buckets.over60 += outstanding;
      });
    const calculatedBalance = selectedCustomer ? computeCustomerBalance(selectedCustomer, orders, payments).netBalance : 0;
    const netReceivable = Math.max(0, -calculatedBalance);
    let difference = netReceivable - (buckets.current + buckets.days1to30 + buckets.days31to60 + buckets.over60);
    if (difference > 0) buckets.current += difference;
    else {
      difference = -difference;
      for (const key of ['over60', 'days31to60', 'days1to30', 'current'] as const) {
        const offset = Math.min(buckets[key], difference);
        buckets[key] -= offset;
        difference -= offset;
        if (difference <= 0.005) break;
      }
    }
    return buckets;
  }, [orders, payments, selectedCustomerId, selectedCustomer]);

  function openPaymentFor(customerId = 0) {
    if (!canRecordPayment) return;
    setEditingPayment(null);
    setPaymentType('receipt');
    setSelectedCustomerId(customerId);
    setPartySearch(customerId ? customers.find((customer) => customer.customerId === customerId)?.companyName || '' : '');
    setPartyPickerOpen(false);
    setPaymentAllocations([]);
    setPayDate('');
    setAmountPaid(0);
    setPaymentChannel(paymentMethods.some((method) => method.name === 'Bank') ? 'Bank' : paymentMethods[0]?.name || 'Bank');
    setPaymentError('');
    setPaymentSuccess('');
    setPaymentOpen(true);
  }

  function openPaymentForInvoice(order: Order) {
    const outstanding = getInvoicePaymentStatus(order, payments, orders).outstanding;
    setEditingPayment(null);
    setPaymentType('receipt');
    setSelectedCustomerId(order.customerId ?? 0);
    setPartySearch(customers.find((customer) => customer.customerId === order.customerId)?.companyName || '');
    setPartyPickerOpen(false);
    setPaymentAllocations(outstanding > 0.005 ? [{ invoiceId: order.invoiceId || String(order.purchaseId), amount: outstanding }] : []);
    setPayDate('');
    setAmountPaid(outstanding > 0.005 ? outstanding : 0);
    setPaymentChannel(paymentMethods.some((method) => method.name === 'Bank') ? 'Bank' : paymentMethods[0]?.name || 'Bank');
    setPaymentError('');
    setPaymentSuccess('');
    setSelectedTransaction(null);
    setPaymentOpen(true);
  }

  function openPaymentEdit(payment: Payment) {
    if (!canEditPayment) return;
    setEditingPayment(payment);
    setPaymentType(payment.paymentType ?? 'receipt');
    setSelectedCustomerId(payment.customerId ?? 0);
    setPartySearch(customers.find((customer) => customer.customerId === payment.customerId)?.companyName || '');
    setPartyPickerOpen(false);
    setPayDate(payment.paymentDate);
    setAmountPaid(payment.amountPaid);
    setPaymentChannel(payment.paymentChannel);
    setPaymentAllocations(payment.allocations ?? []);
    setPaymentError('');
    setPaymentSuccess('');
    setPaymentOpen(true);
  }

  function changeSort(key: typeof sortBy) {
    if (sortBy === key) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else { setSortBy(key); setSortDirection(key === 'name' || key === 'phone' ? 'asc' : 'desc'); }
  }

  function openCustomerCreate() {
    setEditingCustomer(null);
    setCustomerForm({ ...emptyCustomerForm });
    setCustomerError('');
    setCustomerDialogOpen(true);
  }

  function inferCustomerPartyType(customer: CustomerVendor): NonNullable<CustomerVendor['partyType']> {
    if (customer.partyType) return customer.partyType;
    const linkedOrders = orders.filter((order) => order.customerId === customer.customerId && order.status !== 'Cancelled' && order.status !== 'Draft');
    const hasSupplierActivity = linkedOrders.some((order) => order.orderType === 'Purchase' || order.partyType === 'supplier');
    const hasCustomerActivity = linkedOrders.some((order) => order.orderType === 'Sale' || order.orderType === 'Return' || order.partyType === 'customer');
    if (hasSupplierActivity && hasCustomerActivity) return 'both';
    return hasSupplierActivity ? 'supplier' : 'customer';
  }

  function openCustomerEdit(customer: CustomerVendor) {
    const { id: _id, customerId: _customerId, ...form } = customer;
    setEditingCustomer(customer);
    setCustomerForm({ ...emptyCustomerForm, ...form, partyType: inferCustomerPartyType(customer) });
    setCustomerError('');
    setCustomerDialogOpen(true);
    setOpenActionMenuId(null);
  }

  async function handleSaveCustomer(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
    if (editingCustomer ? !canEditCustomer : !canCreateCustomer) return setCustomerError(editingCustomer ? 'You do not have permission to edit customer or vendor accounts.' : 'You do not have permission to create customer or vendor accounts.');
    const companyName = customerForm.companyName.trim();
    if (!companyName) return setCustomerError('Enter a company or account name.');
    if (!customerForm.partyType) return setCustomerError('Choose whether this account is a customer, vendor, or both.');
    if (!Number.isFinite(customerForm.openingBalance)) return setCustomerError('Enter a valid opening balance.');
    const duplicate = customers.find((customer) => customer.customerId !== editingCustomer?.customerId && customer.companyName.trim().toLowerCase() === companyName.toLowerCase());
    if (duplicate) return setCustomerError(`An account named “${duplicate.companyName}” already exists.`);
    setCustomerError('');
    setSavingCustomer(true);
    const customerId = editingCustomer?.customerId ?? getNextLocalSequence(customers.map((customer) => customer.customerId));
    try {
      await saveCustomerVendor(
        { ...customerForm, companyName, customerId },
        editingCustomer?.id ?? String(customerId),
        profile.email,
        profile.role,
        !editingCustomer,
      );
      await refreshSummariesAndRecent();
      setCustomerDialogOpen(false);
      setCustomerMessageError(false);
      setCustomerMessage(editingCustomer ? 'Account details updated.' : 'Customer or vendor added.');
      window.setTimeout(() => setCustomerMessage(''), 3000);
    } catch (error) {
      setCustomerError(userFriendlyError(error, 'save this account'));
    } finally {
      setSavingCustomer(false);
    }
  }

  async function handleDeleteCustomer(customer: CustomerVendor) {
    if (!profile) return;
    if (Math.abs(customer.openingBalance) > 0.005) {
      setCustomerMessageError(true);
      setCustomerMessage('This account has an opening balance. Edit the account or retain it so its balance history is preserved.');
      setOpenActionMenuId(null);
      return;
    }
    if (orders.some((order) => order.customerId === customer.customerId) || payments.some((payment) => payment.customerId === customer.customerId)) {
      setCustomerMessageError(true);
      setCustomerMessage('This account has linked orders or payments and cannot be deleted.');
      setOpenActionMenuId(null);
      return;
    }
    if (!window.confirm(`Delete ${customer.companyName}? This is only available because it has no opening balance, orders, or payments.`)) return;
    try {
      await deleteCustomerVendor(customer.id, customer, profile.email, profile.role);
      await refreshSummariesAndRecent();
      setCustomerMessageError(false);
      setCustomerMessage(`${customer.companyName} was deleted.`);
      window.setTimeout(() => setCustomerMessage(''), 3000);
    } catch (error) {
      setCustomerMessageError(true);
      setCustomerMessage(userFriendlyError(error, 'delete this account'));
    } finally {
      setOpenActionMenuId(null);
    }
  }

  function canDeleteAccountLocally(customer: CustomerVendor) {
    return Math.abs(customer.openingBalance) <= 0.005
      && !orders.some((order) => order.customerId === customer.customerId)
      && !payments.some((payment) => payment.customerId === customer.customerId);
  }

  async function handleDeletePayment(payment: Payment) {
    if (!profile || !canDeletePayment) return;
    if (!window.confirm(`Delete payment #${payment.paymentId} for ${formatNaira(payment.amountPaid)}? This will reopen any allocated invoice balance.`)) return;
    setDeletingPaymentId(payment.id);
    setPaymentActionMessage('');
    try {
      await deletePayment(payment.id, profile.email, profile.role);
      await refreshSummariesAndRecent();
      setPaymentActionMessage(`Payment #${payment.paymentId} deleted; linked invoice balances were recalculated.`);
      setSelectedTransaction(null);
    } catch (error) {
      setPaymentActionMessage(userFriendlyError(error, 'delete this payment'));
    } finally {
      setDeletingPaymentId(null);
    }
  }

  async function handleAddPayment(e: React.FormEvent) {
    e.preventDefault();
    if (editingPayment ? !canEditPayment : !canRecordPayment) {
      setPaymentError(editingPayment ? 'You do not have permission to edit payments.' : 'You do not have permission to record payments.');
      return;
    }
    if (!payDate) {
      setPaymentError(paymentType === 'refund' ? 'Choose the date the bank refund was sent.' : 'Choose the actual date the payment was received.');
      return;
    }
    if (!selectedCustomerId) {
      setPaymentError('Search for and select a customer or vendor.');
      return;
    }
    const selectedParty = customers.find((customer) => customer.customerId === selectedCustomerId);
    if (!profile || amountPaid <= 0 || !Number.isFinite(amountPaid)) {
      setPaymentError('Enter an amount greater than zero.');
      return;
    }
    if (paymentType === 'refund' && selectedParty && amountPaid > Math.max(0, computeCustomerBalance(selectedParty, orders, payments).netBalance) + 0.005) {
      setPaymentError('A bank refund cannot exceed the customer’s available credit.');
      return;
    }
    const paymentsExcludingEdit = editingPayment ? payments.filter((payment) => payment.id !== editingPayment.id) : payments;
    const allocationIssues = paymentType === 'refund' ? [] : validatePaymentAllocations(
      amountPaid,
      paymentAllocations,
      orders,
      paymentsExcludingEdit,
      { customerId: selectedCustomerId, partyType: selectedParty?.partyType }
    );
    if (allocationIssues.length > 0) {
      setPaymentError(allocationIssues.join(' '));
      return;
    }
    setPaymentError('');
    setPaymentSuccess('');
    setSavingPayment(true);
    const updatingPayment = Boolean(editingPayment);
    try {
      const nextId = editingPayment?.paymentId ?? getNextLocalSequence(payments.map((p) => p.paymentId));
      const allocatedOrders = paymentAllocations.map((allocation) => orders.find((order) => order.invoiceId === allocation.invoiceId || String(order.purchaseId) === allocation.invoiceId)).filter(Boolean);
      const partyType = selectedParty?.partyType === 'supplier' || (selectedParty?.partyType === 'both' && allocatedOrders.some((order) => order?.orderType === 'Purchase'))
        ? 'supplier'
        : selectedParty?.partyType === 'customer'
          ? 'customer'
          : editingPayment?.customerId === selectedCustomerId && editingPayment.partyType
            ? editingPayment.partyType
            : 'customer';
      await savePayment(
        {
          paymentId: nextId,
          customerId: selectedCustomerId,
          partyType,
          paymentDate: payDate,
          amountPaid,
          paymentType,
          paymentChannel,
          purchaseId: paymentAllocations[0]
            ? selectedCustomerOrders.find((order) => order.invoiceId === paymentAllocations[0].invoiceId)?.purchaseId ?? null
            : editingPayment?.purchaseId ?? null,
          allocations: paymentAllocations.length > 0 ? paymentAllocations : undefined,
        },
        editingPayment?.id ?? String(nextId),
        profile.email,
        profile.role,
        !editingPayment,
        fullHistoryLoaded ? { orders, payments } : undefined
      );
      setEditingPayment(null);
      setPaymentType('receipt');
      setAmountPaid(0);
      setPaymentAllocations([]);
      setPayDate('');
      await refreshSummariesAndRecent();
      setPaymentSuccess(updatingPayment ? 'Payment updated successfully.' : 'Payment recorded successfully.');
    } catch (error) {
      setPaymentError(userFriendlyError(error, 'save the payment. Please try again'));
    } finally {
      setSavingPayment(false);
    }
  }

  function printPaymentReceipt(payment: Payment) {
    downloadPaymentReceiptPdf({
      payment,
      customer: customers.find((customer) => customer.customerId === payment.customerId),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
    });
  }

  function printOrderInvoice(order: Order) {
    downloadInvoicePdf({
      order,
      customer: customers.find((customer) => customer.customerId === order.customerId),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
      settlement: getInvoicePaymentStatus(order, payments, orders),
    });
  }

  function downloadOrderInvoiceImage(order: Order) {
    void downloadInvoiceImage({
      order,
      customer: customers.find((customer) => customer.customerId === order.customerId),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
      settlement: getInvoicePaymentStatus(order, payments, orders),
    });
  }

  function downloadPaymentReceiptImageFile(payment: Payment) {
    void downloadPaymentReceiptImage({
      payment,
      customer: customers.find((customer) => customer.customerId === payment.customerId),
      farm: farmConfig?.info ?? DEFAULT_FARM_INFO,
      settings: farmConfig?.settings ?? DEFAULT_GENERAL_SETTINGS,
    });
  }

  function openStatementTransaction(row: (typeof statementRows)[number]) {
    if (row.sourceType === 'order' && row.sourceId) {
      const transaction = orders.find((order) => order.id === row.sourceId);
      if (transaction) setSelectedTransaction({ kind: 'order', transaction });
    } else if (row.sourceType === 'payment' && row.sourceId) {
      const transaction = payments.find((payment) => payment.id === row.sourceId);
      if (transaction) setSelectedTransaction({ kind: 'payment', transaction });
    }
  }

  function exportStatementExcel() {
    const ws = XLSX.utils.json_to_sheet(statementRows.map((row) => ({
      Date: formatDisplayDate(row.transDate, dateFormat),
      Description: row.description,
      'Charge / Credit (NGN)': row.purchase,
      'Payment (NGN)': row.payment,
      'Balance (NGN)': row.balance,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    XLSX.writeFile(wb, `Statement_${selectedCustomer?.companyName || selectedCustomerId}.xlsx`);
  }

  function exportStatementPdf() {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text(`Account Statement: ${selectedCustomer?.companyName || ''}`, 14, 16);
    doc.setFontSize(10);
    doc.text(`Period: ${formatDisplayDate(fromDate, dateFormat)} to ${formatDisplayDate(toDate, dateFormat)}`, 14, 23);
    autoTable(doc, {
      startY: 28,
      head: [['Date', 'Description', 'Charge / Credit (NGN)', 'Payment (NGN)', 'Balance (NGN)']],
      body: statementRows.map((r) => [
        formatDisplayDate(r.transDate, dateFormat),
        r.description,
        r.purchase.toLocaleString('en-NG', { minimumFractionDigits: 2 }),
        r.payment.toLocaleString('en-NG', { minimumFractionDigits: 2 }),
        r.balance.toLocaleString('en-NG', { minimumFractionDigits: 2 }),
      ]),
    });
    doc.save(`Statement_${selectedCustomer?.companyName || selectedCustomerId}.pdf`);
  }

  const selectedOrder = selectedTransaction?.kind === 'order' ? selectedTransaction.transaction : null;
  const selectedPayment = selectedTransaction?.kind === 'payment' ? selectedTransaction.transaction : null;
  const selectedOrderIsPurchase = Boolean(selectedOrder && (selectedOrder.orderType === 'Purchase' || (selectedOrder.orderType === 'Other' && selectedOrder.partyType === 'supplier')));
  const selectedOrderSettlement = selectedOrder ? getInvoicePaymentStatus(selectedOrder, payments, orders) : null;
  const selectedOrderPayments = selectedOrder ? payments.filter((payment) => payment.customerId === selectedOrder.customerId && (
    payment.allocations?.some((allocation) => allocation.invoiceId === (selectedOrder.invoiceId || String(selectedOrder.purchaseId)) || allocation.invoiceId === String(selectedOrder.purchaseId))
    || (!payment.allocations?.length && payment.purchaseId === selectedOrder.purchaseId)
  )) : [];
  const canEditSelectedOrder = selectedOrder ? hasPerm(selectedOrderIsPurchase ? 'can_edit_purchases' : 'can_edit_sales') : false;
  const selectedPaymentAccount = selectedPayment ? customers.find((customer) => customer.customerId === selectedPayment.customerId) : undefined;
  const selectedPaymentSide = selectedPayment ? getPaymentPartySide(selectedPayment, orders, customers) : 'unknown';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{isStatementRoute && <button type="button" onClick={() => navigate('/customers')} className="mb-2 inline-flex items-center gap-2 text-sm font-medium text-emerald-800"><ArrowLeft className="h-4 w-4" /> All customers &amp; vendors</button>}
        <h1 className="text-2xl font-bold text-slate-900">{isStatementRoute ? `Statement · ${selectedCustomer?.companyName || ''}` : 'Customers & Vendors'}</h1>
        <p className="text-sm text-slate-500">{isStatementRoute ? 'Review account activity and outstanding balances.' : 'Balances are recalculated from opening balances, posted orders, returns, and payments. Canceled and draft orders are excluded.'}</p></div>
        {canCreateCustomer && !isStatementRoute && <button type="button" onClick={openCustomerCreate} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><Plus className="h-4 w-4" /> Add account</button>}
        {canRecordPayment && !isStatementRoute && <button type="button" onClick={() => openPaymentFor()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><CreditCard className="h-4 w-4" /> Record Payment</button>}
        {canRecordPayment && isStatementRoute && <button type="button" onClick={() => openPaymentFor(selectedCustomerId)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><CreditCard className="h-4 w-4" /> Record Payment</button>}
      </div>
      {customerMessage && <div role={customerMessageError ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2 text-sm ${customerMessageError ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{customerMessage}</div>}

      {/* Balances Summary */}
      {!isStatementRoute && <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
          <label className="grid min-w-60 flex-1 gap-1 text-xs font-medium text-slate-600">Search customer / vendor
            <span className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} placeholder="Name, contact, or phone" className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm font-normal" /></span>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">From date
            <FormattedDateInput aria-label="Show account activity from date" required value={tableFromDate} onChange={setTableFromDate} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <span className="text-xs text-slate-500">Showing {balances.length} of {customers.length} accounts · balances reflect activity from selected date</span>
        </div>
        <div className="hidden max-h-[calc(100vh-280px)] min-h-72 overflow-auto md:block">
        <table className="w-full text-sm text-left">
          <thead className="sticky top-0 z-10 border-b bg-slate-50 text-slate-600 shadow-sm">
            <tr>
              {([['name', 'Company Name', 'text-left'], ['phone', 'Phone', 'text-left'], ['opening', 'Opening @ From (₦)', 'text-right'], ['charges', 'Net Charges (₦)', 'text-right'], ['payments', 'Payments (₦)', 'text-right'], ['balance', 'Balance (₦)', 'text-right']] as const).map(([key, label, align]) => <th key={key} className={`px-4 py-3 ${align}`} aria-sort={sortBy === key ? sortDirection === 'asc' ? 'ascending' : 'descending' : 'none'}><button type="button" onClick={() => changeSort(key)} className={`inline-flex items-center gap-1 ${align === 'text-right' ? 'justify-end' : ''}`}>{label}{sortBy === key ? sortDirection === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUpDown className="h-3.5 w-3.5 opacity-50" />}</button></th>)}
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {balances.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">{customers.length === 0 ? 'No customer or vendor accounts yet.' : 'No accounts match this search.'}</td></tr>}
            {balances.map(({ customer, openingAtDate, totalPurchased, totalPaid, netBalance, summaryMismatch }) => (
              <tr key={customer.customerId} tabIndex={0} aria-label={`Open statement for ${customer.companyName}`} onClick={() => navigate(`/customers/${customer.customerId}/statement`)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); navigate(`/customers/${customer.customerId}/statement`); } }} className={`cursor-pointer focus:bg-emerald-50 focus:outline-none ${customer.customerId === selectedCustomerId ? 'bg-emerald-50/50' : 'hover:bg-slate-50'}`}>
                <td className="px-4 py-2.5 font-medium text-slate-900">{customer.companyName}<span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{customer.partyType === 'supplier' ? 'Vendor' : customer.partyType === 'both' ? 'Both' : 'Customer'}</span>{summaryMismatch && <span title="Stored summary differs from recomputed transactions" className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Reconciled</span>}</td>
                <td className="px-4 py-2.5 text-slate-500">{customer.businessPhone || customer.homePhone}</td>
                <td className="px-4 py-2.5 text-right">{formatNaira(openingAtDate)}</td>
                <td className="px-4 py-2.5 text-right">{formatNaira(totalPurchased)}</td>
                <td className="px-4 py-2.5 text-right">{formatNaira(totalPaid)}</td>
                <td className={`px-4 py-2.5 text-right font-semibold ${netBalance < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                  {formatNaira(netBalance)}
                </td>
                <td className="px-4 py-2.5 text-right" onClick={(event) => event.stopPropagation()}>
                  <div className="relative inline-block text-left"><button type="button" aria-label={`Actions for ${customer.companyName}`} aria-expanded={openActionMenuId === customer.customerId} onClick={() => setOpenActionMenuId((id) => id === customer.customerId ? null : customer.customerId)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><MoreHorizontal className="h-5 w-5" /></button>{openActionMenuId === customer.customerId && <div className="absolute right-0 z-30 mt-1 w-48 rounded-lg border border-slate-200 bg-white p-1 text-left shadow-lg"><button type="button" onClick={() => { setViewingCustomer(customer); setOpenActionMenuId(null); }} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">View details</button>{canRecordPayment && <button type="button" onClick={() => { openPaymentFor(customer.customerId); setOpenActionMenuId(null); }} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">Record payment</button>}{canEditCustomer && <button type="button" onClick={() => openCustomerEdit(customer)} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">Edit account</button>}{canDeleteCustomer && <button type="button" disabled={!canDeleteAccountLocally(customer)} title={canDeleteAccountLocally(customer) ? 'Delete unused account' : 'Accounts with a balance, orders, or payments cannot be deleted'} onClick={() => void handleDeleteCustomer(customer)} className="w-full rounded-md px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-white">Delete account</button>}</div>}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="max-h-[calc(100dvh-280px)] min-h-72 space-y-3 overflow-y-auto p-3 md:hidden">{balances.length === 0 && <p className="p-6 text-center text-sm text-slate-500">{customers.length === 0 ? 'No customer or vendor accounts yet.' : 'No accounts match this search.'}</p>}{balances.map(({ customer, openingAtDate, totalPurchased, totalPaid, netBalance, summaryMismatch }) => <article key={customer.customerId} tabIndex={0} role="link" aria-label={`Open statement for ${customer.companyName}`} onClick={() => navigate(`/customers/${customer.customerId}/statement`)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); navigate(`/customers/${customer.customerId}/statement`); } }} className="cursor-pointer rounded-xl border border-slate-200 p-3 hover:bg-slate-50 focus:bg-emerald-50 focus:outline-none">
          <div className="flex items-start justify-between gap-2"><div><h2 className="font-semibold text-slate-900">{customer.companyName}</h2><p className="text-xs text-slate-500">{customer.businessPhone || customer.homePhone || 'No phone recorded'} · {customer.partyType === 'supplier' ? 'Vendor' : customer.partyType === 'both' ? 'Customer & vendor' : 'Customer'}</p></div><div className="flex items-center gap-2" onClick={(event) => event.stopPropagation()}>{summaryMismatch && <span title="Stored summary differs from recomputed transactions" className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Reconciled</span>}<div className="relative"><button type="button" aria-label={`Actions for ${customer.companyName}`} aria-expanded={openActionMenuId === customer.customerId} onClick={() => setOpenActionMenuId((id) => id === customer.customerId ? null : customer.customerId)} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"><MoreHorizontal className="h-5 w-5" /></button>{openActionMenuId === customer.customerId && <div className="absolute right-0 z-30 mt-1 w-48 rounded-lg border border-slate-200 bg-white p-1 shadow-lg"><button type="button" onClick={() => { setViewingCustomer(customer); setOpenActionMenuId(null); }} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">View details</button>{canRecordPayment && <button type="button" onClick={() => { openPaymentFor(customer.customerId); setOpenActionMenuId(null); }} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">Record payment</button>}{canEditCustomer && <button type="button" onClick={() => openCustomerEdit(customer)} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-50">Edit account</button>}{canDeleteCustomer && <button type="button" disabled={!canDeleteAccountLocally(customer)} title={canDeleteAccountLocally(customer) ? 'Delete unused account' : 'Accounts with a balance, orders, or payments cannot be deleted'} onClick={() => void handleDeleteCustomer(customer)} className="w-full rounded-md px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-white">Delete account</button>}</div>}</div></div></div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div><span className="text-slate-500">Opening @ from</span><p className="font-medium">{formatNaira(openingAtDate)}</p></div><div><span className="text-slate-500">Net charges</span><p className="font-medium">{formatNaira(totalPurchased)}</p></div><div><span className="text-slate-500">Payments</span><p className="font-medium">{formatNaira(totalPaid)}</p></div><div><span className="text-slate-500">Account balance</span><p className={`font-semibold ${netBalance < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatNaira(netBalance)}</p></div></div>
        </article>)}</div>
      </div>}

      {isStatementRoute && selectedCustomer && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Current / Not Due', agingSummary.current, 'text-emerald-700'],
          ['1–30 Days', agingSummary.days1to30, 'text-amber-700'],
          ['31–60 Days', agingSummary.days31to60, 'text-orange-700'],
          ['Over 60 Days', agingSummary.over60, 'text-red-700'],
        ].map(([label, value, color]) => (
          <div key={String(label)} className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">{label}</p>
            <p className={`text-xl font-bold mt-1 ${color}`}>{formatNaira(Number(value))}</p>
            <p className="text-[11px] text-slate-500">Outstanding invoice balance</p>
          </div>
        ))}
      </div>}

      {customerDialogOpen && (
        <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingCustomer) setCustomerDialogOpen(false); }} className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6">
          <form role="dialog" aria-modal="true" aria-labelledby="customer-dialog-title" onSubmit={handleSaveCustomer} className="my-auto max-h-[95vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3"><div><h2 id="customer-dialog-title" className="text-lg font-semibold text-slate-900">{editingCustomer ? 'Edit account' : 'Add customer or vendor'}</h2><p className="mt-1 text-xs text-slate-500">Account changes keep existing orders, payments, and calculated balances linked by account ID.</p></div><button type="button" aria-label="Close account form" disabled={savingCustomer} onClick={() => setCustomerDialogOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-slate-600 sm:col-span-2">Company / Account Name <span className="text-red-600">Required</span><input required maxLength={120} autoFocus value={customerForm.companyName} onChange={(event) => setCustomerForm((form) => ({ ...form, companyName: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Business or person name" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">Account Type<select value={customerForm.partyType ?? 'customer'} onChange={(event) => setCustomerForm((form) => ({ ...form, partyType: event.target.value as CustomerVendor['partyType'] }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal"><option value="customer">Customer</option><option value="supplier">Vendor</option><option value="both">Customer &amp; vendor</option></select></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">Contact Person<input maxLength={100} value={customerForm.contactPerson} onChange={(event) => setCustomerForm((form) => ({ ...form, contactPerson: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Contact name" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">Business Phone<input maxLength={40} value={customerForm.businessPhone} onChange={(event) => setCustomerForm((form) => ({ ...form, businessPhone: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Business phone" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">Alternative Phone<input maxLength={40} value={customerForm.homePhone} onChange={(event) => setCustomerForm((form) => ({ ...form, homePhone: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Optional" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">City<input maxLength={80} value={customerForm.city} onChange={(event) => setCustomerForm((form) => ({ ...form, city: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="City" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600 sm:col-span-2">Address<textarea rows={2} maxLength={300} value={customerForm.address} onChange={(event) => setCustomerForm((form) => ({ ...form, address: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Street address" /></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">Opening Balance (₦)<input type="number" step="0.01" value={customerForm.openingBalance} onChange={(event) => setCustomerForm((form) => ({ ...form, openingBalance: Number(event.target.value) }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" /><span className="font-normal text-slate-500">Uses the app’s existing account balance sign convention.</span></label>
              <label className="grid gap-1 text-xs font-medium text-slate-600 sm:col-span-2">Notes<textarea rows={3} maxLength={1000} value={customerForm.notes} onChange={(event) => setCustomerForm((form) => ({ ...form, notes: event.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal" placeholder="Optional notes" /></label>
            </div>
            {customerError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{customerError}</p>}
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" disabled={savingCustomer} onClick={() => setCustomerDialogOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button><button type="submit" disabled={savingCustomer} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{savingCustomer ? 'Saving…' : editingCustomer ? 'Save changes' : 'Create account'}</button></div>
          </form>
        </div>
      )}

      {viewingCustomer && (
        <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setViewingCustomer(null); }} className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6">
          <section role="dialog" aria-modal="true" aria-labelledby="customer-detail-title" className="my-auto max-h-[95vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between"><div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Account details</p><h2 id="customer-detail-title" className="mt-1 text-xl font-bold text-slate-900">{viewingCustomer.companyName}</h2><p className="text-sm text-slate-500">{viewingCustomer.partyType === 'supplier' ? 'Vendor' : viewingCustomer.partyType === 'both' ? 'Customer & vendor' : 'Customer'} · Account #{viewingCustomer.customerId}</p></div><button type="button" aria-label="Close account details" onClick={() => setViewingCustomer(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{[['Contact Person', viewingCustomer.contactPerson], ['Business Phone', viewingCustomer.businessPhone], ['Alternative Phone', viewingCustomer.homePhone], ['City', viewingCustomer.city], ['Address', viewingCustomer.address], ['Opening Balance', formatNaira(viewingCustomer.openingBalance)]].map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-medium text-slate-800">{value || '—'}</p></div>)}</div>
            {viewingCustomer.notes && <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-500">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{viewingCustomer.notes}</p></div>}
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-between"><button type="button" onClick={() => { navigate(`/customers/${viewingCustomer.customerId}/statement`); setViewingCustomer(null); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">View statement</button><div className="flex gap-2">{canRecordPayment && <button type="button" onClick={() => { const customerId = viewingCustomer.customerId; setViewingCustomer(null); openPaymentFor(customerId); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Record payment</button>}{canEditCustomer && <button type="button" onClick={() => { const customer = viewingCustomer; setViewingCustomer(null); openCustomerEdit(customer); }} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Edit account</button>}</div></div>
          </section>
        </div>
      )}

      {(canRecordPayment || canEditPayment) && paymentOpen && (
          <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaymentOpen(false); }} className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6">
          <form role="dialog" aria-modal="true" aria-labelledby="payment-dialog-title" onSubmit={handleAddPayment} className="my-auto max-h-[95vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-center justify-between"><h2 id="payment-dialog-title" className="text-lg font-semibold text-slate-900">{paymentType === 'refund' ? 'Record Bank Refund' : editingPayment ? 'Edit Payment' : 'Record Payment'}</h2><button type="button" aria-label="Close payment dialog" onClick={() => { setPaymentOpen(false); setEditingPayment(null); setPaymentType('receipt'); }} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
            {!editingPayment && <label className="block text-xs font-medium text-slate-600">Transaction type<select value={paymentType} onChange={(event) => { setPaymentType(event.target.value as 'receipt' | 'refund'); setPaymentAllocations([]); }} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="receipt">Customer payment received</option><option value="refund">Partial refund to customer bank account</option></select></label>}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Customer / Vendor</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input required role="combobox" aria-autocomplete="list" aria-expanded={partyPickerOpen} aria-controls="payment-party-options" value={partyPickerOpen ? partySearch : selectedCustomer?.companyName || ''} onFocus={() => { setPartySearch(''); setPartyPickerOpen(true); }} onBlur={() => window.setTimeout(() => setPartyPickerOpen(false), 120)} onChange={(event) => { setPartySearch(event.target.value); setSelectedCustomerId(0); setPaymentAllocations([]); setPartyPickerOpen(true); }} placeholder="Search by name, contact, or phone" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm" />
                {partyPickerOpen && <div id="payment-party-options" role="listbox" className="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
                  {filteredParties.length ? filteredParties.map((party) => <button type="button" role="option" aria-selected={selectedCustomerId === party.customerId} key={party.customerId} onMouseDown={(event) => event.preventDefault()} onClick={() => { setSelectedCustomerId(party.customerId); setPartySearch(party.companyName); setPartyPickerOpen(false); setPaymentAllocations([]); }} className="w-full rounded-md px-3 py-2 text-left hover:bg-emerald-50"><span className="block text-sm font-medium text-slate-800">{party.companyName}</span><span className="text-xs text-slate-500">{party.contactPerson}{party.businessPhone || party.homePhone ? ` · ${party.businessPhone || party.homePhone}` : ''}</span></button>) : <p className="p-3 text-sm text-slate-500">No matching customers or vendors.</p>}
                </div>}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Payment Date</label>
              <FormattedDateInput required aria-required="true" placeholder="Choose the actual payment date" value={payDate} onChange={setPayDate} dateFormat={dateFormat} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
              <p className="mt-1 text-xs text-slate-500">Required · select the date the funds were received.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Amount Paid (₦)</label>
              <input type="number" required min={1} step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
            <div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5"><div><label className="text-sm font-semibold text-slate-800">Apply across invoices <span className="font-normal text-slate-500">(optional)</span></label><p className="text-xs text-slate-500">Choose open invoices and enter the amount for each.</p></div><span className="rounded-full bg-white px-2 py-1 text-xs font-medium text-slate-600">{payableInvoices.length} open</span></div>
                <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto p-2">
                {payableInvoices.length === 0 ? <p className="p-3 text-sm text-slate-500">Select a customer or vendor to see open invoices.</p> : payableInvoices.map(({ order, status }) => {
                  const invoiceId = order.invoiceId || String(order.purchaseId);
                  const allocation = paymentAllocations.find((item) => item.invoiceId === invoiceId);
                  return (
                    <div key={order.id} className="grid min-w-0 grid-cols-[auto,minmax(0,1fr),minmax(96px,124px)] items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-slate-50">
                      <input
                        className="h-4 w-4"
                        type="checkbox"
                        checked={Boolean(allocation)}
                        onChange={(e) => setPaymentAllocations((current) => e.target.checked
                          ? [...current, { invoiceId, amount: Math.min(amountPaid || status.outstanding, status.outstanding) }]
                          : current.filter((item) => item.invoiceId !== invoiceId))}
                      />
                      <span className="min-w-0"><span className="block truncate font-medium text-slate-800">{invoiceId}</span><span className="block truncate text-slate-500">{formatDisplayDate(order.recordDate, dateFormat)} · {order.orderType} · Due {formatNaira(status.outstanding)}</span></span>
                      {allocation && (
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={allocation.amount}
                          onChange={(e) => setPaymentAllocations((current) => current.map((item) => item.invoiceId === invoiceId ? { ...item, amount: Number(e.target.value) } : item))}
                          className="w-full min-w-0 rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm"
                          aria-label={`Allocation for ${invoiceId}`}
                        />
                      ) || <span className="text-right text-slate-400">Unselected</span>}
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs"><span className="text-slate-500">Allocated: {formatNaira(paymentAllocations.reduce((sum, allocation) => sum + allocation.amount, 0))}</span><span className="text-slate-500">Payment: {formatNaira(amountPaid)}</span></div>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">If no invoices are selected, the payment will remain unallocated. When selected, allocations must add up to the payment amount.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Channel</label>
                <select value={paymentChannel} onChange={(e) => setPaymentChannel(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm">
                {(paymentMethods.length > 0 ? paymentMethods.map((m) => m.name) : ['Bank', 'Cash']).map((ch) => (
                  <option key={ch} value={ch}>{ch}</option>
                ))}
              </select>
            </div>
            <button type="submit" disabled={savingPayment} className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium rounded-lg text-sm">
              {savingPayment ? 'Saving...' : editingPayment ? 'Update Payment' : 'Save Payment'}
            </button>
            {paymentError && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{paymentError}</p>}
            {paymentSuccess && <p role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-700">{paymentSuccess}</p>}
          </form></div>
        )}

      {isStatementRoute && selectedCustomer && <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold text-slate-800">Account Statement</h2><p className="text-xs text-slate-500">Opening balance and filtered activity through the selected period.</p></div>
            <div className="flex flex-wrap gap-2 items-center">
              {!fullHistoryLoaded && (
                <button onClick={loadFullHistory} className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-medium">
                  Load Full History
                </button>
              )}
              <FormattedDateInput aria-label="Statement start date" value={fromDate} onChange={setFromDate} dateFormat={dateFormat} className="px-2.5 py-1.5 border rounded-lg text-xs" />
              <span className="text-xs text-slate-400">to</span>
              <FormattedDateInput aria-label="Statement end date" value={toDate} onChange={setToDate} dateFormat={dateFormat} className="px-2.5 py-1.5 border rounded-lg text-xs" />
              <button onClick={exportStatementExcel} className="inline-flex items-center gap-1 px-3 py-1.5 border rounded-lg text-xs hover:bg-slate-50">
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
              <button onClick={exportStatementPdf} className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-800 text-white rounded-lg text-xs">
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-600 sticky top-0">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Charge / Credit</th>
                  <th className="px-3 py-2 text-right">Payment</th>
                  <th className="px-3 py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statementRows.map((r) => (
                    <tr key={r.sortOrder} tabIndex={r.sourceType === 'opening' ? undefined : 0} aria-label={r.sourceType === 'opening' ? 'Opening balance' : `View ${r.description} details`} onClick={() => openStatementTransaction(r)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openStatementTransaction(r); } }} className={r.sourceType === 'opening' ? '' : 'cursor-pointer hover:bg-emerald-50/60 focus:bg-emerald-50 focus:outline-none'}>
                    <td className="px-3 py-2 whitespace-nowrap">{formatDisplayDate(r.transDate, dateFormat)}</td>
                    <td className="px-3 py-2">{r.description}</td>
                    <td className="px-3 py-2 text-right">{r.purchase ? formatNaira(r.purchase) : '-'}</td>
                    <td className="px-3 py-2 text-right text-emerald-700">{r.payment ? formatNaira(r.payment) : '-'}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${r.balance < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                      {formatNaira(r.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>}

      {isStatementRoute && selectedCustomer && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b p-4"><h2 className="font-semibold text-slate-800">Payment History</h2><p className="text-xs text-slate-500">{payments.filter((payment) => payment.customerId === selectedCustomerId).length} payments recorded · select a row to view details and actions.</p></div>
        {paymentActionMessage && <p role="status" className="mx-4 mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{paymentActionMessage}</p>}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2.5">Date</th><th className="px-3 py-2.5">Reference</th><th className="px-3 py-2.5">Channel</th><th className="px-3 py-2.5">Invoice allocation</th><th className="px-3 py-2.5 text-right">Amount</th></tr></thead><tbody className="divide-y divide-slate-100">{payments.filter((payment) => payment.customerId === selectedCustomerId).sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.paymentId - b.paymentId).map((payment) => <tr key={payment.id} tabIndex={0} aria-label={`Open payment ${payment.paymentId} details`} onClick={() => setSelectedTransaction({ kind: 'payment', transaction: payment })} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setSelectedTransaction({ kind: 'payment', transaction: payment }); } }} className="cursor-pointer hover:bg-emerald-50/60 focus:bg-emerald-50 focus:outline-none"><td className="px-3 py-2.5">{formatDisplayDate(payment.paymentDate, dateFormat)}</td><td className="px-3 py-2.5">#{payment.paymentId}</td><td className="px-3 py-2.5">{payment.paymentChannel}</td><td className="px-3 py-2.5">{payment.allocations?.map((allocation) => allocation.invoiceId).join(', ') || (payment.purchaseId ? `#${payment.purchaseId}` : 'Unallocated')}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(payment.amountPaid)}</td></tr>)}</tbody></table></div>
      </section>}

      {selectedTransaction && <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedTransaction(null); }} className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto bg-slate-950/55 p-3 sm:p-6">
        <section role="dialog" aria-modal="true" aria-labelledby="transaction-detail-title" className="my-auto max-h-[95vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
          {selectedOrder ? <>
            <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-white/95 p-4 backdrop-blur sm:p-6">
              <div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">{selectedOrder.orderType === 'Return' ? 'Credit note' : selectedOrderIsPurchase ? 'Supplier transaction' : 'Customer transaction'}</p><h2 id="transaction-detail-title" className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{selectedOrder.invoiceId || `#${selectedOrder.purchaseId}`}</h2><p className="mt-1 text-sm text-slate-500">{formatDisplayDate(selectedOrder.recordDate, dateFormat)} · {selectedOrderSettlement?.status || selectedOrder.status || 'Posted'}</p></div>
              <button type="button" aria-label="Close transaction details" onClick={() => setSelectedTransaction(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </header>
            <div className="space-y-5 p-4 sm:p-6">
              <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">{selectedOrderIsPurchase ? 'Supplier' : 'Customer'}</p><p className="mt-1 font-semibold text-slate-900">{customers.find((customer) => customer.customerId === selectedOrder.customerId)?.companyName || 'Account not found'}</p><p className="mt-1 text-sm text-slate-500">Account #{selectedOrder.customerId ?? '—'}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Transaction date · due date</p><p className="mt-1 font-semibold text-slate-900">{formatDisplayDate(selectedOrder.recordDate, dateFormat)}</p><p className="mt-1 text-sm text-slate-500">Due {formatDisplayDate(selectedOrder.dueDate || selectedOrder.recordDate, dateFormat)}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Total · outstanding</p><p className="mt-1 font-semibold text-slate-900">{formatNaira(selectedOrder.totalAmount)}</p><p className="mt-1 text-sm text-amber-700">{formatNaira(selectedOrderSettlement?.outstanding ?? 0)} outstanding</p></div></div>
              {selectedOrderSettlement && selectedOrder.orderType !== 'Return' && (selectedOrderSettlement.paid > 0.005 || selectedOrderSettlement.credits > 0.005) && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><p className="font-semibold">Invoice correction</p><p className="mt-1">This invoice has {formatNaira(selectedOrderSettlement.paid + selectedOrderSettlement.credits)} already covered. A higher corrected price makes the difference outstanding. A lower corrected price is allowed; the excess payment is retained as a customer credit of {formatNaira(selectedOrderSettlement.overpaid)}. If quantity must be reversed, use a <strong>Return/Credit Note</strong> linked to this invoice and enter the corrected quantity and price so the stock reversal and credit are documented together.</p></div>}
              <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2.5">Product / service</th><th className="px-3 py-2.5 text-right">Quantity</th><th className="px-3 py-2.5 text-right">Unit price</th><th className="px-3 py-2.5 text-right">Discount</th><th className="px-3 py-2.5 text-right">Line total</th></tr></thead><tbody className="divide-y divide-slate-100">{selectedOrder.items.map((item, index) => <tr key={`${item.productName}-${index}`}><td className="px-3 py-2.5 font-medium">{item.productName}</td><td className="px-3 py-2.5 text-right">{item.quantity.toLocaleString()}</td><td className="px-3 py-2.5 text-right">{formatNaira(item.unitPrice)}</td><td className="px-3 py-2.5 text-right">{formatNaira(item.discount)}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(item.totalPrice)}</td></tr>)}</tbody><tfoot className="bg-slate-50"><tr><td colSpan={4} className="px-3 py-3 text-right font-bold">Total</td><td className="px-3 py-3 text-right font-bold text-emerald-800">{formatNaira(selectedOrder.totalAmount)}</td></tr></tfoot></table></div>
              {selectedOrder.notes && <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{selectedOrder.notes}</p></div>}
              {selectedOrderPayments.length > 0 && <section><h3 className="mb-2 font-semibold text-slate-900">Payments linked to this transaction</h3><div className="divide-y rounded-xl border border-slate-200">{selectedOrderPayments.map((payment) => <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><div><p className="font-medium text-slate-800">{formatDisplayDate(payment.paymentDate, dateFormat)} · {formatNaira(payment.amountPaid)}</p><p className="text-xs text-slate-500">Receipt #{String(payment.paymentId).padStart(6, '0')} · {payment.paymentChannel}</p></div><button type="button" onClick={() => setSelectedTransaction({ kind: 'payment', transaction: payment })} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">View payment details</button></div>)}</div></section>}
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => printOrderInvoice(selectedOrder)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Print invoice</button><button type="button" onClick={() => downloadOrderInvoiceImage(selectedOrder)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"><ImageDown className="h-4 w-4" />Download PNG</button>{canEditSelectedOrder && selectedOrder.status !== 'Cancelled' && <button type="button" onClick={() => { const base = selectedOrderIsPurchase ? '/purchases' : '/sales'; const id = selectedOrder.id; setSelectedTransaction(null); navigate(`${base}?edit=${encodeURIComponent(id)}`); }} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Edit transaction</button>}{canRecordPayment && selectedOrder.customerId != null && selectedOrder.status !== 'Cancelled' && selectedOrder.status !== 'Draft' && selectedOrder.orderType !== 'Return' && (selectedOrderSettlement?.outstanding ?? 0) > 0.005 && <button type="button" onClick={() => openPaymentForInvoice(selectedOrder)} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Record payment</button>}</div>
            </div>
          </> : selectedPayment && <>
            <header className="flex items-start justify-between gap-3 border-b p-4 sm:p-6"><div><p className="text-xs font-bold uppercase tracking-wider text-blue-700">Payment details</p><h2 id="transaction-detail-title" className="mt-1 text-xl font-bold text-slate-900">Receipt #{String(selectedPayment.paymentId).padStart(6, '0')}</h2><p className="mt-1 text-sm text-slate-500">{formatDisplayDate(selectedPayment.paymentDate, dateFormat)} · {selectedPaymentSide === 'supplier' ? 'Supplier payment' : selectedPaymentSide === 'customer' ? 'Customer receipt' : 'Unclassified account payment'}</p></div><button type="button" aria-label="Close payment details" onClick={() => setSelectedTransaction(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></header>
            <div className="space-y-5 p-4 sm:p-6"><div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Account</p><p className="mt-1 font-semibold text-slate-900">{selectedPaymentAccount?.companyName || 'Account not found'}</p><p className="mt-1 text-sm text-slate-500">Account #{selectedPayment.customerId ?? '—'}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Payment channel</p><p className="mt-1 font-semibold text-slate-900">{selectedPayment.paymentChannel}</p><p className="mt-1 text-sm text-slate-500">Recorded {formatDisplayDate(selectedPayment.paymentDate, dateFormat)}</p></div><div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Amount</p><p className="mt-1 text-xl font-bold text-emerald-800">{formatNaira(selectedPayment.amountPaid)}</p></div></div>
              <section className="rounded-xl border border-slate-200 p-4"><h3 className="font-semibold text-slate-900">Invoice allocation</h3>{selectedPayment.allocations?.length ? <div className="mt-2 divide-y divide-slate-100">{selectedPayment.allocations.map((allocation) => <div key={allocation.invoiceId} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{allocation.invoiceId}</span><strong>{formatNaira(allocation.amount)}</strong></div>)}</div> : <p className="mt-2 text-sm text-slate-500">This payment is unallocated{selectedPayment.purchaseId ? ` · legacy transaction #${selectedPayment.purchaseId}` : ''}.</p>}</section>
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => printPaymentReceipt(selectedPayment)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Print receipt</button><button type="button" onClick={() => downloadPaymentReceiptImageFile(selectedPayment)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"><ImageDown className="h-4 w-4" />Download PNG</button>{canEditPayment && <button type="button" onClick={() => { const payment = selectedPayment; setSelectedTransaction(null); openPaymentEdit(payment); }} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Edit payment</button>}{canDeletePayment && <button type="button" disabled={deletingPaymentId === selectedPayment.id} onClick={() => void handleDeletePayment(selectedPayment)} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">{deletingPaymentId === selectedPayment.id ? 'Deleting…' : 'Delete payment'}</button>}</div>
            </div>
          </>}
        </section>
      </div>}
    </div>
  );
}

