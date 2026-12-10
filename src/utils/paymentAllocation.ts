import type { CustomerVendor, Order, Payment } from '../types/farm';
import { getInvoicePaymentStatus } from './invoiceStatus';

export type PaymentAllocationInput = { invoiceId: string; amount: number };

export type PaymentAllocationContext = {
  customerId?: number | null;
  partyType?: CustomerVendor['partyType'] | Payment['partyType'];
};

export function validatePaymentAllocations(
  amountPaid: number,
  allocations: PaymentAllocationInput[],
  orders: Order[],
  payments: Payment[],
  context?: PaymentAllocationContext
): string[] {
  const issues: string[] = [];
  if (!Number.isFinite(amountPaid) || amountPaid <= 0) return ['Payment amount must be greater than zero.'];
  const usable = allocations.filter((allocation) => allocation.amount > 0);
  const allocatedTotal = usable.reduce((sum, allocation) => sum + allocation.amount, 0);
  if (usable.length > 0 && Math.abs(allocatedTotal - amountPaid) > 0.005) {
    issues.push(`Allocated amount ${allocatedTotal.toFixed(2)} must equal payment amount ${amountPaid.toFixed(2)}.`);
  }
  const seen = new Set<string>();
  const allocatedSides = new Set<'customer' | 'supplier'>();
  usable.forEach((allocation) => {
    if (seen.has(allocation.invoiceId)) issues.push(`Invoice ${allocation.invoiceId} is allocated more than once.`);
    seen.add(allocation.invoiceId);
    const order = orders.find((candidate) => candidate.invoiceId === allocation.invoiceId || String(candidate.purchaseId) === allocation.invoiceId);
    if (!order) {
      issues.push(`Invoice ${allocation.invoiceId} was not found.`);
      return;
    }
    if (order.status === 'Cancelled' || order.status === 'Draft') {
      issues.push(order.status === 'Draft'
        ? `Invoice ${allocation.invoiceId} is still a draft and cannot receive payment.`
        : `Invoice ${allocation.invoiceId} is cancelled.`);
      return;
    }
    if (context?.customerId !== undefined && order.customerId !== context.customerId) {
      issues.push(`Invoice ${allocation.invoiceId} belongs to a different customer or vendor account.`);
      return;
    }
    const invoiceSide = order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer');
    allocatedSides.add(invoiceSide);
    if (context?.partyType && context.partyType !== 'both' && context.partyType !== invoiceSide) {
      issues.push(`Invoice ${allocation.invoiceId} is a ${invoiceSide} invoice and cannot be settled as a ${context.partyType} payment.`);
      return;
    }
    const outstanding = getInvoicePaymentStatus(order, payments, orders).outstanding;
    if (allocation.amount > outstanding + 0.005) {
      issues.push(`Invoice ${allocation.invoiceId} has only ${outstanding.toFixed(2)} outstanding.`);
    }
  });
  if (allocatedSides.size > 1) {
    issues.push('A payment cannot allocate funds across both customer sales invoices and supplier purchase invoices. Record separate payments for each account side.');
  }
  return issues;
}
