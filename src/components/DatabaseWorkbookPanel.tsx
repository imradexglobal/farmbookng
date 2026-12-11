import { userFriendlyError } from '../utils/userFriendlyError';
import { useMemo, useState } from 'react';
import { Database, Download, FileUp } from 'lucide-react';
import initSqlJs from 'sql.js';
import type { Database as SqlDatabase, SqlJsStatic, SqlValue } from 'sql.js';
import sqliteWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import {
  getAllDailyRecords,
  getAllExpenses,
  getAllFeedStockAdjustments,
  getAllOrders,
  getAllPayments,
  getBatches,
  getCustomersVendors,
  getProducts,
  saveBatch,
  saveCustomerVendor,
  saveDailyRecord,
  saveExpense,
  saveFeedStockAdjustment,
  saveOrder,
  savePayment,
  saveProduct,
} from '../services/firestoreService';
import type { Batch, CustomerVendor, DailyRecord, FarmExpense, FeedStockAdjustment, Order, OrderItem, Payment, Product } from '../types/farm';
import { formatTransactionReference, validateOrderItems } from '../utils/transactionValidation';

const baseColumns = {
  Batches: ['id', 'registrationId', 'batchId', 'receivedDate', 'ageAtArrival', 'arrivalWeight', 'quantityReceived', 'breed', 'birdType', 'active', 'farmId', 'unitId', 'buildingName', 'hatchery', 'closedDate', 'closedBy', 'closureReason'],
  DailyRecords: ['id', 'dailyRecordId', 'batchId', 'unitId', 'unitName', 'recordDate', 'reconciliation', 'actualFlockCount', 'mortality', 'culled', 'sold', 'lab', 'waterIntakeLiters', 'temperatureC', 'humidity', 'bodyWeightG', 'dayLengthMin', 'notes', 'bodyWeightUnit', 'approvalStatus', 'approvedBy', 'approvedAt', 'recordedBy', 'recordedByUid'],
  Products: ['id', 'productId', 'productName', 'category', 'standardCost', 'listPrice', 'reorderLevel', 'targetLevel', 'description'],
  CustomersVendors: ['id', 'customerId', 'companyName', 'contactPerson', 'businessPhone', 'homePhone', 'address', 'city', 'notes', 'openingBalance', 'partyType'],
  Orders: ['id', 'purchaseId', 'recordDate', 'orderType', 'customerId', 'partyType', 'status', 'dueDate', 'deliveredBy', 'invoiceId', 'notes', 'totalAmount', 'returnOfInvoiceId'],
  Payments: ['id', 'paymentId', 'customerId', 'paymentDate', 'amountPaid', 'paymentChannel', 'purchaseId', 'partyType'],
  Expenses: ['id', 'expenseId', 'expenseDate', 'category', 'description', 'amount', 'paymentChannel', 'batchId', 'recordedBy', 'createdAt'],
  FeedStockAdjustments: ['id', 'productUniqueId', 'productName', 'adjustmentDate', 'direction', 'quantity', 'unitCost', 'referenceId', 'notes', 'recordedBy', 'createdAt'],
} as const;

type SheetName = keyof typeof baseColumns;
type SheetRows = Record<SheetName, Record<string, unknown>[]>;
type FarmWorkbookData = { batches: Batch[]; daily: DailyRecord[]; products: Product[]; customers: CustomerVendor[]; orders: Order[]; payments: Payment[]; expenses: FarmExpense[]; adjustments: FeedStockAdjustment[] };
const SHEET_NAMES = Object.keys(baseColumns) as SheetName[];

const DATABASE_SCHEMA = `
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
CREATE TABLE IF NOT EXISTS Payments (id TEXT PRIMARY KEY, paymentId INTEGER NOT NULL UNIQUE, customerId INTEGER, paymentDate TEXT NOT NULL, amountPaid REAL NOT NULL, paymentChannel TEXT NOT NULL, purchaseId INTEGER, partyType TEXT, FOREIGN KEY(customerId) REFERENCES CustomersVendors(customerId));
CREATE TABLE IF NOT EXISTS PaymentAllocations (paymentId TEXT NOT NULL, rowIndex INTEGER NOT NULL, invoiceId TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY(paymentId, rowIndex), FOREIGN KEY(paymentId) REFERENCES Payments(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS Expenses (id TEXT PRIMARY KEY, expenseId INTEGER NOT NULL UNIQUE, expenseDate TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, amount REAL NOT NULL, paymentChannel TEXT NOT NULL, batchId TEXT, recordedBy TEXT NOT NULL, createdAt TEXT NOT NULL, FOREIGN KEY(batchId) REFERENCES Batches(batchId));
`;

let sqlPromise: Promise<SqlJsStatic> | null = null;
function getSql() {
  if (!sqlPromise) sqlPromise = initSqlJs({ locateFile: () => sqliteWasmUrl });
  return sqlPromise;
}
function valueForSql(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return String(value);
}
function insertRow(db: SqlDatabase, table: string, columns: string[], row: Record<string, unknown>) {
  const columnSql = columns.map((column) => `"${column}"`).join(',');
  const placeholders = columns.map(() => '?').join(',');
  const statement = db.prepare(`INSERT INTO "${table}" (${columnSql}) VALUES (${placeholders})`);
  try { statement.run(columns.map((column) => valueForSql(row[column]))); } finally { statement.free(); }
}
function sqlTableRows(db: SqlDatabase, table: string): Record<string, unknown>[] {
  const result = db.exec(`SELECT * FROM "${table}"`)[0];
  if (!result) return [];
  return result.values.map((values) => Object.fromEntries(result.columns.map((column, index) => [column, values[index] ?? null])));
}
function blankRows(): SheetRows { return { Batches: [], DailyRecords: [], Products: [], CustomersVendors: [], Orders: [], Payments: [], Expenses: [], FeedStockAdjustments: [] }; }

async function makeDatabase(data?: FarmWorkbookData): Promise<Uint8Array> {
  const SQL = await getSql();
  const db = new SQL.Database();
  try {
    db.run(DATABASE_SCHEMA);
    if (data) {
      data.batches.forEach((row) => insertRow(db, 'Batches', baseColumns.Batches as unknown as string[], row as unknown as Record<string, unknown>));
      data.daily.forEach((row) => {
        const parent = row as unknown as Record<string, unknown>;
        insertRow(db, 'DailyRecords', baseColumns.DailyRecords as unknown as string[], parent);
        if (row.eggProduction) insertRow(db, 'DailyEggProduction', ['dailyRecordId', 'eggId', 'cratesProduced', 'piecesProduced', 'crackedProduced', 'damagedProduced', 'eggWeight'], { dailyRecordId: row.id, ...row.eggProduction });
        (row.eggCollections ?? []).forEach((item) => insertRow(db, 'EggCollections', ['collectionId', 'dailyRecordId', 'label', 'collectionTime', 'cratesProduced', 'piecesProduced', 'crackedProduced', 'damagedProduced', 'eggWeight', 'recordedBy', 'recordedByUid', 'recordedAt'], { ...item, dailyRecordId: row.id }));
        (row.mortalityLogs ?? []).forEach((item) => insertRow(db, 'MortalityLogs', ['entryId', 'dailyRecordId', 'eventType', 'count', 'period', 'reason', 'note', 'recordedBy', 'recordedAt'], { ...item, dailyRecordId: row.id }));
        (row.bodyWeightSamples ?? []).forEach((item) => insertRow(db, 'BodyWeightSamples', ['sampleId', 'dailyRecordId', 'birdsWeighed', 'basketWeightG', 'totalWeightG', 'netWeightG', 'avgWeightG'], { ...item, dailyRecordId: row.id }));
        (row.feedUsage ?? []).forEach((item, index) => insertRow(db, 'FeedUsage', ['dailyRecordId', 'rowIndex', 'feedId', 'productUniqueId', 'bagUsed', 'kilogramsUsed'], { ...item, dailyRecordId: row.id, rowIndex: index }));
        (row.medicationUsage ?? []).forEach((item, index) => insertRow(db, 'MedicationUsage', ['dailyRecordId', 'rowIndex', 'medicationId', 'productUniqueId', 'category', 'qtyUsed', 'unit'], { ...item, dailyRecordId: row.id, rowIndex: index }));
      });
      data.adjustments.forEach((row) => insertRow(db, 'FeedStockAdjustments', baseColumns.FeedStockAdjustments as unknown as string[], row as unknown as Record<string, unknown>));
      data.products.forEach((row) => insertRow(db, 'Products', baseColumns.Products as unknown as string[], row as unknown as Record<string, unknown>));
      data.customers.forEach((row) => insertRow(db, 'CustomersVendors', baseColumns.CustomersVendors as unknown as string[], row as unknown as Record<string, unknown>));
      data.orders.forEach((row) => {
        insertRow(db, 'Orders', baseColumns.Orders as unknown as string[], row as unknown as Record<string, unknown>);
        row.items.forEach((item, index) => insertRow(db, 'OrderItems', ['orderId', 'itemIndex', 'detailsId', 'productName', 'productUniqueId', 'category', 'quantity', 'unitPrice', 'discount', 'totalPrice'], { ...item, orderId: row.id, itemIndex: index }));
        (row.stockMovementIds ?? []).forEach((stockMovementId, index) => insertRow(db, 'OrderStockMovements', ['orderId', 'rowIndex', 'stockMovementId'], { orderId: row.id, rowIndex: index, stockMovementId }));
      });
      data.payments.forEach((row) => {
        insertRow(db, 'Payments', baseColumns.Payments as unknown as string[], row as unknown as Record<string, unknown>);
        (row.allocations ?? []).forEach((allocation, index) => insertRow(db, 'PaymentAllocations', ['paymentId', 'rowIndex', 'invoiceId', 'amount'], { paymentId: row.id, rowIndex: index, ...allocation }));
      });
      data.expenses.forEach((row) => insertRow(db, 'Expenses', baseColumns.Expenses as unknown as string[], row as unknown as Record<string, unknown>));
    }
    return db.export();
  } finally { db.close(); }
}

async function readDatabase(file: ArrayBuffer): Promise<SheetRows> {
  const SQL = await getSql();
  const db = new SQL.Database(new Uint8Array(file));
  try {
    const integrity = db.exec('PRAGMA integrity_check')[0]?.values[0]?.[0];
    if (integrity !== 'ok') throw new Error('The selected file is not a valid SQLite database or it is damaged.');
    const tables = new Set(sqlTableRows(db, 'sqlite_master').map((row) => String(row.name)));
    const required = ['Batches', 'DailyRecords', 'DailyEggProduction', 'EggCollections', 'MortalityLogs', 'BodyWeightSamples', 'FeedUsage', 'MedicationUsage', 'Products', 'CustomersVendors', 'Orders', 'OrderItems', 'OrderStockMovements', 'Payments', 'PaymentAllocations', 'Expenses'];
    const missing = required.filter((table) => !tables.has(table));
    if (missing.length) throw new Error(`This .db file is missing required Farm Book tables: ${missing.join(', ')}. Start from the Farm Book template.`);
    const fkErrors = db.exec('PRAGMA foreign_key_check');
    if (fkErrors.length) throw new Error('The database has broken parent/child ID links. Fix the listed IDs and try again.');
    const rows = blankRows();
    rows.Batches = sqlTableRows(db, 'Batches');
    const eggs = new Map(sqlTableRows(db, 'DailyEggProduction').map((row) => [String(row.dailyRecordId), row]));
    const related = (table: string) => sqlTableRows(db, table);
    const group = (items: Record<string, unknown>[], parentKey: string) => {
      const result = new Map<string, Record<string, unknown>[]>();
      items.forEach((item) => { const key = String(item[parentKey]); result.set(key, [...(result.get(key) ?? []), item]); });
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
      return { ...row, eggProduction: egg ? Object.fromEntries(Object.entries(egg).filter(([key]) => key !== 'dailyRecordId')) : null,
        eggCollections: (collections.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) => item), mortalityLogs: (mortality.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) => item),
        bodyWeightSamples: (weights.get(id) ?? []).map(({ dailyRecordId: _parent, ...item }) => item), feedUsage: (feed.get(id) ?? []).map(({ dailyRecordId: _parent, rowIndex: _index, ...item }) => item),
        medicationUsage: (medication.get(id) ?? []).map(({ dailyRecordId: _parent, rowIndex: _index, ...item }) => item) };
    });
    rows.Products = sqlTableRows(db, 'Products'); rows.CustomersVendors = sqlTableRows(db, 'CustomersVendors');
    const orderItems = group(sqlTableRows(db, 'OrderItems'), 'orderId');
    const movementIds = group(sqlTableRows(db, 'OrderStockMovements'), 'orderId');
    rows.Orders = sqlTableRows(db, 'Orders').map((row) => { const id = String(row.id); return { ...row, items: (orderItems.get(id) ?? []).sort((a, b) => Number(a.itemIndex) - Number(b.itemIndex)).map(({ orderId: _parent, itemIndex: _index, ...item }) => item), stockMovementIds: (movementIds.get(id) ?? []).sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex)).map((item) => item.stockMovementId) }; });
    const allocations = group(sqlTableRows(db, 'PaymentAllocations'), 'paymentId');
    rows.Payments = sqlTableRows(db, 'Payments').map((row) => { const id = String(row.id); return { ...row, allocations: (allocations.get(id) ?? []).sort((a, b) => Number(a.rowIndex) - Number(b.rowIndex)).map(({ paymentId: _parent, rowIndex: _index, ...item }) => item) }; });
    rows.Expenses = sqlTableRows(db, 'Expenses');
    rows.FeedStockAdjustments = tables.has('FeedStockAdjustments') ? sqlTableRows(db, 'FeedStockAdjustments') : [];
    if (!SHEET_NAMES.some((name) => rows[name].length > 0)) throw new Error('The selected database contains no farm data rows.');
    return rows;
  } finally { db.close(); }
}

function downloadDb(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: 'application/vnd.sqlite3' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function text(value: unknown, field: string, required = false): string {
  const result = value == null ? '' : String(value).trim();
  if (required && !result) throw new Error(`Missing required field: ${field}.`);
  return result;
}
function numeric(value: unknown, field: string, fallback = 0): number {
  if (value === '' || value === null || value === undefined) return fallback;
  const result = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(result)) throw new Error(`Invalid number in ${field}: ${String(value)}.`);
  return result;
}
function optionalNumeric(value: unknown, field: string): number | null {
  return value === '' || value === null || value === undefined ? null : numeric(value, field);
}
function booleanValue(value: unknown, field: string, fallback = true): boolean {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).toLowerCase().trim();
  if (['true', '1', 'yes', 'active'].includes(normalized)) return true;
  if (['false', '0', 'no', 'inactive'].includes(normalized)) return false;
  throw new Error(`Invalid yes/no value in ${field}: ${String(value)}.`);
}
function dateValue(value: unknown, field: string, required = true): string {
  if (value === '' || value == null) {
    if (required) throw new Error(`Missing required date: ${field}.`);
    return '';
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  if (typeof value === 'number') throw new Error(`Invalid date in ${field}: use YYYY-MM-DD text in the SQLite database.`);
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date in ${field}: ${raw}. Use YYYY-MM-DD.`);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}
function jsonValue<T>(value: unknown, field: string, fallback: T): T {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  try { return JSON.parse(String(value)) as T; } catch { throw new Error(`Invalid JSON in ${field}.`); }
}
function sequence<T>(items: T[], getId: (item: T) => number) { return Math.max(0, ...items.map(getId).filter(Number.isFinite)) + 1; }
function batchDocumentId(row: Record<string, unknown>, batchIndex: number, usedRegistrationIds: Set<number>) {
  let registrationId = numeric(row.registrationId, `Batches row ${batchIndex} registrationId`);
  if (registrationId <= 0) registrationId = Math.max(0, ...usedRegistrationIds) + 1;
  const receivedDate = dateValue(row.receivedDate, `Batches row ${batchIndex} receivedDate`);
  const buildingName = text(row.buildingName, `Batches row ${batchIndex} buildingName`, true);
  const batchId = text(row.batchId, `Batches row ${batchIndex} batchId`) || `${receivedDate.replace(/-/g, '')}-${String(registrationId).padStart(3, '0')}-${buildingName}`;
  return { registrationId, receivedDate, buildingName, batchId };
}
function normalizeDaily(row: Record<string, unknown>, index: number): Omit<DailyRecord, 'id' | 'dailyRecordId'> & { id: string; dailyRecordId?: number } {
  const field = (name: string) => `DailyRecords row ${index} ${name}`;
  return {
    id: text(row.id, field('id')),
    dailyRecordId: numeric(row.dailyRecordId, field('dailyRecordId')) || undefined,
    batchId: text(row.batchId, field('batchId'), true), unitId: text(row.unitId, field('unitId')) || undefined,
    unitName: text(row.unitName, field('unitName')) || undefined, recordDate: dateValue(row.recordDate, field('recordDate')),
    reconciliation: numeric(row.reconciliation, field('reconciliation')), actualFlockCount: numeric(row.actualFlockCount, field('actualFlockCount')), mortality: numeric(row.mortality, field('mortality')),
    culled: numeric(row.culled, field('culled')), sold: numeric(row.sold, field('sold')), lab: numeric(row.lab, field('lab')),
    waterIntakeLiters: numeric(row.waterIntakeLiters, field('waterIntakeLiters')), temperatureC: numeric(row.temperatureC, field('temperatureC')),
    humidity: numeric(row.humidity, field('humidity')), bodyWeightG: optionalNumeric(row.bodyWeightG, field('bodyWeightG')),
    dayLengthMin: numeric(row.dayLengthMin, field('dayLengthMin')), notes: text(row.notes, field('notes')),
    eggProduction: jsonValue(row.eggProduction, field('eggProduction'), null), eggCollections: jsonValue(row.eggCollections, field('eggCollections'), []),
    mortalityLogs: jsonValue(row.mortalityLogs, field('mortalityLogs'), []), bodyWeightSamples: jsonValue(row.bodyWeightSamples, field('bodyWeightSamples'), []),
    bodyWeightUnit: text(row.bodyWeightUnit, field('bodyWeightUnit')) === 'kg' ? 'kg' : 'g',
    feedUsage: jsonValue(row.feedUsage, field('feedUsage'), []), medicationUsage: jsonValue(row.medicationUsage, field('medicationUsage'), []),
    approvalStatus: text(row.approvalStatus, field('approvalStatus')) === 'pending' ? 'pending' : 'approved',
    approvedBy: text(row.approvedBy, field('approvedBy')) || undefined, approvedAt: text(row.approvedAt, field('approvedAt')) || undefined,
    recordedBy: text(row.recordedBy, field('recordedBy')), recordedByUid: text(row.recordedByUid, field('recordedByUid')),
  };
}

export function DatabaseWorkbookPanel() {
  const { profile, hasPerm, isAdmin } = useAuth();
  const canImportDatabase = isAdmin || hasPerm('can_manage_database_imports');
  const { refreshSummariesAndRecent } = useFarmData();
  const [preview, setPreview] = useState<SheetRows | null>(null);
  const [fileName, setFileName] = useState('');
  const [counts, setCounts] = useState<Record<SheetName, { add: number; update: number }>>({ Batches: { add: 0, update: 0 }, DailyRecords: { add: 0, update: 0 }, Products: { add: 0, update: 0 }, CustomersVendors: { add: 0, update: 0 }, Orders: { add: 0, update: 0 }, Payments: { add: 0, update: 0 }, Expenses: { add: 0, update: 0 }, FeedStockAdjustments: { add: 0, update: 0 } });
  const [busy, setBusy] = useState(false);
  const [importProgress, setImportProgress] = useState<{ phase: string; current: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const totalRows = useMemo(() => preview ? SHEET_NAMES.reduce((sum, sheet) => sum + preview[sheet].length, 0) : 0, [preview]);

  async function loadCurrentData(): Promise<FarmWorkbookData> {
    const [batches, daily, products, customers, orders, payments, expenses, adjustments] = await Promise.all([getBatches(), getAllDailyRecords(), getProducts(), getCustomersVendors(), getAllOrders(), getAllPayments(), getAllExpenses(), getAllFeedStockAdjustments()]);
    return { batches, daily, products, customers, orders, payments, expenses, adjustments };
  }
  async function downloadTemplate() {
    setBusy(true); setError(''); setMessage('Creating SQLite template…');
    try { downloadDb(await makeDatabase(), 'FarmBook_Database_Template.db'); setMessage('Blank relational database template downloaded.'); }
    catch (err) { setError(userFriendlyError(err, 'create SQLite template')); setMessage(''); }
    finally { setBusy(false); }
  }
  async function downloadExisting() {
    setBusy(true); setError(''); setMessage('Downloading current farm records…');
    try {
      const data = await loadCurrentData();
      downloadDb(await makeDatabase(data), `FarmBook_Database_Export_${new Date().toISOString().slice(0, 10)}.db`);
      setMessage('Existing farm data exported. Keep record IDs and business keys unchanged when editing.');
    } catch (err) { setError(userFriendlyError(err, 'export farm data')); setMessage(''); }
    finally { setBusy(false); }
  }
  async function selectWorkbook(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true); setError(''); setMessage('Reading database and comparing existing records…'); setPreview(null); setFileName(file.name);
    try {
      const parsed = await readDatabase(await file.arrayBuffer());
      const data = await loadCurrentData();
      const nextCounts = { ...counts };
      const calculate = (sheet: SheetName, input: Record<string, unknown>[], existing: Array<{ id: string }>, keyOf: (row: Record<string, unknown>) => string, existingKey: (row: { id: string }) => string) => {
        const known = new Set(existing.map(existingKey));
        const seen = new Set<string>();
        const result = { add: 0, update: 0 };
        input.forEach((row, index) => {
          const key = keyOf(row) || `new-row-${index}`;
          if (seen.has(key)) throw new Error(`${sheet} contains duplicate key "${key}".`);
          seen.add(key);
          if (known.has(key)) result.update += 1; else result.add += 1;
        });
        nextCounts[sheet] = result;
      };
      calculate('Batches', parsed.Batches, data.batches, (row) => text(row.batchId, 'batchId') || text(row.id, 'batch id'), (row) => (row as Batch).batchId || row.id);
      calculate('DailyRecords', parsed.DailyRecords, data.daily, (row) => `${text(row.batchId, 'batchId')}|${text(row.recordDate, 'recordDate')}`, (row) => { const daily = row as DailyRecord; return `${daily.batchId}|${daily.recordDate}`; });
      calculate('Products', parsed.Products, data.products, (row) => text(row.productId, 'productId') || text(row.id, 'product id'), (row) => String((row as Product).productId));
      calculate('CustomersVendors', parsed.CustomersVendors, data.customers, (row) => text(row.customerId, 'customerId') || text(row.id, 'customer id'), (row) => String((row as CustomerVendor).customerId));
      calculate('Orders', parsed.Orders, data.orders, (row) => text(row.purchaseId, 'purchaseId') || text(row.invoiceId, 'invoiceId') || text(row.id, 'order id'), (row) => String((row as Order).purchaseId));
      calculate('Payments', parsed.Payments, data.payments, (row) => text(row.paymentId, 'paymentId') || text(row.id, 'payment id'), (row) => String((row as Payment).paymentId));
      calculate('Expenses', parsed.Expenses, data.expenses, (row) => text(row.expenseId, 'expenseId') || text(row.id, 'expense id'), (row) => String((row as FarmExpense).expenseId));
      calculate('FeedStockAdjustments', parsed.FeedStockAdjustments, data.adjustments, (row) => text(row.id, 'adjustment id'), (row) => row.id);
      setCounts(nextCounts); setPreview(parsed); setMessage(`${Object.values(nextCounts).reduce((sum, item) => sum + item.add, 0)} new rows and ${Object.values(nextCounts).reduce((sum, item) => sum + item.update, 0)} updates detected.`);
    } catch (err) { setError(userFriendlyError(err, 'read this database')); setMessage(''); }
    finally { setBusy(false); event.target.value = ''; }
  }

  async function importWorkbook() {
    if (!preview || !profile) return;
    if (!canImportDatabase) { setError('Database import permission is required.'); return; }
    if (preview.FeedStockAdjustments.length > 0 && typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Connect to the internet before importing feed stock adjustments so the live inventory summary is updated with the adjustment.');
      return;
    }
    setBusy(true); setError(''); setMessage('Preparing import…'); setImportProgress({ phase: 'Loading and validating records', current: 0, total: 0 });
    try {
      const current = await loadCurrentData();
      const batchKeys = new Set(current.batches.map((batch) => batch.batchId));
      const registrationKeys = new Set(current.batches.map((batch) => batch.registrationId));
      for (const [index, row] of preview.Batches.entries()) {
        const identity = batchDocumentId(row, index + 2, registrationKeys);
        if (numeric(row.quantityReceived, `Batches row ${index + 2} quantityReceived`) <= 0) throw new Error(`Batches row ${index + 2}: quantityReceived must be greater than zero.`);
        text(row.breed, `Batches row ${index + 2} breed`, true); text(row.birdType, `Batches row ${index + 2} birdType`, true);
        if (batchKeys.has(identity.batchId) && !current.batches.some((batch) => batch.batchId === identity.batchId)) throw new Error(`Batches row ${index + 2}: generated batch ID ${identity.batchId} already exists.`);
        batchKeys.add(identity.batchId); registrationKeys.add(identity.registrationId);
      }
      for (const [index, row] of preview.Products.entries()) {
        text(row.productName, `Products row ${index + 2} productName`, true); text(row.category, `Products row ${index + 2} category`, true);
        ['standardCost', 'listPrice', 'reorderLevel', 'targetLevel'].forEach((key) => { if (numeric(row[key], `Products row ${index + 2} ${key}`) < 0) throw new Error(`Products row ${index + 2}: ${key} cannot be negative.`); });
      }
      const customerKeys = new Set(current.customers.map((customer) => customer.customerId));
      preview.CustomersVendors.forEach((row, index) => { text(row.companyName, `CustomersVendors row ${index + 2} companyName`, true); const id = numeric(row.customerId, 'customerId'); if (id > 0) customerKeys.add(id); });
      for (const [index, row] of preview.DailyRecords.entries()) {
        const daily = normalizeDaily(row, index + 2);
        if (!batchKeys.has(daily.batchId)) throw new Error(`DailyRecords row ${index + 2}: batch ${daily.batchId} is missing from current data and the workbook.`);
        if ([daily.mortality, daily.culled, daily.sold, daily.lab].some((value) => value < 0)) throw new Error(`DailyRecords row ${index + 2}: loss and sale counts cannot be negative.`);
      }
      for (const [index, row] of preview.Orders.entries()) {
        const type = text(row.orderType, `Orders row ${index + 2} orderType`, true) as Order['orderType'];
        if (!['Sale', 'Purchase', 'Return', 'Other'].includes(type)) throw new Error(`Orders row ${index + 2}: invalid orderType.`);
        dateValue(row.recordDate, `Orders row ${index + 2} recordDate`);
        const linkedCustomer = optionalNumeric(row.customerId, 'customerId');
        if (linkedCustomer !== null && !customerKeys.has(linkedCustomer)) throw new Error(`Orders row ${index + 2}: customerId ${linkedCustomer} does not exist in current data or the workbook.`);
        const items = jsonValue<Record<string, unknown>[]>(row.items, `Orders row ${index + 2} items`, []).map((item) => ({ productName: text(item.productName, 'productName', true), productUniqueId: text(item.productUniqueId, 'productUniqueId'), category: text(item.category, 'category', true), quantity: numeric(item.quantity, 'quantity'), unitPrice: numeric(item.unitPrice, 'unitPrice'), discount: numeric(item.discount, 'discount'), totalPrice: numeric(item.totalPrice, 'totalPrice') }));
        const issues = validateOrderItems(items, type);
        if (issues.length) throw new Error(`Orders row ${index + 2}: ${issues.map((issue) => issue.message).join(' ')}`);
      }
      preview.Payments.forEach((row, index) => { dateValue(row.paymentDate, `Payments row ${index + 2} paymentDate`); if (numeric(row.amountPaid, 'amountPaid') <= 0) throw new Error(`Payments row ${index + 2}: amountPaid must be greater than zero.`); const linkedCustomer = optionalNumeric(row.customerId, 'customerId'); if (linkedCustomer !== null && !customerKeys.has(linkedCustomer)) throw new Error(`Payments row ${index + 2}: customerId ${linkedCustomer} does not exist in current data or the workbook.`); });
      preview.Expenses.forEach((row, index) => { dateValue(row.expenseDate, `Expenses row ${index + 2} expenseDate`); text(row.category, `Expenses row ${index + 2} category`, true); text(row.description, `Expenses row ${index + 2} description`, true); if (numeric(row.amount, 'amount') <= 0) throw new Error(`Expenses row ${index + 2}: amount must be greater than zero.`); });
      preview.FeedStockAdjustments.forEach((row, index) => {
        const prefix = `FeedStockAdjustments row ${index + 2}`;
        text(row.id, `${prefix} id`, true); text(row.productUniqueId, `${prefix} productUniqueId`, true); text(row.productName, `${prefix} productName`, true);
        dateValue(row.adjustmentDate, `${prefix} adjustmentDate`);
        if (!['in', 'out'].includes(text(row.direction, `${prefix} direction`))) throw new Error(`${prefix}: direction must be in or out.`);
        if (numeric(row.quantity, `${prefix} quantity`) <= 0) throw new Error(`${prefix}: quantity must be greater than zero.`);
        if (numeric(row.unitCost, `${prefix} unitCost`) < 0) throw new Error(`${prefix}: unitCost cannot be negative.`);
      });
      const rowTotal = SHEET_NAMES.reduce((sum, sheet) => sum + preview[sheet].length, 0);
      let processedRows = 0;
      setImportProgress({ phase: 'Importing records', current: 0, total: rowTotal });
      const advance = (phase: string) => {
        processedRows += 1;
        setImportProgress({ phase, current: processedRows, total: rowTotal });
      };
      const importedBatches = new Map(current.batches.map((batch) => [batch.batchId, batch]));
      const usedRegs = new Set(current.batches.map((batch) => batch.registrationId));
      for (const [index, row] of preview.Batches.entries()) {
        const identity = batchDocumentId(row, index + 2, usedRegs);
        const existing = current.batches.find((batch) => batch.batchId === identity.batchId || batch.id === text(row.id, 'batch id'));
        const record: Omit<Batch, 'id'> = {
          registrationId: identity.registrationId, batchId: identity.batchId, receivedDate: identity.receivedDate,
          ageAtArrival: numeric(row.ageAtArrival, `Batches row ${index + 2} ageAtArrival`), arrivalWeight: numeric(row.arrivalWeight, `Batches row ${index + 2} arrivalWeight`),
          quantityReceived: numeric(row.quantityReceived, `Batches row ${index + 2} quantityReceived`), breed: text(row.breed, `Batches row ${index + 2} breed`, true),
          birdType: text(row.birdType, `Batches row ${index + 2} birdType`, true), active: booleanValue(row.active, `Batches row ${index + 2} active`),
          farmId: optionalNumeric(row.farmId, `Batches row ${index + 2} farmId`), unitId: text(row.unitId, 'unitId') || undefined,
          buildingName: identity.buildingName, hatchery: text(row.hatchery, 'hatchery'), closedDate: text(row.closedDate, 'closedDate') || undefined,
          closedBy: text(row.closedBy, 'closedBy') || undefined, closureReason: text(row.closureReason, 'closureReason') || undefined,
        };
        if (record.quantityReceived <= 0) throw new Error(`Batches row ${index + 2}: quantityReceived must be greater than zero.`);
        await saveBatch(record, profile.email, profile.role);
        if (!existing) { current.batches.push({ ...record, id: identity.batchId }); usedRegs.add(identity.registrationId); }
        importedBatches.set(identity.batchId, { ...record, id: identity.batchId });
        advance('Saving batches');
      }
      let productSerial = sequence(current.products, (row) => row.productId);
      for (const [index, row] of preview.Products.entries()) {
        const productId = numeric(row.productId, `Products row ${index + 2} productId`) || productSerial++;
        const existing = current.products.find((item) => item.id === text(row.id, 'product id') || item.productId === productId);
        const product: Omit<Product, 'id'> = { productId, productName: text(row.productName, `Products row ${index + 2} productName`, true), category: text(row.category, 'category', true), standardCost: numeric(row.standardCost, 'standardCost'), listPrice: numeric(row.listPrice, 'listPrice'), reorderLevel: numeric(row.reorderLevel, 'reorderLevel'), targetLevel: numeric(row.targetLevel, 'targetLevel'), description: text(row.description, 'description') };
        const docId = existing?.id || text(row.id, 'product id') || String(productId);
        await saveProduct(product, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...product, id: docId }); else current.products.push({ ...product, id: docId });
        advance('Saving products');
      }
      let customerSerial = sequence(current.customers, (row) => row.customerId);
      for (const [index, row] of preview.CustomersVendors.entries()) {
        const customerId = numeric(row.customerId, `CustomersVendors row ${index + 2} customerId`) || customerSerial++;
        const existing = current.customers.find((item) => item.id === text(row.id, 'customer id') || item.customerId === customerId);
        const partyType = text(row.partyType, 'partyType') as CustomerVendor['partyType'];
        if (partyType && !['customer', 'supplier', 'both'].includes(partyType)) throw new Error(`CustomersVendors row ${index + 2}: partyType must be customer, supplier or both.`);
        const customer: Omit<CustomerVendor, 'id'> = { customerId, companyName: text(row.companyName, `CustomersVendors row ${index + 2} companyName`, true), contactPerson: text(row.contactPerson, 'contactPerson'), businessPhone: text(row.businessPhone, 'businessPhone'), homePhone: text(row.homePhone, 'homePhone'), address: text(row.address, 'address'), city: text(row.city, 'city'), notes: text(row.notes, 'notes'), openingBalance: numeric(row.openingBalance, 'openingBalance'), partyType };
        const docId = existing?.id || text(row.id, 'customer id') || String(customerId);
        await saveCustomerVendor(customer, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...customer, id: docId }); else current.customers.push({ ...customer, id: docId });
        advance('Saving customers and vendors');
      }
      let orderSerial = sequence(current.orders, (row) => row.purchaseId);
      for (const [index, row] of preview.Orders.entries()) {
        const type = text(row.orderType, `Orders row ${index + 2} orderType`, true) as Order['orderType'];
        if (!['Sale', 'Purchase', 'Return', 'Other'].includes(type)) throw new Error(`Orders row ${index + 2}: invalid orderType.`);
        const purchaseId = numeric(row.purchaseId, `Orders row ${index + 2} purchaseId`) || orderSerial++;
        const existing = current.orders.find((item) => item.id === text(row.id, 'order id') || item.purchaseId === purchaseId || (text(row.invoiceId, 'invoiceId') && item.invoiceId === text(row.invoiceId, 'invoiceId')));
        const docId = existing?.id || text(row.id, 'order id') || String(purchaseId);
        const rawItems = jsonValue<Record<string, unknown>[]>(row.items, `Orders row ${index + 2} items`, []);
        if (!rawItems.length) throw new Error(`Orders row ${index + 2}: at least one item is required.`);
        const items: OrderItem[] = rawItems.map((item, itemIndex) => ({ productName: text(item.productName, `Orders row ${index + 2} item ${itemIndex + 1} productName`, true), productUniqueId: text(item.productUniqueId, 'productUniqueId') || `${text(item.productName, 'productName')}_${purchaseId}`, category: text(item.category, 'category', true), quantity: numeric(item.quantity, 'quantity'), unitPrice: numeric(item.unitPrice, 'unitPrice'), discount: numeric(item.discount, 'discount'), totalPrice: numeric(item.totalPrice, 'totalPrice') }));
        const customerId = optionalNumeric(row.customerId, 'customerId');
        const order: Omit<Order, 'id'> = { purchaseId, recordDate: dateValue(row.recordDate, 'recordDate'), orderType: type, customerId, partyType: (text(row.partyType, 'partyType') || (type === 'Purchase' ? 'supplier' : 'customer')) as Order['partyType'], status: (text(row.status, 'status') || 'Posted') as Order['status'], dueDate: dateValue(row.dueDate, 'dueDate', false) || null, deliveredBy: text(row.deliveredBy, 'deliveredBy'), invoiceId: text(row.invoiceId, 'invoiceId') || formatTransactionReference(type, purchaseId), notes: text(row.notes, 'notes'), totalAmount: numeric(row.totalAmount, 'totalAmount') || items.reduce((sum, item) => sum + item.totalPrice, 0), items, stockMovementIds: jsonValue(row.stockMovementIds, 'stockMovementIds', []), returnOfInvoiceId: text(row.returnOfInvoiceId, 'returnOfInvoiceId') || undefined };
        await saveOrder(order, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...order, id: docId }); else current.orders.push({ ...order, id: docId });
        advance('Saving orders');
      }
      // Post purchases before daily feed usage so each usage is costed from
      // its purchase lot instead of temporarily recording a zero unit cost.
      let dailySerial = sequence(current.daily, (row) => row.dailyRecordId);
      for (const [index, row] of preview.DailyRecords.entries()) {
        const data = normalizeDaily(row, index + 2);
        const existing = current.daily.find((record) => record.id === data.id || (record.batchId === data.batchId && record.recordDate === data.recordDate));
        if (!importedBatches.has(data.batchId)) throw new Error(`DailyRecords row ${index + 2}: batch ${data.batchId} does not exist in current data or this workbook.`);
        const docId = existing?.id || data.id || `import_${data.batchId.replace(/[^A-Za-z0-9_-]/g, '_')}_${data.recordDate}`;
        const { id: _id, dailyRecordId, ...fieldsWithoutId } = data;
        const record = { ...fieldsWithoutId, dailyRecordId: dailyRecordId || existing?.dailyRecordId || dailySerial++ };
        await saveDailyRecord(record, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...record, id: docId }); else current.daily.push({ ...record, id: docId });
        advance('Saving daily production');
      }
      let paymentSerial = sequence(current.payments, (row) => row.paymentId);
      for (const [index, row] of preview.Payments.entries()) {
        const paymentId = numeric(row.paymentId, `Payments row ${index + 2} paymentId`) || paymentSerial++;
        const existing = current.payments.find((item) => item.id === text(row.id, 'payment id') || item.paymentId === paymentId);
        const docId = existing?.id || text(row.id, 'payment id') || String(paymentId);
        const allocations = jsonValue<NonNullable<Payment['allocations']>>(row.allocations, 'allocations', []);
        const payment: Omit<Payment, 'id'> = { paymentId, customerId: optionalNumeric(row.customerId, 'customerId'), paymentDate: dateValue(row.paymentDate, 'paymentDate'), amountPaid: numeric(row.amountPaid, 'amountPaid'), paymentChannel: text(row.paymentChannel, 'paymentChannel', true), purchaseId: optionalNumeric(row.purchaseId, 'purchaseId'), allocations: allocations.length ? allocations : undefined, partyType: (text(row.partyType, 'partyType') || 'customer') as Payment['partyType'] };
        await savePayment(payment, docId, profile.email, profile.role, !existing, { orders: current.orders, payments: current.payments.filter((item) => item.id !== existing?.id) });
        if (existing) Object.assign(existing, { ...payment, id: docId }); else current.payments.push({ ...payment, id: docId });
        advance('Saving payments');
      }
      let expenseSerial = sequence(current.expenses, (row) => row.expenseId);
      for (const [index, row] of preview.Expenses.entries()) {
        const expenseId = numeric(row.expenseId, `Expenses row ${index + 2} expenseId`) || expenseSerial++;
        const existing = current.expenses.find((item) => item.id === text(row.id, 'expense id') || item.expenseId === expenseId);
        const docId = existing?.id || text(row.id, 'expense id') || String(expenseId);
        const expense: Omit<FarmExpense, 'id'> = { expenseId, expenseDate: dateValue(row.expenseDate, 'expenseDate'), category: text(row.category, 'category', true), description: text(row.description, 'description', true), amount: numeric(row.amount, 'amount'), paymentChannel: text(row.paymentChannel, 'paymentChannel', true), batchId: text(row.batchId, 'batchId') || null, recordedBy: text(row.recordedBy, 'recordedBy') || profile.displayName || profile.email, createdAt: text(row.createdAt, 'createdAt') || new Date().toISOString() };
        await saveExpense(expense, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...expense, id: docId }); else current.expenses.push({ ...expense, id: docId });
        advance('Saving expenses');
      }
      for (const [index, row] of preview.FeedStockAdjustments.entries()) {
        const docId = text(row.id, `FeedStockAdjustments row ${index + 2} id`, true);
        const existing = current.adjustments.find((item) => item.id === docId);
        const direction = text(row.direction, `FeedStockAdjustments row ${index + 2} direction`) as FeedStockAdjustment['direction'];
        const adjustment: Omit<FeedStockAdjustment, 'id'> = {
          productUniqueId: text(row.productUniqueId, 'productUniqueId', true),
          productName: text(row.productName, 'productName', true),
          adjustmentDate: dateValue(row.adjustmentDate, 'adjustmentDate'),
          direction,
          quantity: numeric(row.quantity, 'quantity'),
          unitCost: numeric(row.unitCost, 'unitCost'),
          referenceId: text(row.referenceId, 'referenceId'),
          notes: text(row.notes, 'notes'),
          recordedBy: text(row.recordedBy, 'recordedBy') || profile.displayName || profile.email,
          createdAt: text(row.createdAt, 'createdAt') || new Date().toISOString(),
        };
        await saveFeedStockAdjustment(adjustment, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...adjustment, id: docId }); else current.adjustments.push({ ...adjustment, id: docId });
        advance('Applying feed stock adjustments');
      }
      setImportProgress({ phase: 'Refreshing totals', current: rowTotal, total: rowTotal });
      await refreshSummariesAndRecent();
      setMessage(`Import complete: processed ${rowTotal.toLocaleString()} rows. Existing IDs were updated; new rows were added.`); setPreview(null); setFileName('');
    } catch (err) { setError(userFriendlyError(err, 'import records')); setMessage('Import may be partial. Correct the issue and reimport; matching IDs will be updated.'); }
    finally { setBusy(false); setImportProgress(null); }
  }

  if (!canImportDatabase) return <div className="erp-banner-error">Database import and export permission is required.</div>;
  return (
    <section className="erp-card space-y-4 p-3.5 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="shrink-0 rounded-xl bg-emerald-100 p-2 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 sm:p-2.5">
          <Database className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">SQLite Database File</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
            Download a relational <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono text-xs">.db</code> template or a copy of current farm data. Related data is stored in child tables linked by IDs.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
        <button type="button" disabled={busy} onClick={downloadTemplate} className="erp-btn-secondary !h-9 justify-center text-xs sm:!h-auto sm:text-sm">
          <Download className="h-4 w-4" /> Template .db
        </button>
        <button type="button" disabled={busy} onClick={downloadExisting} className="erp-btn-secondary !h-9 justify-center text-xs sm:!h-auto sm:text-sm">
          <Database className="h-4 w-4" /> Export .db
        </button>
        <label className={`erp-btn-primary col-span-2 !h-9 cursor-pointer justify-center text-xs sm:!h-auto sm:text-sm ${busy ? 'pointer-events-none opacity-50' : ''}`}>
          <FileUp className="h-4 w-4" /> Choose .db file
          <input type="file" accept=".db,application/vnd.sqlite3,application/octet-stream" onChange={selectWorkbook} disabled={busy} className="sr-only" />
        </label>
      </div>

      {fileName && <p className="text-xs font-mono text-slate-600 dark:text-slate-400">Selected: {fileName}</p>}

      {importProgress && (
        <div className="space-y-1.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-emerald-900 dark:text-emerald-200">{importProgress.phase}</span>
            <span className="tabular-nums font-mono text-emerald-800 dark:text-emerald-300">
              {importProgress.total ? `${importProgress.current.toLocaleString()} / ${importProgress.total.toLocaleString()}` : '…'}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-emerald-200/70 dark:bg-emerald-950/60">
            <div
              className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400 transition-[width] duration-200"
              style={{ width: `${importProgress.total ? Math.min(100, Math.round((importProgress.current / importProgress.total) * 100)) : 12}%` }}
            />
          </div>
        </div>
      )}

      {preview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5 xl:grid-cols-8">
            {SHEET_NAMES.map((sheet) => (
              <div key={sheet} className="erp-card-muted p-2.5">
                <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">{sheet}</p>
                <p className="mt-1 text-xs font-semibold tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400">+{counts[sheet].add}</span>
                  <span className="text-slate-400 dark:text-slate-500"> · </span>
                  <span className="text-sky-700 dark:text-sky-400">{counts[sheet].update} update</span>
                </p>
              </div>
            ))}
          </div>
          <button type="button" disabled={busy || totalRows === 0} onClick={importWorkbook} className="erp-btn-primary w-full justify-center !h-9 text-xs sm:w-auto sm:!h-auto sm:text-sm">
            <FileUp className="h-4 w-4" /> {busy ? 'Importing…' : `Import ${totalRows.toLocaleString()} records`}
          </button>
        </div>
      )}

      {error && <p role="alert" className="erp-banner-error">{error}</p>}
      {message && <p role="status" className="erp-banner-info">{message}</p>}

      <details className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/[0.06]">
        <summary className="cursor-pointer px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 select-none sm:px-4 sm:py-3 sm:text-sm">
          Instructions — preparing and importing a Farm Book database
        </summary>
        <div className="space-y-4 border-t border-emerald-200/70 dark:border-emerald-500/20 px-3.5 py-3.5 text-xs text-slate-700 dark:text-slate-300 sm:px-4 sm:py-4 sm:text-sm">
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">Recommended workflow</h3>
            <ol className="mt-1.5 list-inside list-decimal space-y-1 text-xs sm:text-sm leading-relaxed">
              <li>Download the blank <code>.db</code> template for new records, or download existing data to update records already in Farm Book.</li>
              <li>Open the file with a SQLite database editor. The file is a real SQLite database, not a renamed spreadsheet.</li>
              <li>Keep existing primary IDs and business IDs unchanged when editing. Add parent rows before related child rows.</li>
              <li>For a new parent that needs child rows (for example a daily record with egg collections), import the parent first, download existing data again to get its assigned ID, then add child rows using that ID.</li>
              <li>Save the database, choose it here, review the add/update counts, then start the import.</li>
              <li>Keep a downloaded backup before large edits. Omitting a main row does not delete it. For an included parent, its child rows are synchronized from the file, so include every child row you want to keep.</li>
            </ol>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">Tables and relationships</h3>
            {/* Mobile Schema List */}
            <div className="mt-2 divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface)] md:hidden">
              {[
                ['Batches', 'id · batchId', 'DailyRecords.batchId → Batches.batchId'],
                ['DailyRecords', 'id', 'DailyEggProduction, EggCollections, MortalityLogs, BodyWeightSamples, FeedUsage, MedicationUsage → DailyRecords.id'],
                ['Products', 'id · productId', 'Product catalog'],
                ['CustomersVendors', 'id · customerId', 'Orders & Payments refer to customerId'],
                ['Orders', 'id · purchaseId', 'OrderItems & OrderStockMovements → Orders.id'],
                ['Payments', 'id · paymentId', 'PaymentAllocations → Payments.id'],
                ['Expenses', 'id · expenseId', 'batchId optionally refers to Batches.batchId'],
                ['FeedStockAdjustments', 'id · productUniqueId', 'Explicit inventory corrections separate from daily usage'],
              ].map(([tbl, key, link]) => (
                <div key={tbl} className="space-y-0.5 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{tbl}</span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{key}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{link}</p>
                </div>
              ))}
            </div>
            {/* Desktop Table */}
            <div className="erp-table-wrap mt-2 hidden md:block">
              <table className="erp-table min-w-[650px] text-xs">
                <thead>
                  <tr>
                    <th>Main table</th>
                    <th>Key</th>
                    <th>Related tables and link</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Batches</td><td className="font-mono">id · batchId</td><td>DailyRecords.batchId → Batches.batchId</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">DailyRecords</td><td className="font-mono">id</td><td>DailyEggProduction.dailyRecordId, EggCollections.dailyRecordId, MortalityLogs.dailyRecordId, BodyWeightSamples.dailyRecordId, FeedUsage.dailyRecordId, MedicationUsage.dailyRecordId → DailyRecords.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Products</td><td className="font-mono">id · productId</td><td>Product catalog</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">CustomersVendors</td><td className="font-mono">id · customerId</td><td>Orders.customerId and Payments.customerId refer to customerId</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Orders</td><td className="font-mono">id · purchaseId</td><td>OrderItems.orderId and OrderStockMovements.orderId → Orders.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Payments</td><td className="font-mono">id · paymentId</td><td>PaymentAllocations.paymentId → Payments.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Expenses</td><td className="font-mono">id · expenseId</td><td>batchId optionally refers to Batches.batchId</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">FeedStockAdjustments</td><td className="font-mono">id · productUniqueId</td><td>Explicit inventory corrections, separate from daily usage and purchase history</td></tr>
                </tbody>
              </table>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2 text-xs sm:text-sm leading-relaxed">
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">IDs and matching</h3>
              <ul className="mt-1.5 list-inside list-disc space-y-1">
                <li>Existing rows update by their Firestore <code>id</code> or stable business key. Daily records also match by <code>batchId + recordDate</code>.</li>
                <li>For new rows, leave supported numeric serial IDs blank to let the importer assign the next serial. New batches can leave <code>batchId</code> and <code>registrationId</code> blank if they have no daily rows in that import. Import the batch, export existing data to get its generated <code>batchId</code>, then use it on daily rows.</li>
                <li>For child rows, preserve the parent link ID exactly. For repeated child items the parent ID and row order identify each item.</li>
                <li>Feed stock adjustments are separate, signed by <code>direction</code> (<code>in</code> or <code>out</code>), and apply to a feed lot without rewriting its purchase or daily usage records. Their import requires an internet connection so summary balances update together.</li>
                <li>If an import stops during a network error, some earlier writes may have completed. Correct the file and import again; matching rows update safely.</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">Data rules and scope</h3>
              <ul className="mt-1.5 list-inside list-disc space-y-1">
                <li>Dates must be text in <code>YYYY-MM-DD</code> format.</li>
                <li>Numeric fields must contain numbers. Boolean fields such as <code>active</code> use 0/1 or true/false.</li>
                <li>Nested values are normalized into separate tables; this file does not store JSON blobs for collections, order items or allocations.</li>
                <li>The importer checks SQLite integrity, required tables and parent-child foreign keys before saving.</li>
                <li>Import writes through Farm Book services to the app's local Firestore cache and cloud sync. Offline writes queue for sync when the device reconnects.</li>
                <li>This file covers batches, daily production, products, customers/vendors, orders, payments, expenses and feed stock adjustments. It excludes staff accounts, farm settings, computed summaries and audit logs. Add/update counts show main-table records only; linked child rows are included in each parent update.</li>
              </ul>
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
