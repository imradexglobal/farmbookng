import { describe, expect, it } from 'vitest';
import type { Order, Payment } from '../../types/farm';
import { validatePaymentAllocations } from '../paymentAllocation';

const order: Order = {
  id: '1', purchaseId: 1, recordDate: '2026-12-01', orderType: 'Sale', customerId: 7,
  status: 'Posted', deliveredBy: '', invoiceId: 'INV-1', notes: '', totalAmount: 1000,
  items: [],
};
const payments: Payment[] = [];

describe('validatePaymentAllocations', () => {
  it('requires allocations to equal the payment total', () => {
    expect(validatePaymentAllocations(900, [{ invoiceId: 'INV-1', amount: 800 }], [order], payments)[0]).toContain('must equal');
  });
  it('accepts a valid allocation and rejects overpayment', () => {
    expect(validatePaymentAllocations(400, [{ invoiceId: 'INV-1', amount: 400 }], [order], payments)).toEqual([]);
    expect(validatePaymentAllocations(1100, [{ invoiceId: 'INV-1', amount: 1100 }], [order], payments)[0]).toContain('only');
  });
  it('rejects cancelled invoices and duplicate invoice rows', () => {
    const cancelled = { ...order, status: 'Cancelled' as const };
    const draft = { ...order, status: 'Draft' as const };
    expect(validatePaymentAllocations(100, [{ invoiceId: 'INV-1', amount: 100 }], [cancelled], payments)[0]).toContain('cancelled');
    expect(validatePaymentAllocations(100, [{ invoiceId: 'INV-1', amount: 100 }], [draft], payments)[0]).toContain('still a draft');
    expect(validatePaymentAllocations(200, [{ invoiceId: 'INV-1', amount: 100 }, { invoiceId: 'INV-1', amount: 100 }], [order], payments)[0]).toContain('more than once');
  });

  it('rejects allocating a payment to another customer or vendor account', () => {
    const issues = validatePaymentAllocations(100, [{ invoiceId: 'INV-1', amount: 100 }], [order], payments, { customerId: 8, partyType: 'customer' });
    expect(issues.join(' ')).toContain('belongs to a different customer or vendor account');
  });

  it('rejects paying a supplier invoice from a customer payment', () => {
    const purchase = { ...order, orderType: 'Purchase' as const, partyType: 'supplier' as const, invoiceId: 'PUR-1' };
    const issues = validatePaymentAllocations(100, [{ invoiceId: 'PUR-1', amount: 100 }], [purchase], payments, { customerId: 7, partyType: 'customer' });
    expect(issues.join(' ')).toContain('cannot be settled as a customer payment');
  });

  it('requires separate payments for sales and purchase invoices on a both-side account', () => {
    const purchase = { ...order, orderType: 'Purchase' as const, partyType: 'supplier' as const, invoiceId: 'PUR-1' };
    const issues = validatePaymentAllocations(
      1000,
      [{ invoiceId: 'INV-1', amount: 500 }, { invoiceId: 'PUR-1', amount: 500 }],
      [order, purchase],
      payments,
      { customerId: 7, partyType: 'both' }
    );
    expect(issues.join(' ')).toContain('cannot allocate funds across both customer sales invoices and supplier purchase invoices');
  });
});
