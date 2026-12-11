export const IGNORED_COLLECTIONS = new Set(['auditLogs']);

export const WORKBOOK_CORE_SCHEMA = `
PRAGMA foreign_keys = OFF;
CREATE TABLE IF NOT EXISTS Metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR REPLACE INTO Metadata (key, value) VALUES ('schema_version', '2'), ('application', 'Farm Book Ng');
CREATE TABLE IF NOT EXISTS Batches (id TEXT PRIMARY KEY, registrationId INTEGER NOT NULL, batchId TEXT NOT NULL UNIQUE, receivedDate TEXT NOT NULL, ageAtArrival REAL NOT NULL, arrivalWeight REAL NOT NULL, quantityReceived REAL NOT NULL, breed TEXT NOT NULL, birdType TEXT NOT NULL, active INTEGER NOT NULL, farmId INTEGER, unitId TEXT, buildingName TEXT NOT NULL, hatchery TEXT NOT NULL, closedDate TEXT, closedBy TEXT, closureReason TEXT);
CREATE TABLE IF NOT EXISTS DailyRecords (id TEXT PRIMARY KEY, dailyRecordId INTEGER NOT NULL, batchId TEXT NOT NULL, unitId TEXT, unitName TEXT, recordDate TEXT NOT NULL, reconciliation REAL NOT NULL, actualFlockCount REAL NOT NULL DEFAULT 0, mortality REAL NOT NULL, culled REAL NOT NULL, sold REAL NOT NULL, lab REAL NOT NULL, waterIntakeLiters REAL NOT NULL, temperatureC REAL NOT NULL, humidity REAL NOT NULL, bodyWeightG REAL, dayLengthMin REAL NOT NULL, notes TEXT NOT NULL, bodyWeightUnit TEXT, approvalStatus TEXT, approvedBy TEXT, approvedAt TEXT, recordedBy TEXT, recordedByUid TEXT, FOREIGN KEY(batchId) REFERENCES Batches(batchId));
CREATE TABLE IF NOT EXISTS DailyEggProduction (dailyRecordId TEXT PRIMARY KEY, eggId INTEGER, cratesProduced REAL NOT NULL, piecesProduced REAL NOT NULL, crackedProduced REAL NOT NULL, damagedProduced REAL, eggWeight REAL, FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS EggCollections (collectionId TEXT PRIMARY KEY, dailyRecordId TEXT NOT NULL, label TEXT NOT NULL, collectionTime TEXT NOT NULL, cratesProduced REAL NOT NULL, piecesProduced REAL NOT NULL, crackedProduced REAL NOT NULL, damagedProduced REAL NOT NULL, eggWeight REAL, recordedBy TEXT, recordedByUid TEXT, recordedAt TEXT, FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS MortalityLogs (entryId TEXT PRIMARY KEY, dailyRecordId TEXT NOT NULL, eventType TEXT NOT NULL, count REAL NOT NULL, period TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL, recordedBy TEXT, recordedAt TEXT, FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS BodyWeightSamples (sampleId TEXT PRIMARY KEY, dailyRecordId TEXT NOT NULL, birdsWeighed REAL NOT NULL, basketWeightG REAL NOT NULL, totalWeightG REAL NOT NULL, netWeightG REAL NOT NULL, avgWeightG REAL NOT NULL, FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS FeedUsage (dailyRecordId TEXT NOT NULL, rowIndex INTEGER NOT NULL, feedId INTEGER, productUniqueId TEXT NOT NULL, bagUsed REAL NOT NULL, kilogramsUsed REAL NOT NULL, PRIMARY KEY(dailyRecordId, rowIndex), FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS MedicationUsage (dailyRecordId TEXT NOT NULL, rowIndex INTEGER NOT NULL, medicationId INTEGER, productUniqueId TEXT NOT NULL, category TEXT NOT NULL, qtyUsed REAL NOT NULL, unit TEXT NOT NULL, PRIMARY KEY(dailyRecordId, rowIndex), FOREIGN KEY(dailyRecordId) REFERENCES DailyRecords(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS FeedStockAdjustments (id TEXT PRIMARY KEY, productUniqueId TEXT NOT NULL, productName TEXT NOT NULL, adjustmentDate TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('in','out')), quantity REAL NOT NULL CHECK(quantity > 0), unitCost REAL NOT NULL, referenceId TEXT NOT NULL, notes TEXT NOT NULL, recordedBy TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Products (id TEXT PRIMARY KEY, productId INTEGER NOT NULL UNIQUE, productName TEXT NOT NULL, category TEXT NOT NULL, standardCost REAL NOT NULL, listPrice REAL NOT NULL, reorderLevel REAL NOT NULL, targetLevel REAL NOT NULL, description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS CustomersVendors (id TEXT PRIMARY KEY, customerId INTEGER NOT NULL UNIQUE, companyName TEXT NOT NULL, contactPerson TEXT NOT NULL, businessPhone TEXT NOT NULL, homePhone TEXT NOT NULL, address TEXT NOT NULL, city TEXT NOT NULL, notes TEXT NOT NULL, openingBalance REAL NOT NULL, partyType TEXT);
CREATE TABLE IF NOT EXISTS Orders (id TEXT PRIMARY KEY, purchaseId INTEGER NOT NULL UNIQUE, recordDate TEXT NOT NULL, orderType TEXT NOT NULL, customerId INTEGER, partyType TEXT, status TEXT, dueDate TEXT, deliveredBy TEXT NOT NULL, invoiceId TEXT NOT NULL, notes TEXT NOT NULL, totalAmount REAL NOT NULL, returnOfInvoiceId TEXT, FOREIGN KEY(customerId) REFERENCES CustomersVendors(customerId));
CREATE TABLE IF NOT EXISTS OrderItems (orderId TEXT NOT NULL, itemIndex INTEGER NOT NULL, detailsId INTEGER, productName TEXT NOT NULL, productUniqueId TEXT NOT NULL, category TEXT NOT NULL, quantity REAL NOT NULL, unitPrice REAL NOT NULL, discount REAL NOT NULL, totalPrice REAL NOT NULL, PRIMARY KEY(orderId, itemIndex), FOREIGN KEY(orderId) REFERENCES Orders(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS OrderStockMovements (orderId TEXT NOT NULL, rowIndex INTEGER NOT NULL, stockMovementId TEXT NOT NULL, PRIMARY KEY(orderId, rowIndex), FOREIGN KEY(orderId) REFERENCES Orders(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS Payments (id TEXT PRIMARY KEY, paymentId INTEGER NOT NULL UNIQUE, customerId INTEGER, paymentDate TEXT NOT NULL, amountPaid REAL NOT NULL, paymentChannel TEXT NOT NULL, paymentType TEXT, purchaseId INTEGER, partyType TEXT, FOREIGN KEY(customerId) REFERENCES CustomersVendors(customerId));
CREATE TABLE IF NOT EXISTS PaymentAllocations (paymentId TEXT NOT NULL, rowIndex INTEGER NOT NULL, invoiceId TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY(paymentId, rowIndex), FOREIGN KEY(paymentId) REFERENCES Payments(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS Expenses (id TEXT PRIMARY KEY, expenseId INTEGER NOT NULL UNIQUE, expenseDate TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, amount REAL NOT NULL, paymentChannel TEXT NOT NULL, batchId TEXT, recordedBy TEXT NOT NULL, createdAt TEXT NOT NULL, FOREIGN KEY(batchId) REFERENCES Batches(batchId));

CREATE TABLE IF NOT EXISTS StockMovements (id TEXT PRIMARY KEY, productId INTEGER, productName TEXT NOT NULL, quantity REAL NOT NULL, unit TEXT NOT NULL, movementType TEXT NOT NULL, referenceId TEXT NOT NULL, unitCost REAL NOT NULL, movementDate TEXT NOT NULL, notes TEXT NOT NULL, recordedBy TEXT NOT NULL, createdAt TEXT NOT NULL, sourceOrderId TEXT, sourceItemIndex INTEGER, reversalOf TEXT, rawJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Staff (id TEXT PRIMARY KEY, staffId INTEGER, employeeNumber TEXT, surname TEXT NOT NULL, firstName TEXT NOT NULL, otherName TEXT NOT NULL, gender TEXT NOT NULL, maritalStatus TEXT NOT NULL, phone TEXT NOT NULL, mobile TEXT NOT NULL, email TEXT, address TEXT NOT NULL, dateOfBirth TEXT, department TEXT, assignedUnit TEXT, positionName TEXT, employmentDate TEXT, employmentStatus TEXT, statusId INTEGER, authUid TEXT, username TEXT, accountActive INTEGER, accountRole TEXT, inviteStatus TEXT, photoBase64 TEXT, rawJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Images (id TEXT PRIMARY KEY, collectionName TEXT NOT NULL, docId TEXT NOT NULL, fieldPath TEXT NOT NULL, mimeType TEXT, dataUrl TEXT NOT NULL, imageBlob BLOB);
CREATE TABLE IF NOT EXISTS TargetProduction (id TEXT PRIMARY KEY, week INTEGER NOT NULL, hdp REAL NOT NULL, cdp REAL NOT NULL, feedIntakeMin REAL NOT NULL, feedIntakeMax REAL NOT NULL, bodyWeightMin REAL NOT NULL, bodyWeightMax REAL NOT NULL, eggWeight REAL NOT NULL, fccrEgg REAL NOT NULL, fcrWeight REAL NOT NULL, mortalityTarget REAL NOT NULL, rawJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Lookups (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS FarmConfig (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Summaries (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Users (id TEXT PRIMARY KEY, email TEXT, displayName TEXT, username TEXT, role TEXT, defaultTenantId TEXT, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Usernames (id TEXT PRIMARY KEY, username TEXT, email TEXT, uid TEXT, tenantId TEXT, staffId INTEGER, active INTEGER, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Farms (id TEXT PRIMARY KEY, tenantId TEXT, farmName TEXT, farmCode TEXT, ownerUid TEXT, status TEXT, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Members (id TEXT PRIMARY KEY, uid TEXT, tenantId TEXT, email TEXT, displayName TEXT, role TEXT, active INTEGER, inviteStatus TEXT, hasAllUnitsAccess INTEGER, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Invites (id TEXT PRIMARY KEY, tenantId TEXT, email TEXT, role TEXT, status TEXT, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS SyncOperations (id TEXT PRIMARY KEY, tenantId TEXT, entity TEXT, recordId TEXT, kind TEXT, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS SyncConflicts (id TEXT PRIMARY KEY, tenantId TEXT, entity TEXT, recordId TEXT, reason TEXT, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ExtraCollections (collectionName TEXT NOT NULL, docId TEXT NOT NULL, dataJson TEXT NOT NULL, PRIMARY KEY(collectionName, docId));
`;

export function normalizeFirestoreValue(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      try {
        return value.toDate().toISOString();
      } catch {
        return String(value);
      }
    }
    if (Array.isArray(value)) {
      return value.map(normalizeFirestoreValue);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = normalizeFirestoreValue(v);
    }
    return out;
  }
  return value;
}

function sqlVal(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return JSON.stringify(normalizeFirestoreValue(value));
}

function str(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function optStr(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function num(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optNum(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolInt(value, fallback = 1) {
  if (value === undefined || value === null) return fallback;
  return value ? 1 : 0;
}

function runInsert(db, sql, params) {
  db.prepare(sql).run(...params);
}

const DATA_IMAGE_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s;

function extractImagesFromValue(value, pathPrefix, results) {
  if (typeof value === 'string') {
    const match = DATA_IMAGE_RE.exec(value.trim());
    if (match) {
      const mimeType = match[1];
      let imageBlob = null;
      try {
        imageBlob = Buffer.from(match[2], 'base64');
      } catch {
        imageBlob = null;
      }
      results.push({ fieldPath: pathPrefix || 'value', mimeType, dataUrl: value, imageBlob });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => extractImagesFromValue(item, `${pathPrefix}[${index}]`, results));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      extractImagesFromValue(v, nextPath, results);
    }
  }
}

export function exportCollectionsToSqlite(db, collectionsMap, metadata = {}) {
  db.exec(WORKBOOK_CORE_SCHEMA);

  const metaStmt = db.prepare('INSERT OR REPLACE INTO Metadata (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(metadata)) {
    if (v !== undefined && v !== null) metaStmt.run(k, String(v));
  }

  const counts = {};
  const recordCount = (table, n = 1) => {
    counts[table] = (counts[table] || 0) + n;
  };

  for (const [collectionName, rawDocs] of Object.entries(collectionsMap)) {
    if (IGNORED_COLLECTIONS.has(collectionName)) continue;
    const docs = rawDocs.map((d) => ({
      id: String(d.id),
      data: normalizeFirestoreValue(d.data || {}),
    }));

    docs.forEach((doc) => {
      const foundImages = [];
      extractImagesFromValue(doc.data, '', foundImages);
      foundImages.forEach((img) => {
        runInsert(
          db,
          `INSERT OR REPLACE INTO Images (id, collectionName, docId, fieldPath, mimeType, dataUrl, imageBlob)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            `${collectionName}/${doc.id}:${img.fieldPath}`,
            collectionName,
            doc.id,
            img.fieldPath,
            img.mimeType,
            img.dataUrl,
            img.imageBlob,
          ]
        );
        recordCount('Images');
      });
    });

    if (collectionName === 'batches') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Batches (id, registrationId, batchId, receivedDate, ageAtArrival, arrivalWeight, quantityReceived, breed, birdType, active, farmId, unitId, buildingName, hatchery, closedDate, closedBy, closureReason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.registrationId, idx + 1),
            str(d.batchId, doc.id),
            str(d.receivedDate),
            num(d.ageAtArrival),
            num(d.arrivalWeight),
            num(d.quantityReceived),
            str(d.breed),
            str(d.birdType),
            boolInt(d.active, 1),
            optNum(d.farmId),
            optStr(d.unitId),
            str(d.buildingName),
            str(d.hatchery),
            optStr(d.closedDate),
            optStr(d.closedBy),
            optStr(d.closureReason),
          ]
        );
        recordCount('Batches');
      });
      continue;
    }

    if (collectionName === 'dailyRecords') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO DailyRecords (id, dailyRecordId, batchId, unitId, unitName, recordDate, reconciliation, actualFlockCount, mortality, culled, sold, lab, waterIntakeLiters, temperatureC, humidity, bodyWeightG, dayLengthMin, notes, bodyWeightUnit, approvalStatus, approvedBy, approvedAt, recordedBy, recordedByUid)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.dailyRecordId, idx + 1),
            str(d.batchId),
            optStr(d.unitId),
            optStr(d.unitName),
            str(d.recordDate),
            num(d.reconciliation),
            num(d.actualFlockCount),
            num(d.mortality),
            num(d.culled),
            num(d.sold),
            num(d.lab),
            num(d.waterIntakeLiters),
            num(d.temperatureC),
            num(d.humidity),
            optNum(d.bodyWeightG),
            num(d.dayLengthMin),
            str(d.notes),
            optStr(d.bodyWeightUnit),
            optStr(d.approvalStatus),
            optStr(d.approvedBy),
            optStr(d.approvedAt),
            optStr(d.recordedBy),
            optStr(d.recordedByUid),
          ]
        );
        recordCount('DailyRecords');

        if (d.eggProduction && typeof d.eggProduction === 'object') {
          const ep = d.eggProduction;
          runInsert(
            db,
            `INSERT OR REPLACE INTO DailyEggProduction (dailyRecordId, eggId, cratesProduced, piecesProduced, crackedProduced, damagedProduced, eggWeight)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              doc.id,
              optNum(ep.eggId),
              num(ep.cratesProduced),
              num(ep.piecesProduced),
              num(ep.crackedProduced),
              optNum(ep.damagedProduced),
              optNum(ep.eggWeight),
            ]
          );
          recordCount('DailyEggProduction');
        }

        (Array.isArray(d.eggCollections) ? d.eggCollections : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO EggCollections (collectionId, dailyRecordId, label, collectionTime, cratesProduced, piecesProduced, crackedProduced, damagedProduced, eggWeight, recordedBy, recordedByUid, recordedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              str(item.collectionId, `${doc.id}_col_${i}`),
              doc.id,
              str(item.label),
              str(item.collectionTime),
              num(item.cratesProduced),
              num(item.piecesProduced),
              num(item.crackedProduced),
              num(item.damagedProduced),
              optNum(item.eggWeight),
              optStr(item.recordedBy),
              optStr(item.recordedByUid),
              optStr(item.recordedAt),
            ]
          );
          recordCount('EggCollections');
        });

        (Array.isArray(d.mortalityLogs) ? d.mortalityLogs : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO MortalityLogs (entryId, dailyRecordId, eventType, count, period, reason, note, recordedBy, recordedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              str(item.entryId, `${doc.id}_mort_${i}`),
              doc.id,
              str(item.eventType, 'mortality'),
              num(item.count),
              str(item.period),
              str(item.reason),
              str(item.note),
              optStr(item.recordedBy),
              optStr(item.recordedAt),
            ]
          );
          recordCount('MortalityLogs');
        });

        (Array.isArray(d.bodyWeightSamples) ? d.bodyWeightSamples : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO BodyWeightSamples (sampleId, dailyRecordId, birdsWeighed, basketWeightG, totalWeightG, netWeightG, avgWeightG)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              str(item.sampleId, `${doc.id}_wt_${i}`),
              doc.id,
              num(item.birdsWeighed),
              num(item.basketWeightG),
              num(item.totalWeightG),
              num(item.netWeightG),
              num(item.avgWeightG),
            ]
          );
          recordCount('BodyWeightSamples');
        });

        (Array.isArray(d.feedUsage) ? d.feedUsage : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO FeedUsage (dailyRecordId, rowIndex, feedId, productUniqueId, bagUsed, kilogramsUsed)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              doc.id,
              i,
              optNum(item.feedId),
              str(item.productUniqueId),
              num(item.bagUsed),
              num(item.kilogramsUsed),
            ]
          );
          recordCount('FeedUsage');
        });

        (Array.isArray(d.medicationUsage) ? d.medicationUsage : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO MedicationUsage (dailyRecordId, rowIndex, medicationId, productUniqueId, category, qtyUsed, unit)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              doc.id,
              i,
              optNum(item.medicationId),
              str(item.productUniqueId),
              str(item.category),
              num(item.qtyUsed),
              str(item.unit),
            ]
          );
          recordCount('MedicationUsage');
        });
      });
      continue;
    }

    if (collectionName === 'feedStockAdjustments') {
      docs.forEach((doc) => {
        const d = doc.data;
        const direction = d.direction === 'in' ? 'in' : 'out';
        const qty = num(d.quantity, 0.0001);
        runInsert(
          db,
          `INSERT OR REPLACE INTO FeedStockAdjustments (id, productUniqueId, productName, adjustmentDate, direction, quantity, unitCost, referenceId, notes, recordedBy, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            str(d.productUniqueId),
            str(d.productName),
            str(d.adjustmentDate),
            direction,
            qty > 0 ? qty : 0.0001,
            num(d.unitCost),
            str(d.referenceId),
            str(d.notes),
            str(d.recordedBy),
            str(d.createdAt),
          ]
        );
        recordCount('FeedStockAdjustments');
      });
      continue;
    }

    if (collectionName === 'products') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Products (id, productId, productName, category, standardCost, listPrice, reorderLevel, targetLevel, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.productId, idx + 1),
            str(d.productName),
            str(d.category),
            num(d.standardCost),
            num(d.listPrice),
            num(d.reorderLevel),
            num(d.targetLevel),
            str(d.description),
          ]
        );
        recordCount('Products');
      });
      continue;
    }

    if (collectionName === 'customersVendors') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO CustomersVendors (id, customerId, companyName, contactPerson, businessPhone, homePhone, address, city, notes, openingBalance, partyType)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.customerId, idx + 1),
            str(d.companyName),
            str(d.contactPerson),
            str(d.businessPhone),
            str(d.homePhone),
            str(d.address),
            str(d.city),
            str(d.notes),
            num(d.openingBalance),
            optStr(d.partyType),
          ]
        );
        recordCount('CustomersVendors');
      });
      continue;
    }

    if (collectionName === 'orders') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Orders (id, purchaseId, recordDate, orderType, customerId, partyType, status, dueDate, deliveredBy, invoiceId, notes, totalAmount, returnOfInvoiceId)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.purchaseId, idx + 1),
            str(d.recordDate),
            str(d.orderType),
            optNum(d.customerId) || null,
            optStr(d.partyType),
            optStr(d.status),
            optStr(d.dueDate),
            str(d.deliveredBy),
            str(d.invoiceId),
            str(d.notes),
            num(d.totalAmount),
            optStr(d.returnOfInvoiceId),
          ]
        );
        recordCount('Orders');

        (Array.isArray(d.items) ? d.items : []).forEach((item, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO OrderItems (orderId, itemIndex, detailsId, productName, productUniqueId, category, quantity, unitPrice, discount, totalPrice)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              doc.id,
              i,
              optNum(item.detailsId),
              str(item.productName),
              str(item.productUniqueId),
              str(item.category),
              num(item.quantity),
              num(item.unitPrice),
              num(item.discount),
              num(item.totalPrice),
            ]
          );
          recordCount('OrderItems');
        });

        (Array.isArray(d.stockMovementIds) ? d.stockMovementIds : []).forEach((smId, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO OrderStockMovements (orderId, rowIndex, stockMovementId)
             VALUES (?, ?, ?)`,
            [doc.id, i, str(smId)]
          );
          recordCount('OrderStockMovements');
        });
      });
      continue;
    }

    if (collectionName === 'payments') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Payments (id, paymentId, customerId, paymentDate, amountPaid, paymentChannel, paymentType, purchaseId, partyType)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.paymentId, idx + 1),
            optNum(d.customerId) || null,
            str(d.paymentDate),
            num(d.amountPaid),
            str(d.paymentChannel),
            optStr(d.paymentType),
            optNum(d.purchaseId),
            optStr(d.partyType),
          ]
        );
        recordCount('Payments');

        (Array.isArray(d.allocations) ? d.allocations : []).forEach((alloc, i) => {
          runInsert(
            db,
            `INSERT OR REPLACE INTO PaymentAllocations (paymentId, rowIndex, invoiceId, amount)
             VALUES (?, ?, ?, ?)`,
            [doc.id, i, str(alloc.invoiceId), num(alloc.amount)]
          );
          recordCount('PaymentAllocations');
        });
      });
      continue;
    }

    if (collectionName === 'expenses') {
      docs.forEach((doc, idx) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Expenses (id, expenseId, expenseDate, category, description, amount, paymentChannel, batchId, recordedBy, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.expenseId, idx + 1),
            str(d.expenseDate),
            str(d.category),
            str(d.description),
            num(d.amount),
            str(d.paymentChannel),
            optStr(d.batchId),
            str(d.recordedBy),
            str(d.createdAt),
          ]
        );
        recordCount('Expenses');
      });
      continue;
    }

    if (collectionName === 'stockMovements') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO StockMovements (id, productId, productName, quantity, unit, movementType, referenceId, unitCost, movementDate, notes, recordedBy, createdAt, sourceOrderId, sourceItemIndex, reversalOf, rawJson)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            optNum(d.productId),
            str(d.productName),
            num(d.quantity),
            str(d.unit),
            str(d.movementType),
            str(d.referenceId),
            num(d.unitCost),
            str(d.movementDate),
            str(d.notes),
            str(d.recordedBy),
            str(d.createdAt),
            optStr(d.sourceOrderId),
            optNum(d.sourceItemIndex),
            optStr(d.reversalOf),
            JSON.stringify(d),
          ]
        );
        recordCount('StockMovements');
      });
      continue;
    }

    if (collectionName === 'staff') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO Staff (id, staffId, employeeNumber, surname, firstName, otherName, gender, maritalStatus, phone, mobile, email, address, dateOfBirth, department, assignedUnit, positionName, employmentDate, employmentStatus, statusId, authUid, username, accountActive, accountRole, inviteStatus, photoBase64, rawJson)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            optNum(d.staffId),
            optStr(d.employeeNumber),
            str(d.surname),
            str(d.firstName),
            str(d.otherName),
            str(d.gender),
            str(d.maritalStatus),
            str(d.phone),
            str(d.mobile),
            optStr(d.email),
            str(d.address),
            optStr(d.dateOfBirth),
            optStr(d.department),
            optStr(d.assignedUnit),
            optStr(d.positionName),
            optStr(d.employmentDate),
            optStr(d.employmentStatus),
            optNum(d.statusId),
            optStr(d.authUid),
            optStr(d.username),
            d.accountActive === undefined ? null : boolInt(d.accountActive),
            optStr(d.accountRole),
            optStr(d.inviteStatus),
            optStr(d.photoBase64),
            JSON.stringify(d),
          ]
        );
        recordCount('Staff');
      });
      continue;
    }

    if (collectionName === 'targetProduction') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          `INSERT OR REPLACE INTO TargetProduction (id, week, hdp, cdp, feedIntakeMin, feedIntakeMax, bodyWeightMin, bodyWeightMax, eggWeight, fccrEgg, fcrWeight, mortalityTarget, rawJson)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            num(d.week),
            num(d.hdp),
            num(d.cdp),
            num(d.feedIntakeMin),
            num(d.feedIntakeMax),
            num(d.bodyWeightMin),
            num(d.bodyWeightMax),
            num(d.eggWeight),
            num(d.fccrEgg),
            num(d.fcrWeight),
            num(d.mortalityTarget),
            JSON.stringify(d),
          ]
        );
        recordCount('TargetProduction');
      });
      continue;
    }

    if (collectionName === 'lookups') {
      docs.forEach((doc) => {
        runInsert(db, 'INSERT OR REPLACE INTO Lookups (id, dataJson) VALUES (?, ?)', [doc.id, JSON.stringify(doc.data)]);
        recordCount('Lookups');
      });
      continue;
    }

    if (collectionName === 'farmConfig') {
      docs.forEach((doc) => {
        runInsert(db, 'INSERT OR REPLACE INTO FarmConfig (id, dataJson) VALUES (?, ?)', [doc.id, JSON.stringify(doc.data)]);
        recordCount('FarmConfig');
      });
      continue;
    }

    if (collectionName === 'summaries') {
      docs.forEach((doc) => {
        runInsert(db, 'INSERT OR REPLACE INTO Summaries (id, dataJson) VALUES (?, ?)', [doc.id, JSON.stringify(doc.data)]);
        recordCount('Summaries');
      });
      continue;
    }

    if (collectionName === 'users') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO Users (id, email, displayName, username, role, defaultTenantId, dataJson) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.email), optStr(d.displayName), optStr(d.username), optStr(d.role), optStr(d.defaultTenantId), JSON.stringify(d)]
        );
        recordCount('Users');
      });
      continue;
    }

    if (collectionName === 'usernames') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO Usernames (id, username, email, uid, tenantId, staffId, active, dataJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.username), optStr(d.email), optStr(d.uid), optStr(d.tenantId), optNum(d.staffId), d.active === undefined ? null : boolInt(d.active), JSON.stringify(d)]
        );
        recordCount('Usernames');
      });
      continue;
    }

    if (collectionName === 'farms') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO Farms (id, tenantId, farmName, farmCode, ownerUid, status, dataJson) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.tenantId), optStr(d.farmName), optStr(d.farmCode), optStr(d.ownerUid), optStr(d.status), JSON.stringify(d)]
        );
        recordCount('Farms');
      });
      continue;
    }

    if (collectionName === 'members') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO Members (id, uid, tenantId, email, displayName, role, active, inviteStatus, hasAllUnitsAccess, dataJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.uid), optStr(d.tenantId), optStr(d.email), optStr(d.displayName), optStr(d.role), d.active === undefined ? null : boolInt(d.active), optStr(d.inviteStatus), d.hasAllUnitsAccess === undefined ? null : boolInt(d.hasAllUnitsAccess), JSON.stringify(d)]
        );
        recordCount('Members');
      });
      continue;
    }

    if (collectionName === 'invites') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO Invites (id, tenantId, email, role, status, dataJson) VALUES (?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.tenantId), optStr(d.email), optStr(d.role), optStr(d.status), JSON.stringify(d)]
        );
        recordCount('Invites');
      });
      continue;
    }

    if (collectionName === 'syncOperations') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO SyncOperations (id, tenantId, entity, recordId, kind, dataJson) VALUES (?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.tenantId), optStr(d.entity), optStr(d.recordId), optStr(d.kind), JSON.stringify(d)]
        );
        recordCount('SyncOperations');
      });
      continue;
    }

    if (collectionName === 'syncConflicts') {
      docs.forEach((doc) => {
        const d = doc.data;
        runInsert(
          db,
          'INSERT OR REPLACE INTO SyncConflicts (id, tenantId, entity, recordId, reason, dataJson) VALUES (?, ?, ?, ?, ?, ?)',
          [doc.id, optStr(d.tenantId), optStr(d.entity), optStr(d.recordId), optStr(d.reason), JSON.stringify(d)]
        );
        recordCount('SyncConflicts');
      });
      continue;
    }

    docs.forEach((doc) => {
      runInsert(
        db,
        'INSERT OR REPLACE INTO ExtraCollections (collectionName, docId, dataJson) VALUES (?, ?, ?)',
        [collectionName, doc.id, JSON.stringify(doc.data)]
      );
      recordCount(`ExtraCollections:${collectionName}`);
    });
  }

  return counts;
}
