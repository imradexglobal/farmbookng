import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CreditCard, Download, ImageDown, MoreHorizontal, Plus, Search } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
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
  const { confirm } = useDialog();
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
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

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
    const confirmed = await confirm({
      title: `Delete ${customer.companyName}?`,
      message: 'This is only available because the account has no opening balance, orders, or payments.',
      confirmLabel: 'Delete Account',
      tone: 'danger',
    });
    if (!confirmed) return;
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
    const confirmed = await confirm({
      title: `Delete payment #${payment.paymentId}?`,
      message: `Deleting this ${formatNaira(payment.amountPaid)} payment will reopen any allocated invoice balance.`,
      confirmLabel: 'Delete Payment',
      tone: 'danger',
    });
    if (!confirmed) return;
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
    <div className="space-y-4 sm:space-y-6">
      {/* Mobile Frozen Top Bar */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        {!isStatementRoute ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={customerSearch}
                  onChange={(event) => setCustomerSearch(event.target.value)}
                  placeholder="Search name or phone..."
                  aria-label="Search customer or vendor"
                  className="erp-input !h-8 !pl-8 !pr-2 !text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileFilterOpen((open) => !open)}
                className={`erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs ${
                  mobileFilterOpen ? '!border-emerald-500 !text-emerald-700 dark:!text-emerald-300' : ''
                }`}
              >
                Date
              </button>
              {canCreateCustomer && (
                <button
                  type="button"
                  onClick={openCustomerCreate}
                  className="erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New
                </button>
              )}
              {canRecordPayment && (
                <button
                  type="button"
                  onClick={() => openPaymentFor()}
                  className="erp-btn-primary !h-8 shrink-0 !px-2.5 text-xs"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Pay
                </button>
              )}
            </div>
            {mobileFilterOpen && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">From:</span>
                <FormattedDateInput
                  aria-label="Show account activity from date mobile"
                  required
                  value={tableFromDate}
                  onChange={setTableFromDate}
                  dateFormat={dateFormat}
                  className="erp-input !h-8 !py-1 text-xs flex-1"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {balances.length}/{customers.length}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate('/customers')}
              className="erp-btn-secondary !h-8 shrink-0 !px-2 text-xs"
              aria-label="All customers and vendors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                {selectedCustomer?.companyName || 'Account Statement'}
              </p>
              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                {selectedCustomer?.partyType === 'supplier' ? 'Vendor' : 'Customer'} statement
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={exportStatementExcel}
                className="erp-btn-secondary !h-8 !px-2 text-xs"
                title="Export Excel"
              >
                XLS
              </button>
              <button
                type="button"
                onClick={exportStatementPdf}
                className="erp-btn-secondary !h-8 !px-2 text-xs"
                title="Export PDF"
              >
                PDF
              </button>
              {canRecordPayment && (
                <button
                  type="button"
                  onClick={() => openPaymentFor(selectedCustomerId)}
                  className="erp-btn-primary !h-8 !px-2.5 text-xs"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Pay
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="hidden sm:block">
        {isStatementRoute && (
          <button
            type="button"
            onClick={() => navigate('/customers')}
            className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-700 hover:text-emerald-900 dark:text-emerald-400 dark:hover:text-emerald-300"
          >
            <ArrowLeft className="h-4 w-4" />
            All customers &amp; vendors
          </button>
        )}
        <PageHeader
          eyebrow={isStatementRoute ? 'Account Statement' : 'Receivables & Payables'}
          title={isStatementRoute ? `Statement · ${selectedCustomer?.companyName || ''}` : 'Customers & Vendors'}
          description={
            isStatementRoute
              ? 'Review account activity, aging buckets, and outstanding balances.'
              : 'Balances are recalculated from opening balances, posted orders, returns, and payments. Canceled and draft orders are excluded.'
          }
          actions={
            <>
              {canCreateCustomer && !isStatementRoute && (
                <button type="button" onClick={openCustomerCreate} className="erp-btn-secondary">
                  <Plus className="h-4 w-4" />
                  Add account
                </button>
              )}
              {canRecordPayment && !isStatementRoute && (
                <button type="button" onClick={() => openPaymentFor()} className="erp-btn-primary">
                  <CreditCard className="h-4 w-4" />
                  Record Payment
                </button>
              )}
              {canRecordPayment && isStatementRoute && (
                <button type="button" onClick={() => openPaymentFor(selectedCustomerId)} className="erp-btn-primary">
                  <CreditCard className="h-4 w-4" />
                  Record Payment
                </button>
              )}
            </>
          }
        />
      </div>

      {customerMessage && (
        <div role={customerMessageError ? 'alert' : 'status'} className={customerMessageError ? 'erp-banner-warning' : 'erp-banner-success'}>
          {customerMessage}
        </div>
      )}

      {/* Balances Summary */}
      {!isStatementRoute && (
        <div className="erp-card overflow-visible">
          <div className="hidden md:flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
            <div className="min-w-60 flex-1">
              <label className="erp-label">Search customer / vendor</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={customerSearch}
                  onChange={(event) => setCustomerSearch(event.target.value)}
                  placeholder="Name, contact, or phone"
                  className="erp-input !pl-9"
                />
              </div>
            </div>
            <div>
              <label className="erp-label">From date</label>
              <FormattedDateInput
                aria-label="Show account activity from date"
                required
                value={tableFromDate}
                onChange={setTableFromDate}
                dateFormat={dateFormat}
                className="erp-input"
              />
            </div>
            <span className="pb-1 text-xs text-slate-500 dark:text-slate-400">
              Showing {balances.length} of {customers.length} accounts · balances reflect activity from selected date
            </span>
          </div>

          <div className="hidden max-h-[calc(100vh-280px)] min-h-72 overflow-auto md:block">
            <table className="erp-table">
              <thead className="sticky top-0 z-10">
                <tr>
                  {(
                    [
                      ['name', 'Company Name', 'text-left'],
                      ['phone', 'Phone', 'text-left'],
                      ['opening', 'Opening @ From (₦)', 'text-right'],
                      ['charges', 'Net Charges (₦)', 'text-right'],
                      ['payments', 'Payments (₦)', 'text-right'],
                      ['balance', 'Balance (₦)', 'text-right'],
                    ] as const
                  ).map(([key, label, align]) => (
                    <th
                      key={key}
                      className={align}
                      aria-sort={sortBy === key ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button
                        type="button"
                        onClick={() => changeSort(key)}
                        className={`inline-flex items-center gap-1 hover:text-emerald-700 dark:hover:text-emerald-400 ${
                          align === 'text-right' ? 'justify-end' : ''
                        }`}
                      >
                        {label}
                        {sortBy === key ? (
                          sortDirection === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 opacity-50" />
                        )}
                      </button>
                    </th>
                  ))}
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {balances.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {customers.length === 0 ? 'No customer or vendor accounts yet.' : 'No accounts match this search.'}
                    </td>
                  </tr>
                )}
                {balances.map(({ customer, openingAtDate, totalPurchased, totalPaid, netBalance, summaryMismatch }) => (
                  <tr
                    key={customer.customerId}
                    tabIndex={0}
                    aria-label={`Open statement for ${customer.companyName}`}
                    onClick={() => navigate(`/customers/${customer.customerId}/statement`)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        navigate(`/customers/${customer.customerId}/statement`);
                      }
                    }}
                    className={`cursor-pointer focus:outline-none ${
                      customer.customerId === selectedCustomerId ? 'bg-emerald-50/50 dark:bg-emerald-500/10' : ''
                    }`}
                  >
                    <td className="font-medium text-slate-900 dark:text-slate-100">
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{customer.companyName}</span>
                        <StatusBadge
                          tone={customer.partyType === 'supplier' ? 'purple' : customer.partyType === 'both' ? 'info' : 'neutral'}
                        >
                          {customer.partyType === 'supplier' ? 'Vendor' : customer.partyType === 'both' ? 'Both' : 'Customer'}
                        </StatusBadge>
                        {summaryMismatch && (
                          <StatusBadge tone="warning">Reconciled</StatusBadge>
                        )}
                      </span>
                    </td>
                    <td className="text-slate-500 dark:text-slate-400">
                      {customer.businessPhone || customer.homePhone || '—'}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNaira(openingAtDate)}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNaira(totalPurchased)}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNaira(totalPaid)}
                    </td>
                    <td
                      className={`text-right font-mono font-semibold tabular-nums ${
                        netBalance < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatNaira(netBalance)}
                    </td>
                    <td className="text-right" onClick={(event) => event.stopPropagation()}>
                      <div className="relative inline-block text-left">
                        <button
                          type="button"
                          aria-label={`Actions for ${customer.companyName}`}
                          aria-expanded={openActionMenuId === customer.customerId}
                          onClick={() =>
                            setOpenActionMenuId((id) => (id === customer.customerId ? null : customer.customerId))
                          }
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <MoreHorizontal className="h-5 w-5" />
                        </button>
                        {openActionMenuId === customer.customerId && (
                          <div className="absolute right-0 z-30 mt-1 w-48 rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-xl dark:border-slate-700 dark:bg-[#151F2B]">
                            <button
                              type="button"
                              onClick={() => {
                                setViewingCustomer(customer);
                                setOpenActionMenuId(null);
                              }}
                              className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              View details
                            </button>
                            {canRecordPayment && (
                              <button
                                type="button"
                                onClick={() => {
                                  openPaymentFor(customer.customerId);
                                  setOpenActionMenuId(null);
                                }}
                                className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                Record payment
                              </button>
                            )}
                            {canEditCustomer && (
                              <button
                                type="button"
                                onClick={() => openCustomerEdit(customer)}
                                className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                Edit account
                              </button>
                            )}
                            {canDeleteCustomer && (
                              <button
                                type="button"
                                disabled={!canDeleteAccountLocally(customer)}
                                title={
                                  canDeleteAccountLocally(customer)
                                    ? 'Delete unused account'
                                    : 'Accounts with a balance, orders, or payments cannot be deleted'
                                }
                                onClick={() => void handleDeleteCustomer(customer)}
                                className="w-full rounded-lg px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent dark:text-red-400 dark:hover:bg-red-500/10 dark:disabled:text-slate-600"
                              >
                                Delete account
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
            {balances.length === 0 && (
              <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                {customers.length === 0 ? 'No customer or vendor accounts yet.' : 'No accounts match this search.'}
              </p>
            )}
            {balances.map(({ customer, openingAtDate, totalPurchased, totalPaid, netBalance, summaryMismatch }) => (
              <article
                key={customer.customerId}
                tabIndex={0}
                role="link"
                aria-label={`Open statement for ${customer.companyName}`}
                onClick={() => navigate(`/customers/${customer.customerId}/statement`)}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    navigate(`/customers/${customer.customerId}/statement`);
                  }
                }}
                className="cursor-pointer p-3 transition-colors active:bg-slate-50 dark:active:bg-slate-800/40 focus:outline-none"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {customer.companyName}
                    </h2>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {customer.partyType === 'supplier'
                        ? 'Vendor'
                        : customer.partyType === 'both'
                          ? 'Customer & vendor'
                          : 'Customer'}
                      {customer.businessPhone || customer.homePhone ? ` · ${customer.businessPhone || customer.homePhone}` : ''}
                      {summaryMismatch ? ' · Reconciled' : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                    <div className="text-right">
                      <span
                        className={`block font-mono text-sm font-bold tabular-nums ${
                          netBalance < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatNaira(netBalance)}
                      </span>
                    </div>
                    <div className="relative">
                      <button
                        type="button"
                        aria-label={`Actions for ${customer.companyName}`}
                        aria-expanded={openActionMenuId === customer.customerId}
                        onClick={() =>
                          setOpenActionMenuId((id) => (id === customer.customerId ? null : customer.customerId))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {openActionMenuId === customer.customerId && (
                        <div className="absolute right-0 z-30 mt-1 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-[#151F2B]">
                          <button
                            type="button"
                            onClick={() => {
                              setViewingCustomer(customer);
                              setOpenActionMenuId(null);
                            }}
                            className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            View details
                          </button>
                          {canRecordPayment && (
                            <button
                              type="button"
                              onClick={() => {
                                openPaymentFor(customer.customerId);
                                setOpenActionMenuId(null);
                              }}
                              className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Record payment
                            </button>
                          )}
                          {canEditCustomer && (
                            <button
                              type="button"
                              onClick={() => openCustomerEdit(customer)}
                              className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Edit account
                            </button>
                          )}
                          {canDeleteCustomer && (
                            <button
                              type="button"
                              disabled={!canDeleteAccountLocally(customer)}
                              onClick={() => void handleDeleteCustomer(customer)}
                              className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-400 dark:text-red-400 dark:hover:bg-red-500/10 dark:disabled:text-slate-600"
                            >
                              Delete account
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] dark:bg-slate-800/40">
                  <div>
                    <span className="block text-slate-500 dark:text-slate-400">Opening</span>
                    <span className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {formatNaira(openingAtDate)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500 dark:text-slate-400">Charges</span>
                    <span className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {formatNaira(totalPurchased)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-slate-500 dark:text-slate-400">Paid</span>
                    <span className="font-mono font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatNaira(totalPaid)}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {isStatementRoute && selectedCustomer && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Current / Not Due"
            value={formatNaira(agingSummary.current)}
            subtext="Outstanding invoice balance"
            tone="emerald"
            emphasizeValue
          />
          <StatCard
            label="1–30 Days"
            value={formatNaira(agingSummary.days1to30)}
            subtext="Outstanding invoice balance"
            tone="amber"
            emphasizeValue={agingSummary.days1to30 > 0}
          />
          <StatCard
            label="31–60 Days"
            value={formatNaira(agingSummary.days31to60)}
            subtext="Outstanding invoice balance"
            tone="amber"
            emphasizeValue={agingSummary.days31to60 > 0}
          />
          <StatCard
            label="Over 60 Days"
            value={formatNaira(agingSummary.over60)}
            subtext="Outstanding invoice balance"
            tone="rose"
            emphasizeValue={agingSummary.over60 > 0}
          />
        </div>
      )}

      <Modal
        open={customerDialogOpen}
        onClose={() => {
          if (!savingCustomer) setCustomerDialogOpen(false);
        }}
        eyebrow="Account Directory"
        title={editingCustomer ? 'Edit account' : 'Add customer or vendor'}
        subtitle="Account changes keep existing orders, payments, and calculated balances linked by account ID."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="erp-label">
                Company / Account Name <span className="text-red-600 dark:text-red-400">Required</span>
              </label>
              <input
                required
                maxLength={120}
                autoFocus
                value={customerForm.companyName}
                onChange={(event) => setCustomerForm((form) => ({ ...form, companyName: event.target.value }))}
                className="erp-input"
                placeholder="Business or person name"
              />
            </div>
            <div>
              <label className="erp-label">Account Type</label>
              <select
                value={customerForm.partyType ?? 'customer'}
                onChange={(event) =>
                  setCustomerForm((form) => ({
                    ...form,
                    partyType: event.target.value as CustomerVendor['partyType'],
                  }))
                }
                className="erp-select"
              >
                <option value="customer">Customer</option>
                <option value="supplier">Vendor</option>
                <option value="both">Customer &amp; vendor</option>
              </select>
            </div>
            <div>
              <label className="erp-label">Contact Person</label>
              <input
                maxLength={100}
                value={customerForm.contactPerson}
                onChange={(event) => setCustomerForm((form) => ({ ...form, contactPerson: event.target.value }))}
                className="erp-input"
                placeholder="Contact name"
              />
            </div>
            <div>
              <label className="erp-label">Business Phone</label>
              <input
                maxLength={40}
                value={customerForm.businessPhone}
                onChange={(event) => setCustomerForm((form) => ({ ...form, businessPhone: event.target.value }))}
                className="erp-input"
                placeholder="Business phone"
              />
            </div>
            <div>
              <label className="erp-label">Alternative Phone</label>
              <input
                maxLength={40}
                value={customerForm.homePhone}
                onChange={(event) => setCustomerForm((form) => ({ ...form, homePhone: event.target.value }))}
                className="erp-input"
                placeholder="Optional"
              />
            </div>
            <div>
              <label className="erp-label">City</label>
              <input
                maxLength={80}
                value={customerForm.city}
                onChange={(event) => setCustomerForm((form) => ({ ...form, city: event.target.value }))}
                className="erp-input"
                placeholder="City"
              />
            </div>
            <div>
              <label className="erp-label">Opening Balance (₦)</label>
              <input
                type="number"
                step="0.01"
                value={customerForm.openingBalance}
                onChange={(event) =>
                  setCustomerForm((form) => ({ ...form, openingBalance: Number(event.target.value) }))
                }
                className="erp-input tabular-nums"
              />
              <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                Uses the app’s existing account balance sign convention.
              </span>
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label">Address</label>
              <textarea
                rows={2}
                maxLength={300}
                value={customerForm.address}
                onChange={(event) => setCustomerForm((form) => ({ ...form, address: event.target.value }))}
                className="erp-textarea"
                placeholder="Street address"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label">Notes</label>
              <textarea
                rows={3}
                maxLength={1000}
                value={customerForm.notes}
                onChange={(event) => setCustomerForm((form) => ({ ...form, notes: event.target.value }))}
                className="erp-textarea"
                placeholder="Optional notes"
              />
            </div>
          </div>

          {customerError && (
            <p role="alert" className="erp-banner-error">
              {customerError}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 dark:border-slate-800 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingCustomer}
              onClick={() => setCustomerDialogOpen(false)}
              className="erp-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingCustomer} className="erp-btn-primary">
              {savingCustomer ? 'Saving…' : editingCustomer ? 'Save changes' : 'Create account'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(viewingCustomer)}
        onClose={() => setViewingCustomer(null)}
        eyebrow="Account Details"
        title={viewingCustomer?.companyName || ''}
        subtitle={
          viewingCustomer
            ? `${
                viewingCustomer.partyType === 'supplier'
                  ? 'Vendor'
                  : viewingCustomer.partyType === 'both'
                    ? 'Customer & vendor'
                    : 'Customer'
              } · Account #${viewingCustomer.customerId}`
            : undefined
        }
        maxWidthClass="max-w-xl"
        footer={
          viewingCustomer ? (
            <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <button
                type="button"
                onClick={() => {
                  navigate(`/customers/${viewingCustomer.customerId}/statement`);
                  setViewingCustomer(null);
                }}
                className="erp-btn-secondary"
              >
                View statement
              </button>
              <div className="flex gap-2">
                {canRecordPayment && (
                  <button
                    type="button"
                    onClick={() => {
                      const customerId = viewingCustomer.customerId;
                      setViewingCustomer(null);
                      openPaymentFor(customerId);
                    }}
                    className="erp-btn-secondary"
                  >
                    Record payment
                  </button>
                )}
                {canEditCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      const customer = viewingCustomer;
                      setViewingCustomer(null);
                      openCustomerEdit(customer);
                    }}
                    className="erp-btn-primary"
                  >
                    Edit account
                  </button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        {viewingCustomer && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                ['Contact Person', viewingCustomer.contactPerson],
                ['Business Phone', viewingCustomer.businessPhone],
                ['Alternative Phone', viewingCustomer.homePhone],
                ['City', viewingCustomer.city],
                ['Address', viewingCustomer.address],
                ['Opening Balance', formatNaira(viewingCustomer.openingBalance)],
              ].map(([label, value]) => (
                <div key={label} className="erp-card-muted p-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
                  <p className="mt-1 break-words text-sm font-medium text-slate-900 dark:text-slate-100">
                    {value || '—'}
                  </p>
                </div>
              ))}
            </div>
            {viewingCustomer.notes && (
              <div className="erp-card-muted p-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">Notes</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
                  {viewingCustomer.notes}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean((canRecordPayment || canEditPayment) && paymentOpen)}
        onClose={() => {
          setPaymentOpen(false);
          setEditingPayment(null);
          setPaymentType('receipt');
        }}
        eyebrow="Settlement"
        title={paymentType === 'refund' ? 'Record Bank Refund' : editingPayment ? 'Edit Payment' : 'Record Payment'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleAddPayment} className="space-y-4">
          {!editingPayment && (
            <div>
              <label className="erp-label">Transaction type</label>
              <select
                value={paymentType}
                onChange={(event) => {
                  setPaymentType(event.target.value as 'receipt' | 'refund');
                  setPaymentAllocations([]);
                }}
                className="erp-select"
              >
                <option value="receipt">Customer payment received</option>
                <option value="refund">Partial refund to customer bank account</option>
              </select>
            </div>
          )}

          <div>
            <label className="erp-label">Customer / Vendor</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                required
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={partyPickerOpen}
                aria-controls="payment-party-options"
                value={partyPickerOpen ? partySearch : selectedCustomer?.companyName || ''}
                onFocus={() => {
                  setPartySearch('');
                  setPartyPickerOpen(true);
                }}
                onBlur={() => window.setTimeout(() => setPartyPickerOpen(false), 120)}
                onChange={(event) => {
                  setPartySearch(event.target.value);
                  setSelectedCustomerId(0);
                  setPaymentAllocations([]);
                  setPartyPickerOpen(true);
                }}
                placeholder="Search by name, contact, or phone"
                className="erp-input !pl-9"
              />
              {partyPickerOpen && (
                <div
                  id="payment-party-options"
                  role="listbox"
                  className="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-[#151F2B]"
                >
                  {filteredParties.length ? (
                    filteredParties.map((party) => (
                      <button
                        type="button"
                        role="option"
                        aria-selected={selectedCustomerId === party.customerId}
                        key={party.customerId}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setSelectedCustomerId(party.customerId);
                          setPartySearch(party.companyName);
                          setPartyPickerOpen(false);
                          setPaymentAllocations([]);
                        }}
                        className="w-full rounded-lg px-3 py-2 text-left hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                      >
                        <span className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                          {party.companyName}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {party.contactPerson}
                          {party.businessPhone || party.homePhone
                            ? ` · ${party.businessPhone || party.homePhone}`
                            : ''}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="p-3 text-sm text-slate-500 dark:text-slate-400">
                      No matching customers or vendors.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="erp-label">Payment Date</label>
              <FormattedDateInput
                required
                aria-required="true"
                placeholder="Choose the actual payment date"
                value={payDate}
                onChange={setPayDate}
                dateFormat={dateFormat}
                className="erp-input"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Required · select the date the funds were received.
              </p>
            </div>
            <div>
              <label className="erp-label">Amount Paid (₦)</label>
              <input
                type="number"
                required
                min={1}
                step="0.01"
                value={amountPaid}
                onChange={(e) => setAmountPaid(Number(e.target.value))}
                className="erp-input tabular-nums"
              />
            </div>
          </div>

          <div>
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-[#0F1721]">
                <div>
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Apply across invoices{' '}
                    <span className="font-normal text-slate-500 dark:text-slate-400">(optional)</span>
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Choose open invoices and enter the amount for each.
                  </p>
                </div>
                <StatusBadge tone="neutral">{payableInvoices.length} open</StatusBadge>
              </div>
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto p-2 dark:divide-slate-800">
                {payableInvoices.length === 0 ? (
                  <p className="p-3 text-sm text-slate-500 dark:text-slate-400">
                    Select a customer or vendor to see open invoices.
                  </p>
                ) : (
                  payableInvoices.map(({ order, status }) => {
                    const invoiceId = order.invoiceId || String(order.purchaseId);
                    const allocation = paymentAllocations.find((item) => item.invoiceId === invoiceId);
                    return (
                      <div
                        key={order.id}
                        className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_minmax(96px,124px)] items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <input
                          className="h-4 w-4 accent-emerald-600"
                          type="checkbox"
                          checked={Boolean(allocation)}
                          onChange={(e) =>
                            setPaymentAllocations((current) =>
                              e.target.checked
                                ? [
                                    ...current,
                                    { invoiceId, amount: Math.min(amountPaid || status.outstanding, status.outstanding) },
                                  ]
                                : current.filter((item) => item.invoiceId !== invoiceId)
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-mono font-medium text-slate-900 dark:text-slate-100">
                            {invoiceId}
                          </span>
                          <span className="block truncate text-slate-500 dark:text-slate-400">
                            {formatDisplayDate(order.recordDate, dateFormat)} · {order.orderType} · Due{' '}
                            {formatNaira(status.outstanding)}
                          </span>
                        </span>
                        {allocation ? (
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={allocation.amount}
                            onChange={(e) =>
                              setPaymentAllocations((current) =>
                                current.map((item) =>
                                  item.invoiceId === invoiceId ? { ...item, amount: Number(e.target.value) } : item
                                )
                              )
                            }
                            className="erp-input !py-1.5 text-right tabular-nums"
                            aria-label={`Allocation for ${invoiceId}`}
                          />
                        ) : (
                          <span className="text-right text-slate-400 dark:text-slate-500">Unselected</span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0F1721] dark:text-slate-400">
                <span>
                  Allocated:{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {formatNaira(paymentAllocations.reduce((sum, allocation) => sum + allocation.amount, 0))}
                  </strong>
                </span>
                <span>
                  Payment:{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">{formatNaira(amountPaid)}</strong>
                </span>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              If no invoices are selected, the payment will remain unallocated. When selected, allocations must add up to the payment amount.
            </p>
          </div>

          <div>
            <label className="erp-label">Channel</label>
            <select
              value={paymentChannel}
              onChange={(e) => setPaymentChannel(e.target.value)}
              className="erp-select"
            >
              {(paymentMethods.length > 0 ? paymentMethods.map((m) => m.name) : ['Bank', 'Cash']).map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" disabled={savingPayment} className="erp-btn-primary w-full sm:py-2">
            {savingPayment ? 'Saving...' : editingPayment ? 'Update Payment' : 'Save Payment'}
          </button>

          {paymentError && (
            <p role="alert" className="erp-banner-error">
              {paymentError}
            </p>
          )}
          {paymentSuccess && (
            <p role="status" className="erp-banner-success">
              {paymentSuccess}
            </p>
          )}
        </form>
      </Modal>

      {isStatementRoute && selectedCustomer && (
        <div className="erp-card space-y-3 sm:space-y-4 p-3.5 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Account Statement</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Opening balance and filtered activity through the selected period.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              {!fullHistoryLoaded && (
                <button type="button" onClick={loadFullHistory} className="erp-btn-secondary col-span-2 !h-8 !px-3 !py-1 text-xs sm:col-span-1">
                  Load Full History
                </button>
              )}
              <FormattedDateInput
                aria-label="Statement start date"
                value={fromDate}
                onChange={setFromDate}
                dateFormat={dateFormat}
                className="erp-input !h-8 !w-full sm:!w-auto !py-1 text-xs"
              />
              <FormattedDateInput
                aria-label="Statement end date"
                value={toDate}
                onChange={setToDate}
                dateFormat={dateFormat}
                className="erp-input !h-8 !w-full sm:!w-auto !py-1 text-xs"
              />
              <button type="button" onClick={exportStatementExcel} className="erp-btn-secondary hidden md:inline-flex !px-3 !py-1.5 text-xs">
                <Download className="h-3.5 w-3.5" />
                Excel
              </button>
              <button type="button" onClick={exportStatementPdf} className="erp-btn-primary hidden md:inline-flex !px-3 !py-1.5 text-xs">
                <Download className="h-3.5 w-3.5" />
                PDF
              </button>
            </div>
          </div>

          <div className="hidden md:block erp-table-wrap max-h-96 overflow-y-auto">
            <table className="erp-table">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="text-right">Charge / Credit</th>
                  <th className="text-right">Payment</th>
                  <th className="text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {statementRows.map((r) => (
                  <tr
                    key={r.sortOrder}
                    tabIndex={r.sourceType === 'opening' ? undefined : 0}
                    aria-label={r.sourceType === 'opening' ? 'Opening balance' : `View ${r.description} details`}
                    onClick={() => openStatementTransaction(r)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        openStatementTransaction(r);
                      }
                    }}
                    className={r.sourceType === 'opening' ? '' : 'cursor-pointer focus:outline-none'}
                  >
                    <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                      {formatDisplayDate(r.transDate, dateFormat)}
                    </td>
                    <td className="text-slate-900 dark:text-slate-100">{r.description}</td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.purchase ? formatNaira(r.purchase) : '—'}
                    </td>
                    <td className="text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {r.payment ? formatNaira(r.payment) : '—'}
                    </td>
                    <td
                      className={`text-right font-mono font-semibold tabular-nums ${
                        r.balance < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {formatNaira(r.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800 md:hidden">
            {statementRows.map((r) => (
              <div
                key={r.sortOrder}
                onClick={() => openStatementTransaction(r)}
                className={`p-3 ${r.sourceType === 'opening' ? 'bg-slate-50/60 dark:bg-slate-900/30' : 'cursor-pointer active:bg-slate-50 dark:active:bg-slate-800/40'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{r.description}</p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {formatDisplayDate(r.transDate, dateFormat)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={`font-mono text-xs font-bold tabular-nums ${
                        r.balance < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {formatNaira(r.balance)}
                    </p>
                    {r.purchase ? (
                      <p className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                        Chg {formatNaira(r.purchase)}
                      </p>
                    ) : r.payment ? (
                      <p className="font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-400">
                        Paid {formatNaira(r.payment)}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {isStatementRoute && selectedCustomer && (
        <section className="erp-card overflow-hidden">
          <div className="border-b border-slate-200 p-3.5 sm:p-4 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Payment History</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {payments.filter((payment) => payment.customerId === selectedCustomerId).length} payments recorded · tap an item for details.
            </p>
          </div>
          {paymentActionMessage && (
            <p role="status" className="erp-banner-warning mx-4 mt-3">
              {paymentActionMessage}
            </p>
          )}
          <div className="hidden md:block overflow-x-auto">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>Channel</th>
                  <th>Invoice allocation</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {payments
                  .filter((payment) => payment.customerId === selectedCustomerId)
                  .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.paymentId - b.paymentId)
                  .map((payment) => (
                    <tr
                      key={payment.id}
                      tabIndex={0}
                      aria-label={`Open payment ${payment.paymentId} details`}
                      onClick={() => setSelectedTransaction({ kind: 'payment', transaction: payment })}
                      onKeyDown={(event) => {
                        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                          event.preventDefault();
                          setSelectedTransaction({ kind: 'payment', transaction: payment });
                        }
                      }}
                      className="cursor-pointer focus:outline-none"
                    >
                      <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDisplayDate(payment.paymentDate, dateFormat)}
                      </td>
                      <td className="font-mono font-medium text-slate-900 dark:text-slate-100">#{payment.paymentId}</td>
                      <td className="text-slate-700 dark:text-slate-300">{payment.paymentChannel}</td>
                      <td className="text-slate-600 dark:text-slate-400">
                        {payment.allocations?.map((allocation) => allocation.invoiceId).join(', ') ||
                          (payment.purchaseId ? `#${payment.purchaseId}` : 'Unallocated')}
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatNaira(payment.amountPaid)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
            {payments
              .filter((payment) => payment.customerId === selectedCustomerId)
              .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.paymentId - a.paymentId)
              .map((payment) => (
                <button
                  key={payment.id}
                  type="button"
                  onClick={() => setSelectedTransaction({ kind: 'payment', transaction: payment })}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left active:bg-slate-50 dark:active:bg-slate-800/40"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Receipt #{payment.paymentId} · {payment.paymentChannel}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatDisplayDate(payment.paymentDate, dateFormat)} ·{' '}
                      {payment.allocations?.map((allocation) => allocation.invoiceId).join(', ') ||
                        (payment.purchaseId ? `#${payment.purchaseId}` : 'Unallocated')}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatNaira(payment.amountPaid)}
                  </span>
                </button>
              ))}
          </div>
        </section>
      )}

      <Modal
        open={Boolean(selectedTransaction)}
        onClose={() => setSelectedTransaction(null)}
        eyebrow={
          selectedOrder
            ? selectedOrder.orderType === 'Return'
              ? 'Credit note'
              : selectedOrderIsPurchase
                ? 'Supplier transaction'
                : 'Customer transaction'
            : selectedPayment
              ? 'Payment details'
              : undefined
        }
        title={
          selectedOrder
            ? selectedOrder.invoiceId || `#${selectedOrder.purchaseId}`
            : selectedPayment
              ? `Receipt #${String(selectedPayment.paymentId).padStart(6, '0')}`
              : ''
        }
        subtitle={
          selectedOrder
            ? `${formatDisplayDate(selectedOrder.recordDate, dateFormat)} · ${selectedOrderSettlement?.status || selectedOrder.status || 'Posted'}`
            : selectedPayment
              ? `${formatDisplayDate(selectedPayment.paymentDate, dateFormat)} · ${
                  selectedPaymentSide === 'supplier'
                    ? 'Supplier payment'
                    : selectedPaymentSide === 'customer'
                      ? 'Customer receipt'
                      : 'Unclassified account payment'
                }`
              : undefined
        }
        maxWidthClass="max-w-4xl"
        zIndexClass="z-[120]"
        footer={
          selectedOrder ? (
            <div className="flex w-full flex-wrap justify-end gap-2">
              <button type="button" onClick={() => printOrderInvoice(selectedOrder)} className="erp-btn-secondary">
                Print invoice
              </button>
              <button type="button" onClick={() => downloadOrderInvoiceImage(selectedOrder)} className="erp-btn-secondary">
                <ImageDown className="h-4 w-4" />
                Download PNG
              </button>
              {canEditSelectedOrder && selectedOrder.status !== 'Cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    const base = selectedOrderIsPurchase ? '/purchases' : '/sales';
                    const id = selectedOrder.id;
                    setSelectedTransaction(null);
                    navigate(`${base}?edit=${encodeURIComponent(id)}`);
                  }}
                  className="erp-btn-primary"
                >
                  Edit transaction
                </button>
              )}
              {canRecordPayment &&
                selectedOrder.customerId != null &&
                selectedOrder.status !== 'Cancelled' &&
                selectedOrder.status !== 'Draft' &&
                selectedOrder.orderType !== 'Return' &&
                (selectedOrderSettlement?.outstanding ?? 0) > 0.005 && (
                  <button
                    type="button"
                    onClick={() => openPaymentForInvoice(selectedOrder)}
                    className="inline-flex items-center justify-center rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                  >
                    Record payment
                  </button>
                )}
            </div>
          ) : selectedPayment ? (
            <div className="flex w-full flex-wrap justify-end gap-2">
              <button type="button" onClick={() => printPaymentReceipt(selectedPayment)} className="erp-btn-secondary">
                Print receipt
              </button>
              <button
                type="button"
                onClick={() => downloadPaymentReceiptImageFile(selectedPayment)}
                className="erp-btn-secondary"
              >
                <ImageDown className="h-4 w-4" />
                Download PNG
              </button>
              {canEditPayment && (
                <button
                  type="button"
                  onClick={() => {
                    const payment = selectedPayment;
                    setSelectedTransaction(null);
                    openPaymentEdit(payment);
                  }}
                  className="erp-btn-primary"
                >
                  Edit payment
                </button>
              )}
              {canDeletePayment && (
                <button
                  type="button"
                  disabled={deletingPaymentId === selectedPayment.id}
                  onClick={() => void handleDeletePayment(selectedPayment)}
                  className="erp-btn-danger"
                >
                  {deletingPaymentId === selectedPayment.id ? 'Deleting…' : 'Delete payment'}
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {selectedOrder ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {selectedOrderIsPurchase ? 'Supplier' : 'Customer'}
                </p>
                <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {customers.find((customer) => customer.customerId === selectedOrder.customerId)?.companyName ||
                    'Account not found'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Account #{selectedOrder.customerId ?? '—'}
                </p>
              </div>
              <div className="erp-card-muted p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Transaction date · due date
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
                  Total · outstanding
                </p>
                <p className="mt-1 font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatNaira(selectedOrder.totalAmount)}
                </p>
                <p className="mt-1 font-mono text-xs font-medium text-amber-700 tabular-nums dark:text-amber-400">
                  {formatNaira(selectedOrderSettlement?.outstanding ?? 0)} outstanding
                </p>
              </div>
            </div>

            {selectedOrderSettlement &&
              selectedOrder.orderType !== 'Return' &&
              (selectedOrderSettlement.paid > 0.005 || selectedOrderSettlement.credits > 0.005) && (
                <div className="erp-banner-warning">
                  <p className="font-semibold">Invoice correction</p>
                  <p className="mt-1 leading-relaxed">
                    This invoice has {formatNaira(selectedOrderSettlement.paid + selectedOrderSettlement.credits)}{' '}
                    already covered. A higher corrected price makes the difference outstanding. A lower corrected price
                    is allowed; the excess payment is retained as a customer credit of{' '}
                    {formatNaira(selectedOrderSettlement.overpaid)}. If quantity must be reversed, use a{' '}
                    <strong>Return/Credit Note</strong> linked to this invoice and enter the corrected quantity and
                    price so the stock reversal and credit are documented together.
                  </p>
                </div>
              )}

            <div className="erp-table-wrap">
              <table className="erp-table min-w-[540px]">
                <thead>
                  <tr>
                    <th>Product / service</th>
                    <th className="text-right">Quantity</th>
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
                    <td className="px-3.5 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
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

            {selectedOrderPayments.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Payments linked to this transaction
                </h3>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {selectedOrderPayments.map((payment) => (
                    <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <div>
                        <p className="font-medium text-slate-900 tabular-nums dark:text-slate-100">
                          {formatDisplayDate(payment.paymentDate, dateFormat)} ·{' '}
                          <span className="font-mono">{formatNaira(payment.amountPaid)}</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Receipt #{String(payment.paymentId).padStart(6, '0')} · {payment.paymentChannel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedTransaction({ kind: 'payment', transaction: payment })}
                        className="erp-btn-secondary !px-3 !py-1.5 text-xs"
                      >
                        View payment details
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          selectedPayment && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="erp-card-muted p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Account
                  </p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {selectedPaymentAccount?.companyName || 'Account not found'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Account #{selectedPayment.customerId ?? '—'}
                  </p>
                </div>
                <div className="erp-card-muted p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Payment channel
                  </p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {selectedPayment.paymentChannel}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Recorded {formatDisplayDate(selectedPayment.paymentDate, dateFormat)}
                  </p>
                </div>
                <div className="erp-card-muted p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Amount
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                    {formatNaira(selectedPayment.amountPaid)}
                  </p>
                </div>
              </div>

              <section className="erp-card-muted p-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Invoice allocation</h3>
                {selectedPayment.allocations?.length ? (
                  <div className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                    {selectedPayment.allocations.map((allocation) => (
                      <div key={allocation.invoiceId} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <span className="font-mono text-slate-800 dark:text-slate-200">{allocation.invoiceId}</span>
                        <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatNaira(allocation.amount)}
                        </strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                    This payment is unallocated
                    {selectedPayment.purchaseId ? ` · legacy transaction #${selectedPayment.purchaseId}` : ''}.
                  </p>
                )}
              </section>
            </div>
          )
        )}
      </Modal>
    </div>
  );
}

