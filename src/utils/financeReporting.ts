import type { CustomerVendor, FarmExpense, Order, Payment } from '../types/farm';
import { getInvoicePaymentStatus } from './invoiceStatus';

export type FinancePartySide = 'customer' | 'supplier' | 'unknown';

export interface AgingBuckets {
  current: number;
  days1to30: number;
  days31to60: number;
  over60: number;
}

export interface AgedInvoiceRow {
  partySide: Exclude<FinancePartySide, 'unknown'>;
  partyName: string;
  invoiceId: string;
  invoiceDate: string;
  dueDate: string;
  daysOverdue: number;
  outstanding: number;
}

export interface FinancePeriodReport {
  fromDate: string;
  toDate: string;
  salesBilled: number;
  salesReturns: number;
  netSales: number;
  otherCustomerCharges: number;
  purchasesBilled: number;
  otherSupplierCharges: number;
  customerReceipts: number;
  supplierPayments: number;
  unclassifiedPayments: number;
  operatingExpenses: number;
  netCategorizedCashMovement: number;
  receivablesAsOf: number;
  payablesAsOf: number;
  receivableAging: AgingBuckets;
  payableAging: AgingBuckets;
  agedInvoices: AgedInvoiceRow[];
  expensesByCategory: Array<{ category: string; amount: number }>;
  periodOrderCount: number;
  periodPaymentCount: number;
  periodExpenseCount: number;
}

const EMPTY_BUCKETS = (): AgingBuckets => ({ current: 0, days1to30: 0, days31to60: 0, over60: 0 });
const isPosted = (order: Order) => order.status !== 'Cancelled' && order.status !== 'Draft';
const isInPeriod = (date: string | null | undefined, fromDate: string, toDate: string) => Boolean(date && date >= fromDate && date <= toDate);

export function getOrderPartySide(order: Order): FinancePartySide {
  if (order.partyType === 'customer' || order.partyType === 'supplier') return order.partyType;
  return order.orderType === 'Purchase' ? 'supplier' : 'customer';
}

/**
 * Resolve old payments without partyType from invoice links and the account type.
 * A joint customer/vendor payment with no allocation remains unclassified rather
 * than being silently added to the wrong side of the cash report.
 */
export function getPaymentPartySide(payment: Payment, orders: Order[], customers: CustomerVendor[]): FinancePartySide {
  if (payment.partyType === 'customer' || payment.partyType === 'supplier') return payment.partyType;
  const accountOrders = orders.filter((order) => order.customerId === payment.customerId);
  const linkedOrders = accountOrders.filter((order) => {
    const byAllocation = payment.allocations?.some((allocation) =>
      allocation.invoiceId === order.invoiceId || allocation.invoiceId === String(order.purchaseId)
    ) ?? false;
    const byLegacyReference = !payment.allocations?.length && payment.purchaseId != null && order.purchaseId === payment.purchaseId;
    return byAllocation || byLegacyReference;
  });
  const linkedSides = new Set(linkedOrders.map(getOrderPartySide));
  if (linkedSides.size === 1) return [...linkedSides][0];
  if (linkedSides.size > 1) return 'unknown';

  const account = customers.find((candidate) => candidate.customerId === payment.customerId);
  if (account?.partyType === 'supplier') return 'supplier';
  if (account?.partyType === 'both') return 'unknown';
  // Legacy accounts without a party type were customer accounts in the old app.
  return 'customer';
}

function addToBucket(buckets: AgingBuckets, amount: number, dueDate: string, asOfDate: string) {
  const overdueDays = dueDate < asOfDate
    ? Math.max(0, Math.floor((Date.parse(`${asOfDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000))
    : 0;
  if (overdueDays === 0) buckets.current += amount;
  else if (overdueDays <= 30) buckets.days1to30 += amount;
  else if (overdueDays <= 60) buckets.days31to60 += amount;
  else buckets.over60 += amount;
}

export function buildFinancePeriodReport(input: {
  fromDate: string;
  toDate: string;
  orders: Order[];
  payments: Payment[];
  expenses: FarmExpense[];
  customers: CustomerVendor[];
}): FinancePeriodReport {
  const { fromDate, toDate, orders, payments, expenses, customers } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
    throw new RangeError('Choose a valid start date that is on or before the end date.');
  }

  const periodOrders = orders.filter((order) => isPosted(order) && isInPeriod(order.recordDate, fromDate, toDate));
  const periodPayments = payments.filter((payment) => isInPeriod(payment.paymentDate, fromDate, toDate));
  const periodExpenses = expenses.filter((expense) => isInPeriod(expense.expenseDate, fromDate, toDate));
  const ordersAsOf = orders.filter((order) => isPosted(order) && order.recordDate <= toDate);
  const paymentsAsOf = payments.filter((payment) => payment.paymentDate <= toDate);

  const salesBilled = periodOrders.filter((order) => order.orderType === 'Sale').reduce((sum, order) => sum + order.totalAmount, 0);
  const salesReturns = periodOrders.filter((order) => order.orderType === 'Return' && getOrderPartySide(order) === 'customer').reduce((sum, order) => sum + order.totalAmount, 0);
  const otherCustomerCharges = periodOrders.filter((order) => order.orderType === 'Other' && getOrderPartySide(order) === 'customer').reduce((sum, order) => sum + order.totalAmount, 0);
  const purchasesBilled = periodOrders.filter((order) => order.orderType === 'Purchase').reduce((sum, order) => sum + order.totalAmount, 0);
  const otherSupplierCharges = periodOrders.filter((order) => order.orderType === 'Other' && getOrderPartySide(order) === 'supplier').reduce((sum, order) => sum + order.totalAmount, 0);

  let customerReceipts = 0;
  let supplierPayments = 0;
  let unclassifiedPayments = 0;
  for (const payment of periodPayments) {
    const side = getPaymentPartySide(payment, orders, customers);
    if (side === 'customer') customerReceipts += (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid;
    else if (side === 'supplier') supplierPayments += payment.amountPaid;
    else unclassifiedPayments += payment.amountPaid;
  }

  const operatingExpenses = periodExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const expensesByCategoryMap = new Map<string, number>();
  periodExpenses.forEach((expense) => expensesByCategoryMap.set(expense.category, (expensesByCategoryMap.get(expense.category) ?? 0) + expense.amount));

  let receivablesAsOf = 0;
  let payablesAsOf = 0;
  const receivableAging = EMPTY_BUCKETS();
  const payableAging = EMPTY_BUCKETS();
  const agedInvoices: AgedInvoiceRow[] = [];

  for (const account of customers) {
    const accountOrders = ordersAsOf.filter((order) => order.customerId === account.customerId);
    const accountPayments = paymentsAsOf.filter((payment) => payment.customerId === account.customerId);
    const customerOrders = accountOrders.filter((order) => getOrderPartySide(order) === 'customer');
    const supplierOrders = accountOrders.filter((order) => getOrderPartySide(order) === 'supplier');
    const customerPaid = accountPayments.filter((payment) => getPaymentPartySide(payment, orders, customers) === 'customer').reduce((sum, payment) => sum + (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid, 0);
    const supplierPaid = accountPayments.filter((payment) => getPaymentPartySide(payment, orders, customers) === 'supplier').reduce((sum, payment) => sum + (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid, 0);
    const customerCharges = customerOrders.reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
    const supplierCharges = supplierOrders.reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
    const hasCustomerSide = account.partyType !== 'supplier' && (account.partyType === 'customer' || account.partyType === 'both' || customerOrders.length > 0 || account.partyType === undefined);
    const hasSupplierSide = account.partyType === 'supplier' || account.partyType === 'both' || supplierOrders.length > 0;

    if (hasCustomerSide) {
      const opening = account.partyType === 'supplier' ? 0 : account.openingBalance;
      receivablesAsOf += Math.max(0, customerCharges - customerPaid - opening);
    }
    if (hasSupplierSide) {
      const opening = account.partyType === 'supplier' ? account.openingBalance : 0;
      payablesAsOf += Math.max(0, supplierCharges - supplierPaid - opening);
    }
  }

  for (const order of ordersAsOf) {
    if (order.orderType === 'Return') continue;
    const side = getOrderPartySide(order);
    if (side !== 'customer' && side !== 'supplier') continue;
    const status = getInvoicePaymentStatus(order, paymentsAsOf, ordersAsOf);
    if (status.outstanding <= 0.005) continue;
    const dueDate = order.dueDate || order.recordDate;
    const partyName = customers.find((account) => account.customerId === order.customerId)?.companyName || `Account #${order.customerId ?? '—'}`;
    const daysOverdue = dueDate < toDate
      ? Math.max(0, Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000))
      : 0;
    const row: AgedInvoiceRow = {
      partySide: side,
      partyName,
      invoiceId: order.invoiceId || String(order.purchaseId),
      invoiceDate: order.recordDate,
      dueDate,
      daysOverdue,
      outstanding: status.outstanding,
    };
    agedInvoices.push(row);
    addToBucket(side === 'customer' ? receivableAging : payableAging, status.outstanding, dueDate, toDate);
  }

  agedInvoices.sort((a, b) => b.daysOverdue - a.daysOverdue || b.outstanding - a.outstanding || a.dueDate.localeCompare(b.dueDate));
  return {
    fromDate,
    toDate,
    salesBilled,
    salesReturns,
    netSales: salesBilled - salesReturns,
    otherCustomerCharges,
    purchasesBilled,
    otherSupplierCharges,
    customerReceipts,
    supplierPayments,
    unclassifiedPayments,
    operatingExpenses,
    netCategorizedCashMovement: customerReceipts - supplierPayments - operatingExpenses,
    receivablesAsOf,
    payablesAsOf,
    receivableAging,
    payableAging,
    agedInvoices,
    expensesByCategory: Array.from(expensesByCategoryMap, ([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    periodOrderCount: periodOrders.length,
    periodPaymentCount: periodPayments.length,
    periodExpenseCount: periodExpenses.length,
  };
}
