import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { exportCollectionsToSqlite } from './export_firestore_to_db_helpers.mjs';

describe('exportCollectionsToSqlite', () => {
  it('exports core workbook tables and all non-audit collections into SQLite .db while ignoring auditLogs', () => {
    const db = new DatabaseSync(':memory:');
    try {
      const counts = exportCollectionsToSqlite(
        db,
        {
          auditLogs: [{ id: 'a1', data: { action: 'create', summary: 'ignored' } }],
          batches: [
            {
              id: 'B-1',
              data: {
                registrationId: 1,
                batchId: 'B-1',
                receivedDate: '2026-01-01',
                ageAtArrival: 1,
                arrivalWeight: 42,
                quantityReceived: 1000,
                breed: 'ISA Brown',
                birdType: 'Layer',
                active: true,
                farmId: 1,
                buildingName: 'Pen 1',
                hatchery: 'Chi',
              },
            },
          ],
          dailyRecords: [
            {
              id: 'DR-1',
              data: {
                dailyRecordId: 1,
                batchId: 'B-1',
                recordDate: '2026-01-02',
                reconciliation: 0,
                actualFlockCount: 998,
                mortality: 2,
                culled: 0,
                sold: 0,
                lab: 0,
                waterIntakeLiters: 180,
                temperatureC: 28,
                humidity: 60,
                bodyWeightG: 48,
                dayLengthMin: 720,
                notes: '',
                eggProduction: { cratesProduced: 10, piecesProduced: 5, crackedProduced: 1, eggWeight: 60 },
                eggCollections: [{ collectionId: 'c1', label: 'Morning', collectionTime: '10:00', cratesProduced: 10, piecesProduced: 5, crackedProduced: 1, damagedProduced: 0 }],
                feedUsage: [{ productUniqueId: 'P-1', bagUsed: 2, kilogramsUsed: 50 }],
                medicationUsage: [{ productUniqueId: 'M-1', category: 'Vitamins', qtyUsed: 1, unit: 'sachets' }],
              },
            },
          ],
          products: [
            { id: 'P-1', data: { productId: 1, productName: 'Layer Mash', category: 'Feed', standardCost: 12000, listPrice: 0, reorderLevel: 10, targetLevel: 50, description: '' } },
          ],
          customersVendors: [
            { id: 'C-1', data: { customerId: 1, companyName: 'Walk-in', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0, partyType: 'customer' } },
          ],
          orders: [
            {
              id: 'O-1',
              data: {
                purchaseId: 1,
                recordDate: '2026-01-03',
                orderType: 'Sale',
                customerId: 1,
                partyType: 'customer',
                deliveredBy: 'Driver',
                invoiceId: 'INV-1',
                notes: '',
                totalAmount: 50000,
                items: [{ productName: 'Eggs', productUniqueId: 'EGG-1', category: 'Eggs', quantity: 10, unitPrice: 5000, discount: 0, totalPrice: 50000 }],
                stockMovementIds: ['SM-1'],
              },
            },
          ],
          payments: [
            {
              id: 'PAY-1',
              data: {
                paymentId: 1,
                customerId: 1,
                paymentDate: '2026-01-03',
                amountPaid: 50000,
                paymentChannel: 'Cash',
                purchaseId: 1,
                allocations: [{ invoiceId: 'INV-1', amount: 50000 }],
              },
            },
          ],
          expenses: [
            { id: 'E-1', data: { expenseId: 1, expenseDate: '2026-01-03', category: 'Fuel', description: 'Diesel', amount: 15000, paymentChannel: 'Cash', batchId: '', recordedBy: 'admin', createdAt: '2026-01-03T10:00:00Z' } },
          ],
          feedStockAdjustments: [
            { id: 'FSA-1', data: { productUniqueId: 'P-1', productName: 'Layer Mash', adjustmentDate: '2026-01-03', direction: 'in', quantity: 5, unitCost: 12000, referenceId: 'ADJ-1', notes: '', recordedBy: 'admin', createdAt: '2026-01-03T10:00:00Z' } },
          ],
          stockMovements: [
            { id: 'SM-1', data: { productId: 1, productName: 'Layer Mash', quantity: 10, unit: 'bags', movementType: 'purchase', referenceId: 'REF-1', unitCost: 12000, movementDate: '2026-01-01', notes: '', recordedBy: 'admin', createdAt: '2026-01-01T00:00:00Z' } },
          ],
          staff: [{ id: 'S-1', data: { staffId: 1, surname: 'Doe', firstName: 'Jane', otherName: '', gender: 'F', maritalStatus: 'Single', phone: '', mobile: '', address: '', photoBase64: 'data:image/png;base64,iVBORw0KGgo=' } }],
          targetProduction: [{ id: '1', data: { week: 20, hdp: 0.9, cdp: 0.85, feedIntakeMin: 110, feedIntakeMax: 120, bodyWeightMin: 1500, bodyWeightMax: 1650, eggWeight: 60, fccrEgg: 2.1, fcrWeight: 2.0, mortalityTarget: 0.05 } }],
          lookups: [{ id: 'breeds', data: { items: [{ id: 1, name: 'ISA Brown' }] } }],
          farmConfig: [{ id: 'info', data: { farmName: 'Babagiwa Farm', logoBase64: 'data:image/jpeg;base64,/9j/4AAQ' } }],
          summaries: [{ id: 'farmTotals', data: { counts: { batches: 1 } } }],
          users: [{ id: 'u1', data: { email: 'owner@babagiwa.com', role: 'admin' } }],
          usernames: [{ id: 'jane', data: { username: 'jane', uid: 'u2', email: 'jane@babagiwa.com', active: true } }],
          customNotes: [{ id: 'n1', data: { title: 'Hello' } }],
        },
        { project_id: 'farmbookng', tenant_id: 'root' }
      );

      expect(db.prepare('PRAGMA integrity_check').get().integrity_check).toBe('ok');
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(counts.Batches).toBe(1);
      expect(counts.DailyRecords).toBe(1);
      expect(counts.DailyEggProduction).toBe(1);
      expect(counts.EggCollections).toBe(1);
      expect(counts.FeedUsage).toBe(1);
      expect(counts.MedicationUsage).toBe(1);
      expect(counts.Products).toBe(1);
      expect(counts.CustomersVendors).toBe(1);
      expect(counts.Orders).toBe(1);
      expect(counts.OrderItems).toBe(1);
      expect(counts.OrderStockMovements).toBe(1);
      expect(counts.Payments).toBe(1);
      expect(counts.PaymentAllocations).toBe(1);
      expect(counts.Expenses).toBe(1);
      expect(counts.FeedStockAdjustments).toBe(1);
      expect(counts.StockMovements).toBe(1);
      expect(counts.Staff).toBe(1);
      expect(counts.Images).toBe(2);
      expect(db.prepare('SELECT photoBase64 FROM Staff WHERE id = ?').get('S-1').photoBase64).toBe('data:image/png;base64,iVBORw0KGgo=');
      const imageRows = db.prepare('SELECT collectionName, docId, fieldPath, mimeType, length(imageBlob) AS blobSize FROM Images ORDER BY id').all();
      expect(imageRows).toEqual([
        { collectionName: 'farmConfig', docId: 'info', fieldPath: 'logoBase64', mimeType: 'image/jpeg', blobSize: 6 },
        { collectionName: 'staff', docId: 'S-1', fieldPath: 'photoBase64', mimeType: 'image/png', blobSize: 8 },
      ]);
      expect(counts.TargetProduction).toBe(1);
      expect(counts.Lookups).toBe(1);
      expect(counts.FarmConfig).toBe(1);
      expect(counts.Summaries).toBe(1);
      expect(counts.Users).toBe(1);
      expect(counts.Usernames).toBe(1);
      expect(counts['ExtraCollections:customNotes']).toBe(1);
      expect(db.prepare("SELECT COUNT(*) AS c FROM ExtraCollections WHERE collectionName = 'auditLogs'").get().c).toBe(0);
    } finally {
      db.close();
    }
  });
});
