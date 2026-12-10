import type { CustomerVendor, Order, OrderItem, Payment } from '../types/farm';
import { getInvoicePaymentStatus } from './invoiceStatus';
import { getOrderPartySide, getPaymentPartySide } from './financeReporting';

export type ReportSide = 'customer' | 'supplier';
export type InvoiceReportRow = {
  order: Order;
  partySide: ReportSide;
  partyName: string;
  amount: number;
  paid: number;
  outstanding: number;
  settlement: string;
  daysOverdue: number;
};
export type ProductReportRow = {
  key: string;
  productName: string;
  category: string;
  side: ReportSide;
  quantity: number;
  netValue: number;
  discount: number;
  transactions: number;
  averageUnitPrice: number;
};
export type PartyReportRow = {
  customerId: number | null;
  partyName: string;
  side: ReportSide;
  transactions: number;
  returns: number;
  netValue: number;
  averageOrderValue: number;
};
export type TrendReportRow = { date: string; sales: number; purchases: number; receipts: number; supplierPayments: number };
export type ChannelReportRow = { channel: string; receipts: number; supplierPayments: number; netCash: number; paymentCount: number };
export type SalesPurchaseReport = {
  periodOrders: Order[];
  invoiceRows: InvoiceReportRow[];
  trend: TrendReportRow[];
  products: ProductReportRow[];
  parties: PartyReportRow[];
  channels: ChannelReportRow[];
  metrics: {
    grossSales: number; salesReturns: number; otherCustomerCharges: number; netSales: number; salesCount: number; saleQuantity: number; averageSale: number;
    grossPurchases: number; purchaseReturns: number; otherSupplierCharges: number; netPurchases: number; purchaseCount: number; purchaseQuantity: number; averagePurchase: number;
    discounts: number; receipts: number; refunds: number; supplierPayments: number; paymentCount: number;
    receivables: number; payables: number; overdueReceivables: number; overduePayables: number;
    paidInvoiceCount: number; partialInvoiceCount: number; unpaidInvoiceCount: number;
  };
};

const validDateRange = (fromDate: string, toDate: string) => /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && fromDate <= toDate;
const posted = (order: Order) => order.status !== 'Draft' && order.status !== 'Cancelled';
const isInPeriod = (date: string | undefined, from: string, to: string) => Boolean(date && date >= from && date <= to);
const signFor = (order: Order) => order.orderType === 'Return' ? -1 : 1;
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const partyLabel = (order: Order, customers: CustomerVendor[]) => customers.find((c) => c.customerId === order.customerId)?.companyName || `Account #${order.customerId ?? '—'}`;

export function buildSalesPurchaseReport(input: {
  fromDate: string;
  toDate: string;
  orders: Order[];
  payments: Payment[];
  customers: CustomerVendor[];
}): SalesPurchaseReport {
  const { fromDate, toDate, orders, payments, customers } = input;
  if (!validDateRange(fromDate, toDate)) throw new RangeError('Choose valid dates with the start date on or before the end date.');
  const allPosted = orders.filter(posted);
  const periodOrders = allPosted.filter((order) => isInPeriod(order.recordDate, fromDate, toDate));
  const periodPayments = payments.filter((payment) => isInPeriod(payment.paymentDate, fromDate, toDate));
  const paymentSide = (payment: Payment): 'customer' | 'supplier' | 'unknown' => getPaymentPartySide(payment, orders, customers);

  const metrics = {
    grossSales: 0, salesReturns: 0, otherCustomerCharges: 0, netSales: 0, salesCount: 0, saleQuantity: 0, averageSale: 0,
    grossPurchases: 0, purchaseReturns: 0, otherSupplierCharges: 0, netPurchases: 0, purchaseCount: 0, purchaseQuantity: 0, averagePurchase: 0,
    discounts: 0, receipts: 0, refunds: 0, supplierPayments: 0, paymentCount: periodPayments.length,
    receivables: 0, payables: 0, overdueReceivables: 0, overduePayables: 0, paidInvoiceCount: 0, partialInvoiceCount: 0, unpaidInvoiceCount: 0,
  };
  const trends = new Map<string, TrendReportRow>();
  const trendKey = (date: string) => fromDate.slice(0, 7) === toDate.slice(0, 7) ? date : date.slice(0, 7);
  const getTrend = (date: string) => {
    const key = trendKey(date);
    if (!trends.has(key)) trends.set(key, { date: key, sales: 0, purchases: 0, receipts: 0, supplierPayments: 0 });
    return trends.get(key)!;
  };
  const productMap = new Map<string, ProductReportRow>();
  const partyMap = new Map<string, PartyReportRow>();
  const channels = new Map<string, ChannelReportRow>();
  const paidOrders = allPosted.filter((order) => order.recordDate <= toDate && order.orderType !== 'Return' && order.totalAmount > 0);
  const paymentsAsOf = payments.filter((payment) => payment.paymentDate <= toDate);
  const invoiceRows: InvoiceReportRow[] = [];

  for (const order of periodOrders) {
    const resolvedSide = getOrderPartySide(order);
    if (resolvedSide !== 'customer' && resolvedSide !== 'supplier') continue;
    const side: ReportSide = resolvedSide;
    const amount = Math.max(0, Number(order.totalAmount) || 0);
    const sign = signFor(order);
    const isReturn = order.orderType === 'Return';
    const trend = getTrend(order.recordDate);
    if (side === 'customer') {
      if (order.orderType === 'Sale') { metrics.grossSales += amount; metrics.salesCount += 1; trend.sales += amount; }
      else if (isReturn) { metrics.salesReturns += amount; trend.sales -= amount; }
      else if (order.orderType === 'Other') { metrics.otherCustomerCharges += amount; trend.sales += amount; }
      metrics.saleQuantity += order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * sign, 0);
    } else {
      if (order.orderType === 'Purchase') { metrics.grossPurchases += amount; metrics.purchaseCount += 1; trend.purchases += amount; }
      else if (isReturn) { metrics.purchaseReturns += amount; trend.purchases -= amount; }
      else if (order.orderType === 'Other') { metrics.otherSupplierCharges += amount; trend.purchases += amount; }
      metrics.purchaseQuantity += order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * sign, 0);
    }
    const pName = partyLabel(order, customers);
    const partyKey = `${side}:${order.customerId ?? 'none'}`;
    const currentParty = partyMap.get(partyKey) ?? { customerId: order.customerId, partyName: pName, side, transactions: 0, returns: 0, netValue: 0, averageOrderValue: 0 };
    currentParty.transactions += 1;
    currentParty.returns += isReturn ? 1 : 0;
    currentParty.netValue += sign * amount;
    partyMap.set(partyKey, currentParty);

    for (const item of order.items ?? []) {
      const itemKey = `${side}:${item.productUniqueId || item.productName.trim().toLowerCase()}`;
      const row = productMap.get(itemKey) ?? { key: itemKey, productName: item.productName || 'Unnamed product', category: item.category || 'Uncategorised', side, quantity: 0, netValue: 0, discount: 0, transactions: 0, averageUnitPrice: 0 };
      row.quantity += (Number(item.quantity) || 0) * sign;
      row.netValue += (Number(item.totalPrice) || 0) * sign;
      row.discount += Math.max(0, Number(item.discount) || 0);
      row.transactions += 1;
      productMap.set(itemKey, row);
      metrics.discounts += Math.max(0, Number(item.discount) || 0);
    }
  }
  metrics.netSales = metrics.grossSales + metrics.otherCustomerCharges - metrics.salesReturns;
  metrics.netPurchases = metrics.grossPurchases + metrics.otherSupplierCharges - metrics.purchaseReturns;
  metrics.averageSale = metrics.salesCount ? metrics.grossSales / metrics.salesCount : 0;
  metrics.averagePurchase = metrics.purchaseCount ? metrics.grossPurchases / metrics.purchaseCount : 0;
  for (const row of productMap.values()) row.averageUnitPrice = row.quantity !== 0 ? row.netValue / row.quantity : 0;
  for (const row of partyMap.values()) row.averageOrderValue = row.transactions ? row.netValue / row.transactions : 0;

  for (const payment of periodPayments) {
    const side = paymentSide(payment);
    const value = Number(payment.amountPaid) || 0;
    const refund = payment.paymentType === 'refund';
    const trend = getTrend(payment.paymentDate);
    const channel = payment.paymentChannel || 'Unspecified';
    const channelRow = channels.get(channel) ?? { channel, receipts: 0, supplierPayments: 0, netCash: 0, paymentCount: 0 };
    channelRow.paymentCount += 1;
    if (side === 'customer') {
      if (refund) { metrics.refunds += value; channelRow.receipts -= value; trend.receipts -= value; }
      else { metrics.receipts += value; channelRow.receipts += value; trend.receipts += value; }
    } else if (side === 'supplier') {
      metrics.supplierPayments += value;
      channelRow.supplierPayments += value;
      trend.supplierPayments += value;
    }
    channelRow.netCash += (side === 'customer' ? (refund ? -value : value) : side === 'supplier' ? -value : 0);
    channels.set(channel, channelRow);
  }

  for (const order of paidOrders) {
    const side = getOrderPartySide(order);
    if (side !== 'customer' && side !== 'supplier') continue;
    const status = getInvoicePaymentStatus(order, paymentsAsOf, allPosted.filter((candidate) => candidate.recordDate <= toDate));
    if (status.status === 'Paid') metrics.paidInvoiceCount += 1;
    else if (status.status === 'Partially Paid') metrics.partialInvoiceCount += 1;
    else if (status.status === 'Unpaid') metrics.unpaidInvoiceCount += 1;
    if (status.outstanding <= 0.005) continue;
    const dueDate = order.dueDate || order.recordDate;
    const daysOverdue = dueDate < toDate ? Math.max(0, Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000)) : 0;
    const partyName = partyLabel(order, customers);
    invoiceRows.push({ order, partySide: side, partyName, amount: Number(order.totalAmount) || 0, paid: status.paid, outstanding: status.outstanding, settlement: status.status, daysOverdue });
    if (side === 'customer') { metrics.receivables += status.outstanding; if (daysOverdue > 0) metrics.overdueReceivables += status.outstanding; }
    else { metrics.payables += status.outstanding; if (daysOverdue > 0) metrics.overduePayables += status.outstanding; }
  }

  return {
    periodOrders,
    invoiceRows: invoiceRows.sort((a, b) => b.daysOverdue - a.daysOverdue || b.outstanding - a.outstanding),
    trend: [...trends.values()].sort((a, b) => a.date.localeCompare(b.date)).map((row) => ({ ...row, sales: roundMoney(row.sales), purchases: roundMoney(row.purchases), receipts: roundMoney(row.receipts), supplierPayments: roundMoney(row.supplierPayments) })),
    products: [...productMap.values()].map((row) => ({ ...row, netValue: roundMoney(row.netValue), quantity: roundMoney(row.quantity), discount: roundMoney(row.discount) })).sort((a, b) => Math.abs(b.netValue) - Math.abs(a.netValue)),
    parties: [...partyMap.values()].map((row) => ({ ...row, netValue: roundMoney(row.netValue), averageOrderValue: roundMoney(row.averageOrderValue) })).sort((a, b) => Math.abs(b.netValue) - Math.abs(a.netValue)),
    channels: [...channels.values()].map((row) => ({ ...row, netCash: roundMoney(row.netCash) })).sort((a, b) => Math.abs(b.netCash) - Math.abs(a.netCash)),
    metrics: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, roundMoney(value)])) as SalesPurchaseReport['metrics'],
  };
}

export function getSalesPurchaseItemDiscount(item: OrderItem): number {
  return Math.max(0, Number(item.discount) || 0);
}
