import { describe, expect, it } from 'vitest';
import type { CustomerVendor, FarmExpense, Order, Payment } from '../../types/farm';
import { buildFinancePeriodReport } from '../financeReporting';

const accounts: CustomerVendor[] = [
  { id: 'c1', customerId: 1, companyName: 'Customer One', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'customer' },
  { id: 's1', customerId: 2, companyName: 'Feed Supplier', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'supplier' },
  { id: 'b1', customerId: 3, companyName: 'Joint Account', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'both' },
];

function order(patch: Partial<Order> & Pick<Order, 'id' | 'purchaseId' | 'orderType' | 'customerId' | 'recordDate' | 'invoiceId' | 'totalAmount'>): Order {
  return { deliveredBy: '', dueDate: patch.recordDate, notes: '', status: 'Posted', items: [], ...patch };
}
function payment(patch: Partial<Payment> & Pick<Payment, 'id' | 'paymentId' | 'customerId' | 'paymentDate' | 'amountPaid'>): Payment {
  return { paymentChannel: 'Bank', purchaseId: null, ...patch };
}
function expense(patch: Partial<FarmExpense> & Pick<FarmExpense, 'id' | 'expenseId' | 'expenseDate' | 'amount'>): FarmExpense {
  return { category: 'Feed', description: 'Farm expense', paymentChannel: 'Bank', recordedBy: 'Accountant', createdAt: patch.expenseDate, ...patch };
}

describe('buildFinancePeriodReport', () => {
  it('separates net sales, supplier purchases, receipts, expenses, and the cash movement proxy', () => {
    const orders = [
      order({ id: 'sale', purchaseId: 1, orderType: 'Sale', customerId: 1, recordDate: '2026-12-04', invoiceId: 'INV-1', totalAmount: 1000 }),
      order({ id: 'return', purchaseId: 2, orderType: 'Return', customerId: 1, recordDate: '2026-12-05', invoiceId: 'CR-2', totalAmount: 100 }),
      order({ id: 'purchase', purchaseId: 3, orderType: 'Purchase', customerId: 2, partyType: 'supplier', recordDate: '2026-12-06', invoiceId: 'PUR-3', totalAmount: 600 }),
      order({ id: 'draft', purchaseId: 4, orderType: 'Sale', customerId: 1, recordDate: '2026-12-07', invoiceId: 'INV-4', totalAmount: 900, status: 'Draft' }),
      order({ id: 'cancelled', purchaseId: 5, orderType: 'Purchase', customerId: 2, partyType: 'supplier', recordDate: '2026-12-08', invoiceId: 'PUR-5', totalAmount: 500, status: 'Cancelled' }),
    ];
    const payments = [
      payment({ id: 'receipt', paymentId: 1, customerId: 1, paymentDate: '2026-12-07', amountPaid: 300, partyType: 'customer', allocations: [{ invoiceId: 'INV-1', amount: 300 }] }),
      payment({ id: 'supplier-pay', paymentId: 2, customerId: 2, paymentDate: '2026-12-08', amountPaid: 200, partyType: 'supplier' }),
      payment({ id: 'unknown', paymentId: 3, customerId: 3, paymentDate: '2026-12-08', amountPaid: 50 }),
      payment({ id: 'old', paymentId: 4, customerId: 1, paymentDate: '2026-11-30', amountPaid: 500, partyType: 'customer' }),
    ];
    const expenses = [expense({ id: 'fuel', expenseId: 1, expenseDate: '2026-12-08', amount: 75 }), expense({ id: 'old-expense', expenseId: 2, expenseDate: '2026-11-30', amount: 50 })];
    const report = buildFinancePeriodReport({ fromDate: '2026-12-01', toDate: '2026-12-08', orders, payments, expenses, customers: accounts });

    expect(report.salesBilled).toBe(1000);
    expect(report.salesReturns).toBe(100);
    expect(report.netSales).toBe(900);
    expect(report.purchasesBilled).toBe(600);
    expect(report.customerReceipts).toBe(300);
    expect(report.supplierPayments).toBe(200);
    expect(report.unclassifiedPayments).toBe(50);
    expect(report.operatingExpenses).toBe(75);
    expect(report.netCategorizedCashMovement).toBe(25);
    expect(report.periodOrderCount).toBe(3);
    expect(report.periodPaymentCount).toBe(3);
    expect(report.periodExpenseCount).toBe(1);
  });

  it('ages open invoices as at the selected end date using only payments and returns dated by then', () => {
    const orders = [
      order({ id: 'sale', purchaseId: 1, orderType: 'Sale', customerId: 1, recordDate: '2026-10-01', dueDate: '2026-10-15', invoiceId: 'INV-1', totalAmount: 1000 }),
      order({ id: 'late-return', purchaseId: 2, orderType: 'Return', customerId: 1, recordDate: '2026-12-20', invoiceId: 'CR-2', totalAmount: 200, returnOfInvoiceId: 'INV-1' }),
      order({ id: 'purchase', purchaseId: 3, orderType: 'Purchase', customerId: 2, partyType: 'supplier', recordDate: '2026-11-01', dueDate: '2026-11-15', invoiceId: 'PUR-3', totalAmount: 500 }),
    ];
    const payments = [
      payment({ id: 'sale-pay', paymentId: 1, customerId: 1, paymentDate: '2026-12-10', amountPaid: 250, partyType: 'customer', allocations: [{ invoiceId: 'INV-1', amount: 250 }] }),
      payment({ id: 'supplier-pay', paymentId: 2, customerId: 2, paymentDate: '2026-12-11', amountPaid: 200, partyType: 'supplier', allocations: [{ invoiceId: 'PUR-3', amount: 200 }] }),
    ];
    const report = buildFinancePeriodReport({ fromDate: '2026-12-01', toDate: '2026-12-15', orders, payments, expenses: [], customers: accounts });

    expect(report.receivableAging.over60).toBe(750);
    expect(report.payableAging.days1to30).toBe(300);
    expect(report.receivablesAsOf).toBe(750);
    expect(report.payablesAsOf).toBe(300);
    expect(report.agedInvoices).toHaveLength(2);
  });

  it('rejects an invalid or reversed period instead of silently reporting zero', () => {
    expect(() => buildFinancePeriodReport({ fromDate: '2026-12-09', toDate: '2026-12-01', orders: [], payments: [], expenses: [], customers: [] })).toThrow('start date');
  });
});
