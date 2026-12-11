import initSqlJs from 'sql.js';
import type { Database as SqlDatabase, SqlJsStatic, SqlValue } from 'sql.js';
import sqliteWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type {
  Batch,
  CustomerVendor,
  DailyRecord,
  EggProduction,
  FarmExpense,
  FeedStockAdjustment,
  Order,
  OrderItem,
  Payment,
  Product,
  StaffMember,
  StockMovement,
  TargetProduction,
} from '../types/farm';
import type { FarmUnit } from '../types/farmConfig';
import { resolveUnitIdForBuilding } from './historicalTsvImport';
import { validatePaymentAllocations } from './paymentAllocation';
import { formatTransactionReference, validateOrderItems } from './transactionValidation';

export type RawDocRecord = { id: string; [key: string]: unknown };

export const baseColumns = {
  Batches: ['id', 'registrationId', 'batchId', 'receivedDate', 'ageAtArrival', 'arrivalWeight', 'quantityReceived', 'breed', 'birdType', 'active', 'farmId', 'unitId', 'buildingName', 'hatchery', 'closedDate', 'closedBy', 'closureReason'],
  DailyRecords: ['id', 'dailyRecordId', 'batchId', 'unitId', 'unitName', 'recordDate', 'reconciliation', 'actualFlockCount', 'mortality', 'culled', 'sold', 'lab', 'waterIntakeLiters', 'temperatureC', 'humidity', 'bodyWeightG', 'dayLengthMin', 'notes', 'bodyWeightUnit', 'approvalStatus', 'approvedBy', 'approvedAt', 'recordedBy', 'recordedByUid'],
  Products: ['id', 'productId', 'productName', 'category', 'standardCost', 'listPrice', 'reorderLevel', 'targetLevel', 'description'],
  CustomersVendors: ['id', 'customerId', 'companyName', 'contactPerson', 'businessPhone', 'homePhone', 'address', 'city', 'notes', 'openingBalance', 'partyType'],
  Orders: ['id', 'purchaseId', 'recordDate', 'orderType', 'customerId', 'partyType', 'status', 'dueDate', 'deliveredBy', 'invoiceId', 'notes', 'totalAmount', 'returnOfInvoiceId'],
  Payments: ['id', 'paymentId', 'customerId', 'paymentDate', 'amountPaid', 'paymentChannel', 'paymentType', 'purchaseId', 'partyType'],
  Expenses: ['id', 'expenseId', 'expenseDate', 'category', 'description', 'amount', 'paymentChannel', 'batchId', 'recordedBy', 'createdAt'],
  FeedStockAdjustments: ['id', 'productUniqueId', 'productName', 'adjustmentDate', 'direction', 'quantity', 'unitCost', 'referenceId', 'notes', 'recordedBy', 'createdAt'],
  StockMovements: ['id', 'productId', 'productName', 'quantity', 'unit', 'movementType', 'referenceId', 'unitCost', 'movementDate', 'notes', 'recordedBy', 'createdAt', 'sourceOrderId', 'sourceItemIndex', 'reversalOf', 'rawJson'],
  TargetProduction: ['id', 'week', 'hdp', 'cdp', 'feedIntakeMin', 'feedIntakeMax', 'bodyWeightMin', 'bodyWeightMax', 'eggWeight', 'fccrEgg', 'fcrWeight', 'mortalityTarget', 'rawJson'],
  Staff: ['id', 'staffId', 'employeeNumber', 'surname', 'firstName', 'otherName', 'gender', 'maritalStatus', 'phone', 'mobile', 'email', 'address', 'dateOfBirth', 'department', 'assignedUnit', 'positionName', 'employmentDate', 'employmentStatus', 'statusId', 'authUid', 'username', 'accountActive', 'accountRole', 'inviteStatus', 'photoBase64', 'rawJson'],
  Lookups: ['id', 'dataJson'],
  FarmConfig: ['id', 'dataJson'],
  Summaries: ['id', 'dataJson'],
  Images: ['id', 'collectionName', 'docId', 'fieldPath', 'mimeType', 'dataUrl', 'imageBlob'],
} as const;

export type SheetName = keyof typeof baseColumns;
export type SheetRows = Record<SheetName, Record<string, unknown>[]>;
export type FarmWorkbookData = {
  batches: Batch[];
  daily: DailyRecord[];
  products: Product[];
  customers: CustomerVendor[];
  orders: Order[];
  payments: Payment[];
  expenses: FarmExpense[];
  adjustments: FeedStockAdjustment[];
  stockMovements?: StockMovement[];
  targetProduction?: TargetProduction[];
  staff?: StaffMember[];
  lookups?: RawDocRecord[];
  farmConfig?: RawDocRecord[];
  summaries?: RawDocRecord[];
};
export const SHEET_NAMES = Object.keys(baseColumns) as SheetName[];

export const DATABASE_SCHEMA = `
PRAGMA foreign_keys = ON;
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
CREATE TABLE IF NOT EXISTS TargetProduction (id TEXT PRIMARY KEY, week INTEGER NOT NULL, hdp REAL NOT NULL, cdp REAL NOT NULL, feedIntakeMin REAL NOT NULL, feedIntakeMax REAL NOT NULL, bodyWeightMin REAL NOT NULL, bodyWeightMax REAL NOT NULL, eggWeight REAL NOT NULL, fccrEgg REAL NOT NULL, fcrWeight REAL NOT NULL, mortalityTarget REAL NOT NULL, rawJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Lookups (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS FarmConfig (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Summaries (id TEXT PRIMARY KEY, dataJson TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS Images (id TEXT PRIMARY KEY, collectionName TEXT NOT NULL, docId TEXT NOT NULL, fieldPath TEXT NOT NULL, mimeType TEXT, dataUrl TEXT NOT NULL, imageBlob BLOB);
`;

let sqlPromise: Promise<SqlJsStatic> | null = null;
export function getSql(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = initSqlJs(
      typeof window === 'undefined' ? undefined : { locateFile: () => sqliteWasmUrl }
    );
  }
  return sqlPromise;
}

const DATA_IMAGE_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s;

function base64ToUint8Array(base64: string): Uint8Array | null {
  try {
    const cleaned = base64.replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface ExtractedImage {
  id: string;
  collectionName: string;
  docId: string;
  fieldPath: string;
  mimeType: string;
  dataUrl: string;
  imageBlob: Uint8Array | null;
}

function extractImagesFromValue(
  collectionName: string,
  docId: string,
  value: unknown,
  pathPrefix: string,
  results: ExtractedImage[]
) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const match = DATA_IMAGE_RE.exec(trimmed);
    if (match) {
      const mimeType = match[1];
      const fieldPath = pathPrefix || 'value';
      results.push({
        id: `${collectionName}/${docId}:${fieldPath}`,
        collectionName,
        docId,
        fieldPath,
        mimeType,
        dataUrl: trimmed,
        imageBlob: base64ToUint8Array(match[2]),
      });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      extractImagesFromValue(collectionName, docId, item, `${pathPrefix}[${index}]`, results)
    );
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      extractImagesFromValue(collectionName, docId, v, nextPath, results);
    }
  }
}

function collectWorkbookImages(data: FarmWorkbookData): ExtractedImage[] {
  const images: ExtractedImage[] = [];
  const scan = (collectionName: string, docs: Array<{ id: string } | Record<string, unknown>> | undefined) => {
    (docs ?? []).forEach((doc, index) => {
      const record = doc as Record<string, unknown>;
      const docId = String(record.id || record.batchId || record.purchaseId || record.paymentId || index);
      const { id: _id, tenantId: _tenantId, ...rest } = record;
      extractImagesFromValue(collectionName, docId, rest, '', images);
    });
  };
  scan('batches', data.batches);
  scan('dailyRecords', data.daily);
  scan('products', data.products);
  scan('customersVendors', data.customers);
  scan('orders', data.orders);
  scan('payments', data.payments);
  scan('expenses', data.expenses);
  scan('feedStockAdjustments', data.adjustments);
  scan('stockMovements', data.stockMovements);
  scan('targetProduction', data.targetProduction);
  scan('staff', data.staff);
  scan('lookups', data.lookups);
  scan('farmConfig', data.farmConfig);
  scan('summaries', data.summaries);
  return images;
}

function stripDocEnvelope(doc: Record<string, unknown>): Record<string, unknown> {
  const { id: _id, tenantId: _tenantId, ...rest } = doc;
  return rest;
}

function valueForSql(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

function insertRow(db: SqlDatabase, table: string, columns: string[], row: Record<string, unknown>) {
  const columnSql = columns.map((column) => `"${column}"`).join(',');
  const placeholders = columns.map(() => '?').join(',');
  const statement = db.prepare(`INSERT OR REPLACE INTO "${table}" (${columnSql}) VALUES (${placeholders})`);
  try {
    statement.run(columns.map((column) => valueForSql(row[column])));
  } finally {
    statement.free();
  }
}

function sqlTableRows(db: SqlDatabase, table: string): Record<string, unknown>[] {
  const result = db.exec(`SELECT * FROM "${table}"`)[0];
  if (!result) return [];
  return result.values.map((values) =>
    Object.fromEntries(result.columns.map((column, index) => [column, values[index] ?? null]))
  );
}

export function blankRows(): SheetRows {
  return {
    Batches: [],
    DailyRecords: [],
    Products: [],
    CustomersVendors: [],
    Orders: [],
    Payments: [],
    Expenses: [],
    FeedStockAdjustments: [],
    StockMovements: [],
    TargetProduction: [],
    Staff: [],
    Lookups: [],
    FarmConfig: [],
    Summaries: [],
    Images: [],
  };
}

export async function makeDatabase(data?: FarmWorkbookData): Promise<Uint8Array> {
  const SQL = await getSql();
  const db = new SQL.Database();
  try {
    db.run(DATABASE_SCHEMA);
    if (data) {
      // Allow exporting legacy datasets without aborting if an old record has a broken link,
      // while preserving schema foreign key constraints for future edits.
      db.run('PRAGMA foreign_keys = OFF;');
      const customerIdSet = new Set(data.customers.map((customer) => customer.customerId));
      const normalizeCustomerFk = (customerId: number | null | undefined) => {
        if (customerId === null || customerId === undefined) return null;
        if (customerId === 0 && !customerIdSet.has(0)) return null;
        return customerId;
      };

      data.batches.forEach((row) =>
        insertRow(db, 'Batches', baseColumns.Batches as unknown as string[], row as unknown as Record<string, unknown>)
      );
      data.daily.forEach((row) => {
        const parent = row as unknown as Record<string, unknown>;
        insertRow(db, 'DailyRecords', baseColumns.DailyRecords as unknown as string[], parent);
        if (row.eggProduction) {
          insertRow(
            db,
            'DailyEggProduction',
            ['dailyRecordId', 'eggId', 'cratesProduced', 'piecesProduced', 'crackedProduced', 'damagedProduced', 'eggWeight'],
            { dailyRecordId: row.id, ...row.eggProduction }
          );
        }
        (row.eggCollections ?? []).forEach((item, index) =>
          insertRow(
            db,
            'EggCollections',
            ['collectionId', 'dailyRecordId', 'label', 'collectionTime', 'cratesProduced', 'piecesProduced', 'crackedProduced', 'damagedProduced', 'eggWeight', 'recordedBy', 'recordedByUid', 'recordedAt'],
            { ...item, collectionId: item.collectionId || `${row.id}_col_${index}`, dailyRecordId: row.id }
          )
        );
        (row.mortalityLogs ?? []).forEach((item, index) =>
          insertRow(
            db,
            'MortalityLogs',
            ['entryId', 'dailyRecordId', 'eventType', 'count', 'period', 'reason', 'note', 'recordedBy', 'recordedAt'],
            { ...item, entryId: item.entryId || `${row.id}_mort_${index}`, dailyRecordId: row.id }
          )
        );
        (row.bodyWeightSamples ?? []).forEach((item, index) =>
          insertRow(
            db,
            'BodyWeightSamples',
            ['sampleId', 'dailyRecordId', 'birdsWeighed', 'basketWeightG', 'totalWeightG', 'netWeightG', 'avgWeightG'],
            { ...item, sampleId: item.sampleId || `${row.id}_wt_${index}`, dailyRecordId: row.id }
          )
        );
        (row.feedUsage ?? []).forEach((item, index) =>
          insertRow(db, 'FeedUsage', ['dailyRecordId', 'rowIndex', 'feedId', 'productUniqueId', 'bagUsed', 'kilogramsUsed'], {
            ...item,
            dailyRecordId: row.id,
            rowIndex: index,
          })
        );
        (row.medicationUsage ?? []).forEach((item, index) =>
          insertRow(
            db,
            'MedicationUsage',
            ['dailyRecordId', 'rowIndex', 'medicationId', 'productUniqueId', 'category', 'qtyUsed', 'unit'],
            { ...item, dailyRecordId: row.id, rowIndex: index }
          )
        );
      });
      data.adjustments.forEach((row) =>
        insertRow(
          db,
          'FeedStockAdjustments',
          baseColumns.FeedStockAdjustments as unknown as string[],
          row as unknown as Record<string, unknown>
        )
      );
      data.products.forEach((row) =>
        insertRow(db, 'Products', baseColumns.Products as unknown as string[], row as unknown as Record<string, unknown>)
      );
      data.customers.forEach((row) =>
        insertRow(
          db,
          'CustomersVendors',
          baseColumns.CustomersVendors as unknown as string[],
          row as unknown as Record<string, unknown>
        )
      );
      data.orders.forEach((row) => {
        insertRow(db, 'Orders', baseColumns.Orders as unknown as string[], {
          ...(row as unknown as Record<string, unknown>),
          customerId: normalizeCustomerFk(row.customerId),
        });
        row.items.forEach((item, index) =>
          insertRow(
            db,
            'OrderItems',
            ['orderId', 'itemIndex', 'detailsId', 'productName', 'productUniqueId', 'category', 'quantity', 'unitPrice', 'discount', 'totalPrice'],
            { ...item, orderId: row.id, itemIndex: index }
          )
        );
        (row.stockMovementIds ?? []).forEach((stockMovementId, index) =>
          insertRow(db, 'OrderStockMovements', ['orderId', 'rowIndex', 'stockMovementId'], {
            orderId: row.id,
            rowIndex: index,
            stockMovementId,
          })
        );
      });
      data.payments.forEach((row) => {
        insertRow(db, 'Payments', baseColumns.Payments as unknown as string[], {
          ...(row as unknown as Record<string, unknown>),
          customerId: normalizeCustomerFk(row.customerId),
        });
        (row.allocations ?? []).forEach((allocation, index) =>
          insertRow(db, 'PaymentAllocations', ['paymentId', 'rowIndex', 'invoiceId', 'amount'], {
            paymentId: row.id,
            rowIndex: index,
            ...allocation,
          })
        );
      });
      data.expenses.forEach((row) =>
        insertRow(db, 'Expenses', baseColumns.Expenses as unknown as string[], {
          ...(row as unknown as Record<string, unknown>),
          batchId: row.batchId && String(row.batchId).trim() ? String(row.batchId).trim() : null,
        })
      );

      (data.stockMovements ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row as unknown as Record<string, unknown>);
        insertRow(db, 'StockMovements', baseColumns.StockMovements as unknown as string[], {
          ...clean,
          id: row.id,
          rawJson: JSON.stringify(clean),
        });
      });

      (data.targetProduction ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row as unknown as Record<string, unknown>);
        insertRow(db, 'TargetProduction', baseColumns.TargetProduction as unknown as string[], {
          ...clean,
          id: row.id,
          rawJson: JSON.stringify(clean),
        });
      });

      (data.staff ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row as unknown as Record<string, unknown>);
        insertRow(db, 'Staff', baseColumns.Staff as unknown as string[], {
          ...clean,
          id: row.id,
          surname: row.surname ?? '',
          firstName: row.firstName ?? '',
          otherName: row.otherName ?? '',
          gender: row.gender ?? '',
          maritalStatus: row.maritalStatus ?? '',
          phone: row.phone ?? '',
          mobile: row.mobile ?? '',
          address: row.address ?? '',
          rawJson: JSON.stringify(clean),
        });
      });

      (data.lookups ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row);
        insertRow(db, 'Lookups', baseColumns.Lookups as unknown as string[], {
          id: row.id,
          dataJson: JSON.stringify(clean),
        });
      });

      (data.farmConfig ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row);
        insertRow(db, 'FarmConfig', baseColumns.FarmConfig as unknown as string[], {
          id: row.id,
          dataJson: JSON.stringify(clean),
        });
      });

      (data.summaries ?? []).forEach((row) => {
        const clean = stripDocEnvelope(row);
        insertRow(db, 'Summaries', baseColumns.Summaries as unknown as string[], {
          id: row.id,
          dataJson: JSON.stringify(clean),
        });
      });

      collectWorkbookImages(data).forEach((img) => {
        insertRow(db, 'Images', baseColumns.Images as unknown as string[], {
          ...img,
        });
      });

      db.run('PRAGMA foreign_keys = ON;');
    }
    return db.export();
  } finally {
    db.close();
  }
}

function describeForeignKeyViolations(db: SqlDatabase, fkRows: SqlValue[][]): string {
  const details = fkRows.slice(0, 5).map(([tableVal, rowIdVal, parentVal]) => {
    const table = String(tableVal);
    const parent = String(parentVal);
    const rowId = Number(rowIdVal);
    let label = `rowid ${rowId}`;
    try {
      if (/^[A-Za-z0-9_]+$/.test(table) && Number.isFinite(rowId)) {
        const res = db.exec(`SELECT * FROM "${table}" WHERE rowid = ${rowId}`)[0];
        if (res && res.values[0]) {
          const row = Object.fromEntries(res.columns.map((c, i) => [c, res.values[0][i]]));
          const idHint = row.batchId || row.purchaseId || row.paymentId || row.expenseId || row.id || row.dailyRecordId || row.orderId;
          if (idHint !== undefined && idHint !== null && idHint !== '') {
            label = `ID "${String(idHint)}"`;
          }
        }
      }
    } catch {
      // Keep fallback rowid label
    }
    return `${table} (${label}) -> missing ${parent}`;
  });
  const suffix = fkRows.length > 5 ? ` (+${fkRows.length - 5} more)` : '';
  return `The database has broken parent/child ID links: ${details.join('; ')}${suffix}. Fix those IDs and try again.`;
}

function stripNullFields<T extends Record<string, unknown>>(obj: T, keys: string[]): T {
  const next = { ...obj };
  for (const key of keys) {
    if (next[key] === null) delete next[key];
  }
  return next;
}

function parseJsonObjectRow(row: Record<string, unknown>, jsonField: string, contextLabel: string): Record<string, unknown> {
  const raw = row[jsonField];
  const base = raw !== undefined && raw !== null && String(raw).trim() !== ''
    ? jsonValue<Record<string, unknown>>(raw, contextLabel, {})
    : {};
  const merged: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(row)) {
    if (k === jsonField) continue;
    merged[k] = v;
  }
  delete merged.tenantId;
  return merged;
}

export async function readDatabase(file: ArrayBuffer): Promise<SheetRows> {
  const SQL = await getSql();
  const db = new SQL.Database(new Uint8Array(file));
  try {
    const integrity = db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0];
    if (integrity !== 'ok') {
      throw new Error('The selected file is not a valid SQLite database or it is damaged.');
    }
    const tables = new Set(sqlTableRows(db, 'sqlite_master').map((row) => String(row.name)));
    const required = [
      'Batches',
      'DailyRecords',
      'DailyEggProduction',
      'EggCollections',
      'MortalityLogs',
      'BodyWeightSamples',
      'FeedUsage',
      'MedicationUsage',
      'Products',
      'CustomersVendors',
      'Orders',
      'OrderItems',
      'OrderStockMovements',
      'Payments',
      'PaymentAllocations',
      'Expenses',
    ];
    const missing = required.filter((table) => !tables.has(table));
    if (missing.length) {
      throw new Error(`This .db file is missing required Farm Book tables: ${missing.join(', ')}. Start from the Farm Book template.`);
    }
    const fkErrors = db.exec('PRAGMA foreign_key_check');
    if (fkErrors.length && fkErrors[0]?.values?.length) {
      throw new Error(describeForeignKeyViolations(db, fkErrors[0].values));
    }

    const rows = blankRows();

    // Read Images first so missing base64 fields on Staff / FarmConfig can be restored seamlessly.
    const imageDataUrlByKey = new Map<string, string>();
    if (tables.has('Images')) {
      rows.Images = sqlTableRows(db, 'Images').map((row) => {
        const mimeType = row.mimeType ? String(row.mimeType) : 'image/png';
        let dataUrl = row.dataUrl ? String(row.dataUrl).trim() : '';
        if (!dataUrl && row.imageBlob instanceof Uint8Array && row.imageBlob.length > 0) {
          dataUrl = `data:${mimeType};base64,${uint8ArrayToBase64(row.imageBlob)}`;
        }
        const collectionName = row.collectionName ? String(row.collectionName) : '';
        const docId = row.docId ? String(row.docId) : '';
        const fieldPath = row.fieldPath ? String(row.fieldPath) : '';
        if (collectionName && docId && fieldPath && dataUrl) {
          imageDataUrlByKey.set(`${collectionName}/${docId}:${fieldPath}`, dataUrl);
        }
        if (row.id && dataUrl && !imageDataUrlByKey.has(String(row.id))) {
          imageDataUrlByKey.set(String(row.id), dataUrl);
        }
        return {
          ...row,
          mimeType,
          dataUrl,
        };
      });
    }

    rows.Batches = sqlTableRows(db, 'Batches');
    const eggs = new Map(sqlTableRows(db, 'DailyEggProduction').map((row) => [String(row.dailyRecordId), row]));
    const related = (table: string) => sqlTableRows(db, table);
    const group = (items: Record<string, unknown>[], parentKey: string) => {
      const result = new Map<string, Record<string, unknown>[]>();
      items.forEach((item) => {
        const key = String(item[parentKey]);
        result.set(key, [...(result.get(key) ?? []), item]);
      });
      return result;
    };
    const collections = group(related('EggCollections'), 'dailyRecordId');
    const mortality = group(related('MortalityLogs'), 'dailyRecordId');
    const weights = group(related('BodyWeightSamples'), 'dailyRecordId');
    const feed = group(related('FeedUsage'), 'dailyRecordId');
    const medication = group(related('MedicationUsage'), 'dailyRecordId');
    rows.DailyRecords = sqlTableRows(db, 'DailyRecords').map((row) => {
      const id = String(row.id);
      const egg = eggs.get(id);
      const cleanEgg = egg
        ? stripNullFields(
            Object.fromEntries(Object.entries(egg).filter(([key]) => key !== 'dailyRecordId')),
            ['eggId']
          )
        : null;
      return {
        ...row,
        eggProduction: cleanEgg,
        eggCollections: (collections.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) =>
          stripNullFields(item, ['eggWeight', 'recordedBy', 'recordedByUid', 'recordedAt'])
        ),
        mortalityLogs: (mortality.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) =>
          stripNullFields(item, ['recordedBy', 'recordedAt'])
        ),
        bodyWeightSamples: (weights.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) => item),
        feedUsage: [...(feed.get(id) ?? [])]
          .sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex))
          .map(({ dailyRecordId: _parent, rowIndex: _index, ...item }) => stripNullFields(item, ['feedId'])),
        medicationUsage: [...(medication.get(id) ?? [])]
          .sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex))
          .map(({ dailyRecordId: _parent, rowIndex: _index, ...item }) => stripNullFields(item, ['medicationId'])),
      };
    });
    rows.Products = sqlTableRows(db, 'Products');
    rows.CustomersVendors = sqlTableRows(db, 'CustomersVendors');
    const orderItems = group(sqlTableRows(db, 'OrderItems'), 'orderId');
    const movementIds = group(sqlTableRows(db, 'OrderStockMovements'), 'orderId');
    rows.Orders = sqlTableRows(db, 'Orders').map((row) => {
      const id = String(row.id);
      return {
        ...row,
        items: [...(orderItems.get(id) ?? [])]
          .sort((a, b) => Number(a.itemIndex) - Number(b.itemIndex))
          .map(({ orderId: _parent, itemIndex: _index, ...item }) => stripNullFields(item, ['detailsId'])),
        stockMovementIds: [...(movementIds.get(id) ?? [])]
          .sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex))
          .map((item) => item.stockMovementId),
      };
    });
    const allocations = group(sqlTableRows(db, 'PaymentAllocations'), 'paymentId');
    rows.Payments = sqlTableRows(db, 'Payments').map((row) => {
      const id = String(row.id);
      return {
        ...row,
        allocations: [...(allocations.get(id) ?? [])]
          .sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex))
          .map(({ paymentId: _parent, rowIndex: _index, ...item }) => item),
      };
    });
    rows.Expenses = sqlTableRows(db, 'Expenses');
    rows.FeedStockAdjustments = tables.has('FeedStockAdjustments')
      ? sqlTableRows(db, 'FeedStockAdjustments')
      : [];

    if (tables.has('StockMovements')) {
      rows.StockMovements = sqlTableRows(db, 'StockMovements').map((row, index) =>
        stripNullFields(
          parseJsonObjectRow(row, 'rawJson', `StockMovements row ${index + 2} rawJson`),
          ['sourceOrderId', 'sourceItemIndex', 'reversalOf']
        )
      );
    }

    if (tables.has('TargetProduction')) {
      rows.TargetProduction = sqlTableRows(db, 'TargetProduction').map((row, index) =>
        parseJsonObjectRow(row, 'rawJson', `TargetProduction row ${index + 2} rawJson`)
      );
    }

    if (tables.has('Staff')) {
      rows.Staff = sqlTableRows(db, 'Staff').map((row, index) => {
        const merged = stripNullFields(
          parseJsonObjectRow(row, 'rawJson', `Staff row ${index + 2} rawJson`),
          [
            'employeeNumber',
            'email',
            'department',
            'assignedUnit',
            'positionName',
            'employmentStatus',
            'accountRole',
            'inviteStatus',
            'photoBase64',
          ]
        );
        if ('accountActive' in row) {
          if (row.accountActive === null || row.accountActive === undefined || row.accountActive === '') {
            if (!('accountActive' in merged)) delete merged.accountActive;
          } else {
            merged.accountActive = Boolean(Number(row.accountActive));
          }
        }
        const docId = merged.id ? String(merged.id) : '';
        const currentPhoto = typeof merged.photoBase64 === 'string' ? merged.photoBase64.trim() : '';
        if (!currentPhoto && docId) {
          const restoredPhoto = imageDataUrlByKey.get(`staff/${docId}:photoBase64`);
          if (restoredPhoto) merged.photoBase64 = restoredPhoto;
        }
        return merged;
      });
    }

    if (tables.has('Lookups')) {
      rows.Lookups = sqlTableRows(db, 'Lookups').map((row, index) =>
        parseJsonObjectRow(row, 'dataJson', `Lookups row ${index + 2} dataJson`)
      );
    }

    if (tables.has('FarmConfig')) {
      rows.FarmConfig = sqlTableRows(db, 'FarmConfig').map((row, index) => {
        const merged = parseJsonObjectRow(row, 'dataJson', `FarmConfig row ${index + 2} dataJson`);
        if (String(merged.id) === 'info') {
          const currentLogo = typeof merged.logoBase64 === 'string' ? merged.logoBase64.trim() : '';
          if (!currentLogo) {
            const restoredLogo = imageDataUrlByKey.get('farmConfig/info:logoBase64');
            if (restoredLogo) merged.logoBase64 = restoredLogo;
          }
        }
        return merged;
      });
    }

    if (tables.has('Summaries')) {
      rows.Summaries = sqlTableRows(db, 'Summaries').map((row, index) =>
        parseJsonObjectRow(row, 'dataJson', `Summaries row ${index + 2} dataJson`)
      );
    }

    if (!SHEET_NAMES.some((name) => rows[name].length > 0)) {
      throw new Error('The selected database contains no farm data rows.');
    }
    return rows;
  } finally {
    db.close();
  }
}

export function text(value: unknown, field: string, required = false): string {
  const result = value == null ? '' : String(value).trim();
  if (required && !result) throw new Error(`Missing required field: ${field}.`);
  return result;
}

export function numeric(value: unknown, field: string, fallback = 0): number {
  if (value === '' || value === null || value === undefined) return fallback;
  const result = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(result)) throw new Error(`Invalid number in ${field}: ${String(value)}.`);
  return result;
}

export function optionalNumeric(value: unknown, field: string): number | null {
  return value === '' || value === null || value === undefined ? null : numeric(value, field);
}

export function booleanValue(value: unknown, field: string, fallback = true): boolean {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).toLowerCase().trim();
  if (['true', '1', 'yes', 'active'].includes(normalized)) return true;
  if (['false', '0', 'no', 'inactive'].includes(normalized)) return false;
  throw new Error(`Invalid yes/no value in ${field}: ${String(value)}.`);
}

export function dateValue(value: unknown, field: string, required = true): string {
  if (value === '' || value == null) {
    if (required) throw new Error(`Missing required date: ${field}.`);
    return '';
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  if (typeof value === 'number') {
    throw new Error(`Invalid date in ${field}: use YYYY-MM-DD text in the SQLite database.`);
  }
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date in ${field}: ${raw}. Use YYYY-MM-DD.`);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

export function jsonValue<T>(value: unknown, field: string, fallback: T): T {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    throw new Error(`Invalid JSON in ${field}.`);
  }
}

export function sequence<T>(items: T[], getId: (item: T) => number): number {
  return Math.max(0, ...items.map(getId).filter(Number.isFinite)) + 1;
}

export function assertValidDocId(docId: string, label: string): string {
  if (docId.includes('/')) {
    throw new Error(`${label} cannot contain "/".`);
  }
  return docId;
}

export function batchDocumentId(
  row: Record<string, unknown>,
  batchIndex: number,
  usedRegistrationIds: Set<number>
) {
  let registrationId = numeric(row.registrationId, `Batches row ${batchIndex} registrationId`);
  if (registrationId <= 0) registrationId = Math.max(0, ...usedRegistrationIds) + 1;
  const receivedDate = dateValue(row.receivedDate, `Batches row ${batchIndex} receivedDate`);
  const buildingName = text(row.buildingName, `Batches row ${batchIndex} buildingName`, true);
  const batchId =
    text(row.batchId, `Batches row ${batchIndex} batchId`) ||
    `${receivedDate.replace(/-/g, '')}-${String(registrationId).padStart(3, '0')}-${buildingName}`;
  assertValidDocId(batchId, `Batches row ${batchIndex} batchId`);
  return { registrationId, receivedDate, buildingName, batchId };
}

export function normalizeDaily(
  row: Record<string, unknown>,
  index: number
): Omit<DailyRecord, 'id' | 'dailyRecordId'> & { id: string; dailyRecordId?: number } {
  const field = (name: string) => `DailyRecords row ${index} ${name}`;
  const rawEgg = jsonValue<EggProduction | null>(row.eggProduction, field('eggProduction'), null);
  const eggProduction = rawEgg
    ? {
        ...(rawEgg.eggId !== undefined && rawEgg.eggId !== null ? { eggId: Number(rawEgg.eggId) } : {}),
        cratesProduced: Number(rawEgg.cratesProduced) || 0,
        piecesProduced: Number(rawEgg.piecesProduced) || 0,
        crackedProduced: Number(rawEgg.crackedProduced) || 0,
        damagedProduced:
          rawEgg.damagedProduced === undefined || rawEgg.damagedProduced === null
            ? null
            : Number(rawEgg.damagedProduced),
        eggWeight:
          rawEgg.eggWeight === undefined || rawEgg.eggWeight === null
            ? null
            : Number(rawEgg.eggWeight),
      }
    : null;

  return {
    id: text(row.id, field('id')),
    dailyRecordId: numeric(row.dailyRecordId, field('dailyRecordId')) || undefined,
    batchId: text(row.batchId, field('batchId'), true),
    unitId: text(row.unitId, field('unitId')) || undefined,
    unitName: text(row.unitName, field('unitName')) || undefined,
    recordDate: dateValue(row.recordDate, field('recordDate')),
    reconciliation: numeric(row.reconciliation, field('reconciliation')),
    actualFlockCount: numeric(row.actualFlockCount, field('actualFlockCount')),
    mortality: numeric(row.mortality, field('mortality')),
    culled: numeric(row.culled, field('culled')),
    sold: numeric(row.sold, field('sold')),
    lab: numeric(row.lab, field('lab')),
    waterIntakeLiters: numeric(row.waterIntakeLiters, field('waterIntakeLiters')),
    temperatureC: numeric(row.temperatureC, field('temperatureC')),
    humidity: numeric(row.humidity, field('humidity')),
    bodyWeightG: optionalNumeric(row.bodyWeightG, field('bodyWeightG')),
    dayLengthMin: numeric(row.dayLengthMin, field('dayLengthMin')),
    notes: text(row.notes, field('notes')),
    eggProduction,
    eggCollections: jsonValue(row.eggCollections, field('eggCollections'), []),
    mortalityLogs: jsonValue(row.mortalityLogs, field('mortalityLogs'), []),
    bodyWeightSamples: jsonValue(row.bodyWeightSamples, field('bodyWeightSamples'), []),
    bodyWeightUnit: text(row.bodyWeightUnit, field('bodyWeightUnit')) === 'kg' ? 'kg' : 'g',
    feedUsage: jsonValue(row.feedUsage, field('feedUsage'), []),
    medicationUsage: jsonValue(row.medicationUsage, field('medicationUsage'), []),
    approvalStatus: text(row.approvalStatus, field('approvalStatus')) === 'pending' ? 'pending' : 'approved',
    approvedBy: text(row.approvedBy, field('approvedBy')) || undefined,
    approvedAt: text(row.approvedAt, field('approvedAt')) || undefined,
    recordedBy: text(row.recordedBy, field('recordedBy')),
    recordedByUid: text(row.recordedByUid, field('recordedByUid')),
  };
}

export function computeWorkbookCounts(
  parsed: SheetRows,
  data: FarmWorkbookData
): Record<SheetName, { add: number; update: number }> {
  const counts: Record<SheetName, { add: number; update: number }> = {
    Batches: { add: 0, update: 0 },
    DailyRecords: { add: 0, update: 0 },
    Products: { add: 0, update: 0 },
    CustomersVendors: { add: 0, update: 0 },
    Orders: { add: 0, update: 0 },
    Payments: { add: 0, update: 0 },
    Expenses: { add: 0, update: 0 },
    FeedStockAdjustments: { add: 0, update: 0 },
    StockMovements: { add: 0, update: 0 },
    TargetProduction: { add: 0, update: 0 },
    Staff: { add: 0, update: 0 },
    Lookups: { add: 0, update: 0 },
    FarmConfig: { add: 0, update: 0 },
    Summaries: { add: 0, update: 0 },
    Images: { add: 0, update: 0 },
  };

  const countWithMatcher = <T>(
    sheet: SheetName,
    rows: Record<string, unknown>[],
    existing: T[],
    dedupeKey: (row: Record<string, unknown>, index: number) => string,
    matches: (candidate: T, row: Record<string, unknown>) => boolean
  ) => {
    const seen = new Set<string>();
    const result = { add: 0, update: 0 };
    rows.forEach((row, index) => {
      const key = dedupeKey(row, index) || `new-row-${index}`;
      if (seen.has(key)) throw new Error(`${sheet} contains duplicate key "${key}".`);
      seen.add(key);
      if (existing.some((candidate) => matches(candidate, row))) result.update += 1;
      else result.add += 1;
    });
    counts[sheet] = result;
  };

  countWithMatcher(
    'Batches',
    parsed.Batches,
    data.batches,
    (row) => text(row.batchId, 'batchId') || text(row.id, 'batch id'),
    (b, row) => b.batchId === text(row.batchId, 'batchId') || (Boolean(text(row.id, 'id')) && b.id === text(row.id, 'id'))
  );
  countWithMatcher(
    'DailyRecords',
    parsed.DailyRecords,
    data.daily,
    (row) => `${text(row.batchId, 'batchId')}|${dateValue(row.recordDate, 'recordDate')}`,
    (d, row) => {
      const rowId = text(row.id, 'id');
      return (Boolean(rowId) && d.id === rowId) || (d.batchId === text(row.batchId, 'batchId') && d.recordDate === dateValue(row.recordDate, 'recordDate'));
    }
  );
  countWithMatcher(
    'Products',
    parsed.Products,
    data.products,
    (row) => text(row.productId, 'productId') || text(row.id, 'product id'),
    (p, row) => {
      const rowId = text(row.id, 'id');
      const pid = numeric(row.productId, 'productId');
      return (Boolean(rowId) && p.id === rowId) || (pid > 0 && p.productId === pid);
    }
  );
  countWithMatcher(
    'CustomersVendors',
    parsed.CustomersVendors,
    data.customers,
    (row) => text(row.customerId, 'customerId') || text(row.id, 'customer id'),
    (c, row) => {
      const rowId = text(row.id, 'id');
      const cid = numeric(row.customerId, 'customerId');
      return (Boolean(rowId) && c.id === rowId) || (cid > 0 && c.customerId === cid);
    }
  );
  countWithMatcher(
    'Orders',
    parsed.Orders,
    data.orders,
    (row) => text(row.purchaseId, 'purchaseId') || text(row.invoiceId, 'invoiceId') || text(row.id, 'order id'),
    (o, row) => {
      const rowId = text(row.id, 'id');
      const purchaseId = numeric(row.purchaseId, 'purchaseId');
      const invoiceId = text(row.invoiceId, 'invoiceId');
      return (
        (Boolean(rowId) && o.id === rowId) ||
        (purchaseId > 0 && o.purchaseId === purchaseId) ||
        (Boolean(invoiceId) && o.invoiceId === invoiceId)
      );
    }
  );
  countWithMatcher(
    'Payments',
    parsed.Payments,
    data.payments,
    (row) => text(row.paymentId, 'paymentId') || text(row.id, 'payment id'),
    (p, row) => {
      const rowId = text(row.id, 'id');
      const pid = numeric(row.paymentId, 'paymentId');
      return (Boolean(rowId) && p.id === rowId) || (pid > 0 && p.paymentId === pid);
    }
  );
  countWithMatcher(
    'Expenses',
    parsed.Expenses,
    data.expenses,
    (row) => text(row.expenseId, 'expenseId') || text(row.id, 'expense id'),
    (e, row) => {
      const rowId = text(row.id, 'id');
      const eid = numeric(row.expenseId, 'expenseId');
      return (Boolean(rowId) && e.id === rowId) || (eid > 0 && e.expenseId === eid);
    }
  );
  countWithMatcher(
    'FeedStockAdjustments',
    parsed.FeedStockAdjustments,
    data.adjustments,
    (row) => text(row.id, 'adjustment id'),
    (a, row) => a.id === text(row.id, 'adjustment id')
  );
  countWithMatcher(
    'StockMovements',
    parsed.StockMovements,
    data.stockMovements ?? [],
    (row) => text(row.id, 'stockMovement id'),
    (m, row) => m.id === text(row.id, 'stockMovement id')
  );
  countWithMatcher(
    'TargetProduction',
    parsed.TargetProduction,
    data.targetProduction ?? [],
    (row) => text(row.week, 'week') || text(row.id, 'target id'),
    (t, row) => {
      const rowId = text(row.id, 'id');
      const wk = numeric(row.week, 'week');
      return (Boolean(rowId) && t.id === rowId) || (wk > 0 && t.week === wk);
    }
  );
  countWithMatcher(
    'Staff',
    parsed.Staff,
    data.staff ?? [],
    (row) => text(row.id, 'staff doc id') || text(row.staffId, 'staffId'),
    (s, row) => {
      const rowId = text(row.id, 'id');
      const sid = numeric(row.staffId, 'staffId');
      return (Boolean(rowId) && s.id === rowId) || (sid > 0 && s.staffId === sid);
    }
  );
  countWithMatcher(
    'Lookups',
    parsed.Lookups,
    data.lookups ?? [],
    (row) => text(row.id, 'lookup id'),
    (l, row) => l.id === text(row.id, 'lookup id')
  );
  countWithMatcher(
    'FarmConfig',
    parsed.FarmConfig,
    data.farmConfig ?? [],
    (row) => text(row.id, 'farmConfig id'),
    (c, row) => c.id === text(row.id, 'farmConfig id')
  );
  countWithMatcher(
    'Summaries',
    parsed.Summaries,
    data.summaries ?? [],
    (row) => text(row.id, 'summary id'),
    (s, row) => s.id === text(row.id, 'summary id')
  );

  const existingImages = collectWorkbookImages(data);
  countWithMatcher(
    'Images',
    parsed.Images,
    existingImages,
    (row) => text(row.id, 'image id'),
    (img, row) => img.id === text(row.id, 'image id')
  );

  return counts;
}

export function normalizePaymentType(raw: unknown, field: string): Payment['paymentType'] {
  const val = text(raw, field).toLowerCase();
  if (!val) return undefined;
  if (val === 'receipt' || val === 'refund') return val;
  throw new Error(`${field}: paymentType must be receipt or refund.`);
}

export function normalizePartyType(raw: unknown, field: string): 'customer' | 'supplier' | undefined {
  const val = text(raw, field).toLowerCase();
  if (!val) return undefined;
  if (val === 'customer' || val === 'supplier') return val;
  throw new Error(`${field}: partyType must be customer or supplier.`);
}

const VALID_MOVEMENT_TYPES = new Set(['purchase', 'sale', 'usage', 'return', 'adjustment', 'waste', 'reversal']);

export function validateWorkbookBeforeImport(preview: SheetRows, current: FarmWorkbookData): void {
  preview.FarmConfig.forEach((row, index) => {
    const prefix = `FarmConfig row ${index + 2}`;
    const docId = text(row.id, `${prefix} id`, true);
    assertValidDocId(docId, `${prefix} id`);
    if (docId === 'settings') {
      if (row.eggsPerCrate !== undefined && row.eggsPerCrate !== null && numeric(row.eggsPerCrate, `${prefix} eggsPerCrate`) <= 0) {
        throw new Error(`${prefix}: eggsPerCrate must be greater than zero.`);
      }
      if (row.kgPerFeedBag !== undefined && row.kgPerFeedBag !== null && numeric(row.kgPerFeedBag, `${prefix} kgPerFeedBag`) <= 0) {
        throw new Error(`${prefix}: kgPerFeedBag must be greater than zero.`);
      }
    }
    if (docId === 'structure' && row.items !== undefined && !Array.isArray(row.items)) {
      throw new Error(`${prefix}: structure.items must be an array.`);
    }
  });

  preview.Lookups.forEach((row, index) => {
    const prefix = `Lookups row ${index + 2}`;
    const docId = text(row.id, `${prefix} id`, true);
    assertValidDocId(docId, `${prefix} id`);
    if (row.items !== undefined && !Array.isArray(row.items)) {
      throw new Error(`${prefix}: items must be an array.`);
    }
  });

  const targetWeeks = new Set<number>();
  preview.TargetProduction.forEach((row, index) => {
    const prefix = `TargetProduction row ${index + 2}`;
    const rawId = text(row.id, `${prefix} id`);
    if (rawId) assertValidDocId(rawId, `${prefix} id`);
    const week = numeric(row.week, `${prefix} week`);
    if (!Number.isInteger(week) || week < 1) {
      throw new Error(`${prefix}: week must be a positive whole number.`);
    }
    if (targetWeeks.has(week)) {
      throw new Error(`${prefix}: duplicate target week ${week}.`);
    }
    targetWeeks.add(week);
    [
      'hdp',
      'cdp',
      'feedIntakeMin',
      'feedIntakeMax',
      'bodyWeightMin',
      'bodyWeightMax',
      'eggWeight',
      'fccrEgg',
      'fcrWeight',
      'mortalityTarget',
    ].forEach((field) => {
      if (row[field] !== undefined && row[field] !== null && numeric(row[field], `${prefix} ${field}`) < 0) {
        throw new Error(`${prefix}: ${field} cannot be negative.`);
      }
    });
  });

  const batchKeys = new Set(current.batches.map((batch) => batch.batchId));
  const registrationKeys = new Set(current.batches.map((batch) => batch.registrationId));

  for (const [index, row] of preview.Batches.entries()) {
    const rowNum = index + 2;
    const identity = batchDocumentId(row, rowNum, registrationKeys);
    if (numeric(row.quantityReceived, `Batches row ${rowNum} quantityReceived`) <= 0) {
      throw new Error(`Batches row ${rowNum}: quantityReceived must be greater than zero.`);
    }
    text(row.breed, `Batches row ${rowNum} breed`, true);
    text(row.birdType, `Batches row ${rowNum} birdType`, true);
    dateValue(row.closedDate, `Batches row ${rowNum} closedDate`, false);
    if (batchKeys.has(identity.batchId) && !current.batches.some((batch) => batch.batchId === identity.batchId)) {
      throw new Error(`Batches row ${rowNum}: generated batch ID ${identity.batchId} already exists.`);
    }
    batchKeys.add(identity.batchId);
    registrationKeys.add(identity.registrationId);
  }

  for (const [index, row] of preview.Products.entries()) {
    const rowNum = index + 2;
    const rawId = text(row.id, `Products row ${rowNum} id`);
    if (rawId) assertValidDocId(rawId, `Products row ${rowNum} id`);
    text(row.productName, `Products row ${rowNum} productName`, true);
    text(row.category, `Products row ${rowNum} category`, true);
    ['standardCost', 'listPrice', 'reorderLevel', 'targetLevel'].forEach((key) => {
      if (numeric(row[key], `Products row ${rowNum} ${key}`) < 0) {
        throw new Error(`Products row ${rowNum}: ${key} cannot be negative.`);
      }
    });
  }

  const customerKeys = new Set(current.customers.map((customer) => customer.customerId));
  let plannedCustomerSerial = sequence(current.customers, (c) => c.customerId);
  preview.CustomersVendors.forEach((row, index) => {
    const rowNum = index + 2;
    const rawId = text(row.id, `CustomersVendors row ${rowNum} id`);
    if (rawId) assertValidDocId(rawId, `CustomersVendors row ${rowNum} id`);
    text(row.companyName, `CustomersVendors row ${rowNum} companyName`, true);
    const pt = text(row.partyType, `CustomersVendors row ${rowNum} partyType`);
    if (pt && !['customer', 'supplier', 'both'].includes(pt)) {
      throw new Error(`CustomersVendors row ${rowNum}: partyType must be customer, supplier or both.`);
    }
    const id = numeric(row.customerId, `CustomersVendors row ${rowNum} customerId`) || plannedCustomerSerial++;
    customerKeys.add(id);
  });

  for (const [index, row] of preview.DailyRecords.entries()) {
    const rowNum = index + 2;
    const daily = normalizeDaily(row, rowNum);
    if (daily.id) assertValidDocId(daily.id, `DailyRecords row ${rowNum} id`);
    if (!batchKeys.has(daily.batchId)) {
      throw new Error(`DailyRecords row ${rowNum}: batch ${daily.batchId} is missing from current data and the workbook.`);
    }
    if ([daily.mortality, daily.culled, daily.sold, daily.lab].some((value) => value < 0)) {
      throw new Error(`DailyRecords row ${rowNum}: loss and sale counts cannot be negative.`);
    }
  }

  const plannedOrders = current.orders.map((o) => ({ ...o }));
  let plannedOrderSerial = sequence(current.orders, (o) => o.purchaseId);
  for (const [index, row] of preview.Orders.entries()) {
    const rowNum = index + 2;
    const rawId = text(row.id, `Orders row ${rowNum} id`);
    if (rawId) assertValidDocId(rawId, `Orders row ${rowNum} id`);
    const type = text(row.orderType, `Orders row ${rowNum} orderType`, true) as Order['orderType'];
    if (!['Sale', 'Purchase', 'Return', 'Other'].includes(type)) {
      throw new Error(`Orders row ${rowNum}: invalid orderType.`);
    }
    const status = text(row.status, `Orders row ${rowNum} status`);
    if (status && !['Draft', 'Posted', 'Partially Paid', 'Paid', 'Cancelled'].includes(status)) {
      throw new Error(`Orders row ${rowNum}: invalid status "${status}".`);
    }
    normalizePartyType(row.partyType, `Orders row ${rowNum} partyType`);
    const recordDate = dateValue(row.recordDate, `Orders row ${rowNum} recordDate`);
    const dueDate = dateValue(row.dueDate, `Orders row ${rowNum} dueDate`, false) || null;
    const rawCust = optionalNumeric(row.customerId, `Orders row ${rowNum} customerId`);
    const linkedCustomer = rawCust === 0 && !customerKeys.has(0) ? null : rawCust;
    if (linkedCustomer !== null && !customerKeys.has(linkedCustomer)) {
      throw new Error(`Orders row ${rowNum}: customerId ${linkedCustomer} does not exist in current data or the workbook.`);
    }
    const items: OrderItem[] = jsonValue<Record<string, unknown>[]>(row.items, `Orders row ${rowNum} items`, []).map(
      (item) => ({
        ...(optionalNumeric(item.detailsId, 'detailsId') !== null ? { detailsId: Number(item.detailsId) } : {}),
        productName: text(item.productName, 'productName', true),
        productUniqueId: text(item.productUniqueId, 'productUniqueId'),
        category: text(item.category, 'category', true),
        quantity: numeric(item.quantity, 'quantity'),
        unitPrice: numeric(item.unitPrice, 'unitPrice'),
        discount: numeric(item.discount, 'discount'),
        totalPrice: numeric(item.totalPrice, 'totalPrice'),
      })
    );
    const purchaseId = numeric(row.purchaseId, `Orders row ${rowNum} purchaseId`) || plannedOrderSerial++;
    const resolvedTotal = numeric(row.totalAmount, `Orders row ${rowNum} totalAmount`) || items.reduce((sum, item) => sum + item.totalPrice, 0);
    const issues = validateOrderItems(items, type, resolvedTotal);
    if (issues.length) {
      throw new Error(`Orders row ${rowNum}: ${issues.map((issue) => issue.message).join(' ')}`);
    }
    const existingIdx = plannedOrders.findIndex(
      (item) =>
        (rawId && item.id === rawId) ||
        item.purchaseId === purchaseId ||
        (Boolean(text(row.invoiceId, 'invoiceId')) && item.invoiceId === text(row.invoiceId, 'invoiceId'))
    );
    const plannedOrder: Order = {
      id: existingIdx >= 0 ? plannedOrders[existingIdx].id : rawId || String(purchaseId),
      purchaseId,
      recordDate,
      orderType: type,
      customerId: linkedCustomer,
      partyType: normalizePartyType(row.partyType, 'partyType') ?? (type === 'Purchase' ? 'supplier' : 'customer'),
      status: (status || 'Posted') as Order['status'],
      dueDate,
      deliveredBy: text(row.deliveredBy, 'deliveredBy'),
      invoiceId: text(row.invoiceId, 'invoiceId') || formatTransactionReference(type, purchaseId),
      notes: text(row.notes, 'notes'),
      totalAmount: resolvedTotal,
      items,
    };
    if (existingIdx >= 0) plannedOrders[existingIdx] = plannedOrder;
    else plannedOrders.push(plannedOrder);
  }

  const plannedPayments = current.payments.map((p) => ({ ...p }));
  let plannedPaymentSerial = sequence(current.payments, (p) => p.paymentId);
  preview.Payments.forEach((row, index) => {
    const rowNum = index + 2;
    const rawId = text(row.id, `Payments row ${rowNum} id`);
    if (rawId) assertValidDocId(rawId, `Payments row ${rowNum} id`);
    const paymentDate = dateValue(row.paymentDate, `Payments row ${rowNum} paymentDate`);
    const amountPaid = numeric(row.amountPaid, `Payments row ${rowNum} amountPaid`);
    if (amountPaid <= 0) throw new Error(`Payments row ${rowNum}: amountPaid must be greater than zero.`);
    const paymentChannel = text(row.paymentChannel, `Payments row ${rowNum} paymentChannel`, true);
    const paymentType = normalizePaymentType(row.paymentType, `Payments row ${rowNum} paymentType`);
    const partyType = normalizePartyType(row.partyType, `Payments row ${rowNum} partyType`) ?? 'customer';
    const rawCust = optionalNumeric(row.customerId, `Payments row ${rowNum} customerId`);
    const linkedCustomer = rawCust === 0 && !customerKeys.has(0) ? null : rawCust;
    if (linkedCustomer !== null && !customerKeys.has(linkedCustomer)) {
      throw new Error(`Payments row ${rowNum}: customerId ${linkedCustomer} does not exist in current data or the workbook.`);
    }
    const paymentId = numeric(row.paymentId, `Payments row ${rowNum} paymentId`) || plannedPaymentSerial++;
    const allocations = jsonValue<NonNullable<Payment['allocations']>>(
      row.allocations,
      `Payments row ${rowNum} allocations`,
      []
    );
    const existingIdx = plannedPayments.findIndex(
      (item) => (rawId && item.id === rawId) || item.paymentId === paymentId
    );
    const docId = existingIdx >= 0 ? plannedPayments[existingIdx].id : rawId || String(paymentId);
    if (allocations.length > 0) {
      const allocationIssues = validatePaymentAllocations(
        amountPaid,
        allocations,
        plannedOrders,
        plannedPayments.filter((candidate) => candidate.id !== docId),
        { customerId: linkedCustomer, partyType }
      );
      if (allocationIssues.length > 0) {
        throw new Error(`Payments row ${rowNum}: ${allocationIssues.join(' ')}`);
      }
    }
    const plannedPayment: Payment = {
      id: docId,
      paymentId,
      customerId: linkedCustomer,
      paymentDate,
      amountPaid,
      paymentChannel,
      ...(paymentType ? { paymentType } : {}),
      purchaseId: optionalNumeric(row.purchaseId, 'purchaseId'),
      ...(allocations.length ? { allocations } : {}),
      partyType,
    };
    if (existingIdx >= 0) plannedPayments[existingIdx] = plannedPayment;
    else plannedPayments.push(plannedPayment);
  });

  preview.Expenses.forEach((row, index) => {
    const rowNum = index + 2;
    const rawId = text(row.id, `Expenses row ${rowNum} id`);
    if (rawId) assertValidDocId(rawId, `Expenses row ${rowNum} id`);
    dateValue(row.expenseDate, `Expenses row ${rowNum} expenseDate`);
    text(row.category, `Expenses row ${rowNum} category`, true);
    text(row.description, `Expenses row ${rowNum} description`, true);
    text(row.paymentChannel, `Expenses row ${rowNum} paymentChannel`, true);
    if (numeric(row.amount, `Expenses row ${rowNum} amount`) <= 0) {
      throw new Error(`Expenses row ${rowNum}: amount must be greater than zero.`);
    }
    const batchId = text(row.batchId, `Expenses row ${rowNum} batchId`);
    if (batchId && !batchKeys.has(batchId)) {
      throw new Error(`Expenses row ${rowNum}: batchId ${batchId} does not exist in current data or the workbook.`);
    }
  });

  preview.FeedStockAdjustments.forEach((row, index) => {
    const prefix = `FeedStockAdjustments row ${index + 2}`;
    const docId = text(row.id, `${prefix} id`, true);
    assertValidDocId(docId, `${prefix} id`);
    text(row.productUniqueId, `${prefix} productUniqueId`, true);
    text(row.productName, `${prefix} productName`, true);
    dateValue(row.adjustmentDate, `${prefix} adjustmentDate`);
    if (!['in', 'out'].includes(text(row.direction, `${prefix} direction`))) {
      throw new Error(`${prefix}: direction must be in or out.`);
    }
    if (numeric(row.quantity, `${prefix} quantity`) <= 0) {
      throw new Error(`${prefix}: quantity must be greater than zero.`);
    }
    if (numeric(row.unitCost, `${prefix} unitCost`) < 0) {
      throw new Error(`${prefix}: unitCost cannot be negative.`);
    }
  });

  preview.StockMovements.forEach((row, index) => {
    const prefix = `StockMovements row ${index + 2}`;
    const docId = text(row.id, `${prefix} id`, true);
    assertValidDocId(docId, `${prefix} id`);
    text(row.productName, `${prefix} productName`, true);
    text(row.unit, `${prefix} unit`, true);
    const movementType = text(row.movementType, `${prefix} movementType`, true);
    if (!VALID_MOVEMENT_TYPES.has(movementType)) {
      throw new Error(`${prefix}: invalid movementType "${movementType}".`);
    }
    dateValue(row.movementDate, `${prefix} movementDate`);
    const quantity = numeric(row.quantity, `${prefix} quantity`);
    if (quantity < 0) {
      throw new Error(`${prefix}: quantity cannot be negative.`);
    }
    if (numeric(row.unitCost, `${prefix} unitCost`) < 0) {
      throw new Error(`${prefix}: unitCost cannot be negative.`);
    }
  });

  preview.Staff.forEach((row, index) => {
    const prefix = `Staff row ${index + 2}`;
    const rawId = text(row.id, `${prefix} id`);
    if (rawId) assertValidDocId(rawId, `${prefix} id`);
    text(row.surname, `${prefix} surname`, true);
    dateValue(row.dateOfBirth, `${prefix} dateOfBirth`, false);
    dateValue(row.employmentDate, `${prefix} employmentDate`, false);
  });

  preview.Summaries.forEach((row, index) => {
    const prefix = `Summaries row ${index + 2}`;
    const docId = text(row.id, `${prefix} id`, true);
    assertValidDocId(docId, `${prefix} id`);
  });
}

export function resolveBatchAndDailyUnits(
  buildingName: string | undefined,
  explicitUnitId: string | undefined,
  structure: FarmUnit[] | undefined
): string | undefined {
  if (explicitUnitId && explicitUnitId.trim()) return explicitUnitId.trim();
  return resolveUnitIdForBuilding(buildingName, structure);
}
