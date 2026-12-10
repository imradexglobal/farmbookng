import { describe, expect, it } from 'vitest';
import { getInvoicePaymentStatus } from '../invoiceStatus';
import type { Order, Payment } from '../../types/farm';

const order: Order = {
  id: '10',
  purchaseId: 10,
  recordDate: '2026-12-03',
  orderType: 'Sale',
  customerId: 1,
  invoiceId: 'INV-2026-000010',
  deliveredBy: '',
  notes: '',
  totalAmount: 100000,
  items: [],
};

const payment = (amountPaid: number): Payment => ({
  id: String(amountPaid),
  paymentId: amountPaid,
  customerId: 1,
  paymentDate: '2026-12-03',
  amountPaid,
  paymentChannel: 'Bank',
  purchaseId: 10,
});

describe('invoice payment status', () => {
  it('calculates unpaid, partial, and paid states', () => {
    expect(getInvoicePaymentStatus(order, []).status).toBe('Unpaid');
    expect(getInvoicePaymentStatus(order, [payment(40000)])).toMatchObject({ status: 'Partially Paid', outstanding: 60000 });
    expect(getInvoicePaymentStatus(order, [payment(100000)]).status).toBe('Paid');
  });

  it('respects cancelled order state', () => {
    expect(getInvoicePaymentStatus({ ...order, status: 'Cancelled' }, [payment(100000)]).status).toBe('Cancelled');
  });
});
