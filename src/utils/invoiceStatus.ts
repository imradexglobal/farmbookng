import type { Order, Payment } from '../types/farm';

export type InvoiceSettlementStatus = 'Unpaid' | 'Partially Paid' | 'Paid' | 'Cancelled' | 'Draft';

export interface InvoicePaymentStatus {
  paid: number;
  credits: number;
  overpaid: number;
  outstanding: number;
  status: InvoiceSettlementStatus;
}

export function getInvoicePaymentStatus(order: Order, payments: Payment[], orders: Order[] = []): InvoicePaymentStatus {
  if (order.status === 'Cancelled') return { paid: 0, credits: 0, overpaid: 0, outstanding: 0, status: 'Cancelled' };
  if (order.status === 'Draft') return { paid: 0, credits: 0, overpaid: 0, outstanding: Math.max(0, order.totalAmount), status: 'Draft' };
  if (order.orderType === 'Return') return { paid: 0, credits: order.totalAmount, overpaid: 0, outstanding: 0, status: 'Paid' };

  const paid = payments.reduce((sum, payment) => {
    if (payment.customerId !== order.customerId) return sum;
    const legacyMatch = payment.purchaseId === order.purchaseId;
    if (payment.allocations?.length) {
      const allocation = payment.allocations.find((item) => item.invoiceId === order.invoiceId || item.invoiceId === String(order.purchaseId));
      return sum + (payment.paymentType === 'refund' ? -1 : 1) * (allocation?.amount ?? 0);
    }
    return legacyMatch ? sum + (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid : sum;
  }, 0);
  const credits = orders.filter((candidate) => candidate.customerId === order.customerId && candidate.orderType === 'Return' && candidate.status !== 'Cancelled' && candidate.status !== 'Draft' && (candidate.returnOfInvoiceId === order.invoiceId || candidate.returnOfInvoiceId === String(order.purchaseId))).reduce((sum, candidate) => sum + candidate.totalAmount, 0);
  const overpaid = Math.max(0, paid + credits - order.totalAmount);
  const outstanding = Math.max(0, order.totalAmount - paid - credits);
  const status: InvoiceSettlementStatus = paid + credits <= 0 ? 'Unpaid' : outstanding <= 0.005 ? 'Paid' : 'Partially Paid';
  return { paid, credits, overpaid, outstanding, status };
}
