import { describe, expect, it } from 'vitest';
import { buildFarmSummariesFromData } from './summaryBuilder';

describe('buildFarmSummariesFromData', () => {
  it('rebuilds batch balances, egg store, feed lots, customer balances, and finance totals consistently', () => {
    const summary = buildFarmSummariesFromData({
      batches: [
        {
          id: 'B1',
          registrationId: 1,
          batchId: '20260927-001-Pen 1',
          receivedDate: '2026-09-27',
          ageAtArrival: 120,
          arrivalWeight: 1200,
          quantityReceived: 1000,
          breed: 'ISA Brown',
          birdType: 'Layer',
          active: true,
          farmId: null,
          buildingName: 'Pen 1',
          hatchery: 'CHI',
        },
      ],
      dailyRecords: [
        {
          id: 'D1',
          dailyRecordId: 1,
          batchId: '20260927-001-Pen 1',
          recordDate: '2026-10-01',
          reconciliation: 0,
          mortality: 5,
          culled: 0,
          sold: 0,
          lab: 0,
          waterIntakeLiters: 100,
          temperatureC: 27,
          humidity: 60,
          bodyWeightG: 1400,
          dayLengthMin: 960,
          notes: '',
          eggProduction: {
            cratesProduced: 10,
            piecesProduced: 15,
            crackedProduced: 0,
            damagedProduced: 0,
            eggWeight: 58,
          },
          feedUsage: [{ productUniqueId: 'Layer Mash_1', bagUsed: 3, kilogramsUsed: 75 }],
          medicationUsage: [],
        },
      ],
      orders: [
        {
          id: '1',
          purchaseId: 1,
          recordDate: '2026-09-27',
          orderType: 'Purchase',
          customerId: null,
          partyType: 'supplier',
          status: 'Posted',
          deliveredBy: '',
          invoiceId: 'PUR-2026-000001',
          notes: '',
          totalAmount: 100000,
          items: [
            {
              productName: 'Layer Mash',
              productUniqueId: 'Layer Mash_1',
              category: 'Feed',
              quantity: 10,
              unitPrice: 10000,
              discount: 0,
              totalPrice: 100000,
            },
          ],
        },
        {
          id: '2',
          purchaseId: 2,
          recordDate: '2026-10-01',
          orderType: 'Sale',
          customerId: 1,
          partyType: 'customer',
          status: 'Posted',
          deliveredBy: '',
          invoiceId: 'INV-2026-000002',
          notes: '',
          totalAmount: 26000,
          items: [
            {
              productName: 'Pen 1 (Big egg)',
              productUniqueId: 'Pen 1 (Big egg)_2',
              category: 'Egg',
              quantity: 5,
              unitPrice: 5200,
              discount: 0,
              totalPrice: 26000,
            },
          ],
        },
      ],
      payments: [
        {
          id: '1',
          paymentId: 1,
          customerId: 1,
          paymentDate: '2026-10-01',
          amountPaid: 20000,
          paymentChannel: 'Bank',
          paymentType: 'receipt',
          purchaseId: 2,
          partyType: 'customer',
        },
        {
          id: '2',
          paymentId: 2,
          customerId: 1,
          paymentDate: '2026-10-02',
          amountPaid: 2000,
          paymentChannel: 'Cash',
          paymentType: 'refund',
          purchaseId: 2,
          partyType: 'customer',
        },
      ],
      customers: [
        {
          id: '1',
          customerId: 1,
          companyName: 'Walkin',
          contactPerson: '',
          businessPhone: '',
          homePhone: '',
          address: '',
          city: '',
          notes: '',
          openingBalance: 1000,
          partyType: 'customer',
        },
      ],
      expenses: [
        {
          id: '1',
          expenseId: 1,
          expenseDate: '2026-10-01',
          category: 'Utilities',
          description: 'Power',
          amount: 4000,
          paymentChannel: 'Cash',
          batchId: '20260927-001-Pen 1',
          recordedBy: 'Admin',
          createdAt: '2026-10-01T10:00:00Z',
        },
      ],
      feedStockAdjustments: [
        {
          id: 'adj-1',
          productUniqueId: 'Layer Mash_1',
          productName: 'Layer Mash',
          adjustmentDate: '2026-10-01',
          direction: 'out',
          quantity: 1,
          unitCost: 10000,
          referenceId: 'ADJ-1',
          notes: 'Spillage',
          recordedBy: 'Admin',
          createdAt: '2026-10-01T12:00:00Z',
        },
      ],
    });

    expect(summary.counts).toEqual({
      batches: 1,
      dailyRecords: 1,
      orders: 2,
      payments: 2,
      customers: 1,
      expenses: 1,
    });
    expect(summary.batchBalances['20260927-001-Pen 1'].closingBalance).toBe(995);
    expect(summary.eggStoreByPen['Pen 1']).toEqual({
      producedEggs: 315,
      soldEggs: 150,
      balanceEggs: 165,
    });
    expect(summary.feedLots['Layer Mash_1']).toMatchObject({
      purchased: 10,
      used: 3,
      adjustments: -1,
      balance: 6,
      unitCost: 10000,
      stockValue: 60000,
    });
    expect(summary.customerBalances['1']).toEqual({
      totalPurchased: 26000,
      totalPaid: 18000,
      netBalance: -7000,
    });
    expect(summary.batchFinancials?.['20260927-001-Pen 1']).toEqual({
      feedCost: 30000,
      medCost: 0,
      operatingExpenses: 4000,
    });
    expect(summary.financeTotals).toEqual({
      totalSales: 26000,
      totalPurchases: 100000,
      totalExpenses: 4000,
      totalPaymentsReceived: 18000,
      totalPaymentsMade: 0,
      bankInflow: 20000,
      cashInflow: -2000,
      bankOutflow: 0,
      cashOutflow: 0,
    });
  });
});
