import { describe, expect, it } from 'vitest';
import type { CustomerVendor, Order, Payment } from '../types/farm';
import { buildSalesPurchaseReport } from './salesPurchaseReporting';

const customers: CustomerVendor[] = [
  { id: 'c1', customerId: 1, companyName: 'Market A', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'customer' },
  { id: 'v1', customerId: 2, companyName: 'Feed Supplier', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'supplier' },
];
const order = (values: Partial<Order> & Pick<Order, 'id' | 'purchaseId' | 'orderType' | 'recordDate' | 'customerId' | 'totalAmount'>): Order => ({
  id: values.id, purchaseId: values.purchaseId, orderType: values.orderType, recordDate: values.recordDate, customerId: values.customerId, totalAmount: values.totalAmount,
  partyType: values.partyType, status: values.status ?? 'Posted', dueDate: values.dueDate, invoiceId: values.invoiceId ?? values.id, deliveredBy: '', notes: '', items: values.items ?? [], returnOfInvoiceId: values.returnOfInvoiceId,
});

describe('buildSalesPurchaseReport', () => {
  it('nets sales and supplier returns, and summarizes product quantities and values', () => {
    const orders = [
      order({ id: 's1', purchaseId: 1, orderType: 'Sale', recordDate: '2026-06-01', customerId: 1, totalAmount: 100, items: [{ productName: 'Egg tray', productUniqueId: 'egg', category: 'Egg', quantity: 10, unitPrice: 10, discount: 2, totalPrice: 98 }] }),
      order({ id: 'sr1', purchaseId: 2, orderType: 'Return', recordDate: '2026-06-02', customerId: 1, partyType: 'customer', totalAmount: 20, items: [{ productName: 'Egg tray', productUniqueId: 'egg', category: 'Egg', quantity: 2, unitPrice: 10, discount: 0, totalPrice: 20 }] }),
      order({ id: 'p1', purchaseId: 3, orderType: 'Purchase', recordDate: '2026-06-02', customerId: 2, totalAmount: 60, items: [{ productName: 'Feed', productUniqueId: 'feed', category: 'Feed', quantity: 3, unitPrice: 20, discount: 0, totalPrice: 60 }] }),
      order({ id: 'pr1', purchaseId: 4, orderType: 'Return', recordDate: '2026-06-03', customerId: 2, partyType: 'supplier', totalAmount: 10, items: [{ productName: 'Feed', productUniqueId: 'feed', category: 'Feed', quantity: 1, unitPrice: 10, discount: 0, totalPrice: 10 }] }),
    ];
    const report = buildSalesPurchaseReport({ fromDate: '2026-06-01', toDate: '2026-06-30', orders, payments: [], customers });
    expect(report.metrics.netSales).toBe(80);
    expect(report.metrics.netPurchases).toBe(50);
    expect(report.metrics.saleQuantity).toBe(8);
    expect(report.metrics.purchaseQuantity).toBe(2);
    expect(report.products.find((row) => row.productName === 'Egg tray')?.netValue).toBe(78);
    expect(report.metrics.discounts).toBe(2);
    expect(report.trend).toHaveLength(3);
  });

  it('excludes drafts and cancelled orders, counts receipts and payments, and computes overdue open invoices as of period end', () => {
    const orders = [
      order({ id: 's1', purchaseId: 1, orderType: 'Sale', recordDate: '2026-06-01', customerId: 1, totalAmount: 100, dueDate: '2026-06-05' }),
      order({ id: 'p1', purchaseId: 2, orderType: 'Purchase', recordDate: '2026-06-01', customerId: 2, totalAmount: 80, dueDate: '2026-06-05' }),
      order({ id: 'draft', purchaseId: 3, orderType: 'Sale', recordDate: '2026-06-02', customerId: 1, totalAmount: 999, status: 'Draft' }),
      order({ id: 'void', purchaseId: 4, orderType: 'Purchase', recordDate: '2026-06-02', customerId: 2, totalAmount: 999, status: 'Cancelled' }),
    ];
    const payments: Payment[] = [
      { id: 'pay1', paymentId: 1, customerId: 1, paymentDate: '2026-06-03', amountPaid: 40, paymentChannel: 'Cash', paymentType: 'receipt', purchaseId: 1, allocations: [{ invoiceId: 's1', amount: 40 }] },
      { id: 'pay2', paymentId: 2, customerId: 2, paymentDate: '2026-06-03', amountPaid: 30, paymentChannel: 'Bank', paymentType: 'receipt', purchaseId: 2, partyType: 'supplier', allocations: [{ invoiceId: 'p1', amount: 30 }] },
    ];
    const report = buildSalesPurchaseReport({ fromDate: '2026-06-01', toDate: '2026-06-30', orders, payments, customers });
    expect(report.periodOrders).toHaveLength(2);
    expect(report.metrics.receipts).toBe(40);
    expect(report.metrics.supplierPayments).toBe(30);
    expect(report.metrics.receivables).toBe(60);
    expect(report.metrics.payables).toBe(50);
    expect(report.metrics.overdueReceivables).toBe(60);
    expect(report.metrics.overduePayables).toBe(50);
    expect(report.metrics.partialInvoiceCount).toBe(2);
  });

  it('rejects invalid date ranges', () => {
    expect(() => buildSalesPurchaseReport({ fromDate: '2026-07-01', toDate: '2026-06-01', orders: [], payments: [], customers: [] })).toThrow(RangeError);
  });
});
