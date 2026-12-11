/**
 * Idempotent Migration Script: SQLite (.db) -> Cloud Firestore
 *
 * Usage:
 *   node migration/3_migrate_db_to_firestore.mjs --dry-run
 *   node migration/3_migrate_db_to_firestore.mjs --emulator
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json node migration/3_migrate_db_to_firestore.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, 'autoxl_staging.db');
const REPORT_PATH = path.join(__dirname, 'firestore_migration_report.md');

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs);
const isDryRun = args.has('--dry-run');
const isEmulator = args.has('--emulator');

function getArgVal(flag) {
  const idx = rawArgs.indexOf(flag);
  return idx >= 0 && idx + 1 < rawArgs.length ? rawArgs[idx + 1] : null;
}
const authEmail = getArgVal('--email') || process.env.ADMIN_EMAIL || null;
const authPassword = getArgVal('--password') || process.env.ADMIN_PASSWORD || null;

if (!fs.existsSync(DB_PATH)) {
  console.error(`Missing staging database: ${DB_PATH}`);
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });

function isoDateOnly(val) {
  if (!val) return null;
  return String(val).slice(0, 10);
}

function num(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

// 1. Transform Lookups
const lookups = {
  breeds: db.prepare('SELECT BreedID AS id, BreedName AS name, Description AS description, Type AS type FROM tblListBreed ORDER BY BreedID').all(),
  buildings: db.prepare('SELECT BuildingID AS id, BuildingName AS name, BuildingCapacity AS capacity FROM tblListBuildings ORDER BY BuildingID').all(),
  contracts: db.prepare('SELECT ContractTypeID AS id, ContractTypeName AS name, Description AS description FROM tblListContract ORDER BY ContractTypeID').all(),
  hatcheries: db.prepare('SELECT HatcheryID AS id, HatcheryName AS name, HatcheryLocation AS location, hatcheryContact AS contact FROM tblListHatchery ORDER BY HatcheryID').all(),
  locations: db.prepare('SELECT BuildingID AS id, BuildingName AS name FROM tblListLocation ORDER BY BuildingID').all(),
  positions: db.prepare('SELECT PositionID AS id, PositionName AS name, Description AS description FROM tblListPositions ORDER BY PositionID').all(),
  productCategories: db.prepare('SELECT ID AS id, categoryName AS name, Purpose AS purpose, commonDrugsExamples AS examples, notesUsageTips AS tips FROM tblListProductCategory ORDER BY ID').all(),
  staffStatuses: db.prepare('SELECT StatusID AS id, StatusName AS name, Description AS description FROM tblListStaffStatus ORDER BY StatusID').all(),
};

// 2. Transform Target Production
const targetProduction = db.prepare('SELECT * FROM tblTargetProduction ORDER BY Week, ID').all().map((r) => ({
  id: String(r.ID),
  week: num(r.Week),
  hdp: num(r.HDP),
  cdp: num(r.CDP),
  feedIntakeMin: num(r.feedIntakeMin),
  feedIntakeMax: num(r.feedIntakeMax),
  bodyWeightMin: num(r.bodyWeightMin),
  bodyWeightMax: num(r.bodyWeightMax),
  eggWeight: num(r.eggWeight),
  fccrEgg: num(r.FCCRegg),
  fcrWeight: num(r.FCRweight),
  mortalityTarget: num(r.Mortaliy),
}));

// 3. Transform Batches
const batches = db.prepare('SELECT * FROM tblBatchRegistration ORDER BY registrationID').all().map((r) => ({
  docId: r.batchID,
  registrationId: num(r.registrationID),
  batchId: r.batchID,
  receivedDate: isoDateOnly(r.ReceivedDate),
  ageAtArrival: num(r.ageAtArrival),
  arrivalWeight: num(r.arrivalWeight),
  quantityReceived: num(r.QuantityReceived),
  breed: r.breed || '',
  birdType: r.BirdType || '',
  active: Boolean(r.Status),
  farmId: num(r.farmID, null),
  buildingName: r.buildingName || '',
  hatchery: r.hatchery || '',
}));

// 4. Transform Daily Records (embedding eggProduction, feedUsage[], medicationUsage[])
const eggByDaily = new Map();
for (const e of db.prepare('SELECT * FROM tblEggProduction').all()) {
  eggByDaily.set(e.DailyRecordID, {
    eggId: num(e.EggID),
    cratesProduced: num(e.cratesProduced),
    piecesProduced: num(e.piecesProduced),
    crackedProduced: num(e.crackedProduced),
    eggWeight: e.eggWeight !== null ? num(e.eggWeight) : null,
  });
}

const feedByDaily = new Map();
for (const f of db.prepare('SELECT * FROM tblFeedUsage').all()) {
  if (!feedByDaily.has(f.DailyRecordID)) feedByDaily.set(f.DailyRecordID, []);
  feedByDaily.get(f.DailyRecordID).push({
    feedId: num(f.FeedID),
    productUniqueId: f.ProductUniqueID || '',
    bagUsed: num(f.bagUsed),
    kilogramsUsed: num(f.kilogramsUsed),
  });
}

const medByDaily = new Map();
for (const m of db.prepare('SELECT * FROM tblMedicationUsage').all()) {
  if (!medByDaily.has(m.DailyRecordID)) medByDaily.set(m.DailyRecordID, []);
  medByDaily.get(m.DailyRecordID).push({
    medicationId: num(m.MedicationID),
    productUniqueId: m.ProductUniqueID || '',
    category: m.Category || '',
    qtyUsed: num(m.QtyUsed),
    unit: m.Unit || '',
  });
}

const dailyRecords = db.prepare('SELECT * FROM tblDailyRecords ORDER BY DailyRecordID').all().map((r) => ({
  docId: String(r.DailyRecordID),
  dailyRecordId: num(r.DailyRecordID),
  batchId: r.BatchID,
  recordDate: isoDateOnly(r.RecordDate),
  reconciliation: num(r.Reconciliation),
  mortality: num(r.Mortality),
  culled: num(r.Culled),
  sold: num(r.Sold),
  lab: num(r.Lab),
  waterIntakeLiters: num(r.WaterIntake_Liters),
  temperatureC: num(r.Temperature_C),
  humidity: num(r.Humidity),
  bodyWeightG: r.BodyWeight_g !== null ? num(r.BodyWeight_g) : null,
  dayLengthMin: num(r.DayLength_Min),
  notes: r.Notes || '',
  eggProduction: eggByDaily.get(r.DailyRecordID) || null,
  feedUsage: feedByDaily.get(r.DailyRecordID) || [],
  medicationUsage: medByDaily.get(r.DailyRecordID) || [],
}));

// 5. Products
const products = db.prepare('SELECT * FROM tblProducts ORDER BY ProductID').all().map((r) => ({
  docId: String(r.ProductID),
  productId: num(r.ProductID),
  productName: r.ProductName || '',
  category: r.Category || '',
  standardCost: num(r.StandardCost),
  listPrice: num(r.ListPrice),
  reorderLevel: num(r.ReorderLevel),
  targetLevel: num(r.TargetLevel),
  description: r.Description || '',
}));

// 6. Customers / Vendors
const customersVendors = db.prepare('SELECT * FROM tblCustomerVendor ORDER BY CustomerID').all().map((r) => ({
  docId: String(r.CustomerID),
  customerId: num(r.CustomerID),
  companyName: r.CompanyName || '',
  contactPerson: r.ContactPerson || '',
  businessPhone: r.BusinessPhone || '',
  homePhone: r.HomePhone || '',
  address: r.Address || '',
  city: r.City || '',
  notes: r.Notes || '',
  openingBalance: num(r.OpeningBalance),
}));

// 7. Orders (embedding items[] from tblPurchaseDetails)
const itemsByPurchase = new Map();
for (const d of db.prepare('SELECT * FROM tblPurchaseDetails ORDER BY detailsID').all()) {
  if (!itemsByPurchase.has(d.PurchaseID)) itemsByPurchase.set(d.PurchaseID, []);
  itemsByPurchase.get(d.PurchaseID).push({
    detailsId: num(d.detailsID),
    productName: d.ProductName || '',
    productUniqueId: d.ProductUniqueID || `${d.ProductName}_${d.PurchaseID}`,
    category: d.Category || '',
    quantity: num(d.quantity),
    unitPrice: num(d.UnitPrice),
    discount: num(d.Discount),
    totalPrice: num(d.totalPrice),
  });
}

const orders = db.prepare('SELECT * FROM tblPurchase ORDER BY PurchaseID').all().map((r) => {
  const items = itemsByPurchase.get(r.PurchaseID) || [];
  const totalAmount = items.reduce((acc, it) => acc + it.totalPrice, 0);
  return {
    docId: String(r.PurchaseID),
    purchaseId: num(r.PurchaseID),
    recordDate: isoDateOnly(r.RecordDate),
    orderType: r.OrderType || 'Sale',
    customerId: num(r.customerID, null),
    deliveredBy: r.DeliveredBy || '',
    invoiceId: r.InvoiceID || '',
    notes: r.Notes || '',
    totalAmount,
    items,
  };
});

// 8. Payments
const payments = db.prepare('SELECT * FROM tblPayments ORDER BY paymentID').all().map((r) => ({
  docId: String(r.paymentID),
  paymentId: num(r.paymentID),
  customerId: num(r.customerID, null),
  paymentDate: isoDateOnly(r.paymentDate),
  amountPaid: num(r.amountPaid),
  paymentChannel: r.paymentChannel || 'Cash',
  purchaseId: num(r.purchaseID, null),
}));

// 9. Staff (embedding bank, contract, guarantor, nextOfKin)
const bankMap = new Map(db.prepare('SELECT * FROM tblStaffsBank').all().map((r) => [r.staffID, r]));
const contractMap = new Map(db.prepare('SELECT * FROM tblStaffsContract').all().map((r) => [r.staffID, r]));
const guarantorMap = new Map(db.prepare('SELECT * FROM tblStaffsGuarantor').all().map((r) => [r.staffID, r]));
const nokMap = new Map(db.prepare('SELECT * FROM tblStaffsNOK').all().map((r) => [r.staffID, r]));

const staff = db.prepare('SELECT * FROM tblStaffs ORDER BY staffID').all().map((r) => {
  const b = bankMap.get(r.staffID);
  const c = contractMap.get(r.staffID);
  const g = guarantorMap.get(r.staffID);
  const n = nokMap.get(r.staffID);
  return {
    docId: String(r.staffID),
    staffId: num(r.staffID),
    surname: r.surname || '',
    firstName: r.firstName || '',
    otherName: r.otherName || '',
    gender: r.gender || '',
    maritalStatus: r.maritalStatus || '',
    phone: r.phone || '',
    mobile: r.mobile || '',
    address: r.address || '',
    dateOfBirth: isoDateOnly(r.dateOfBirth),
    statusId: num(r.statusID, null),
    bank: b ? { bankName: b.bankName || '', accountNumber: b.accountNumber || '', accountName: b.accountName || '' } : null,
    contract: c ? { startDate: isoDateOnly(c.startDate), endDate: isoDateOnly(c.endDate), positionId: num(c.positionID, null), contractTypeId: num(c.contractTypeID, null), salary: num(c.salary), remark: c.Remark || '' } : null,
    guarantor: g ? { surname: g.surname || '', firstName: g.firstName || '', otherName: g.otherName || '', phone: g.phone || '', relationship: g.Relationship || '', address: g.address || '' } : null,
    nextOfKin: n ? { surname: n.surname || '', firstName: n.firstName || '', otherName: n.otherName || '', phone: n.phone || '', relationship: n.Relationship || '', address: n.address || '' } : null,
  };
});

const summaryStats = {
  lookups: Object.keys(lookups).length,
  targetProduction: targetProduction.length,
  batches: batches.length,
  dailyRecords: dailyRecords.length,
  embeddedEggRecords: dailyRecords.filter((d) => d.eggProduction !== null).length,
  embeddedFeedItems: dailyRecords.reduce((s, d) => s + d.feedUsage.length, 0),
  embeddedMedItems: dailyRecords.reduce((s, d) => s + d.medicationUsage.length, 0),
  products: products.length,
  customersVendors: customersVendors.length,
  orders: orders.length,
  embeddedOrderItems: orders.reduce((s, o) => s + o.items.length, 0),
  payments: payments.length,
  staff: staff.length,
};

console.log('Prepared Firestore payload counts:', summaryStats);

async function writeToFirestore() {
  if (authEmail && authPassword) {
    // Zero-key migration via Firebase Client SDK authenticated as Admin
    const { initializeApp } = await import('firebase/app');
    const { getAuth, signInWithEmailAndPassword } = await import('firebase/auth');
    const { getFirestore, collection, doc, writeBatch } = await import('firebase/firestore');

    const fbApp = initializeApp({
      apiKey: process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || '',
      authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || '',
      projectId: process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '',
      storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
      appId: process.env.VITE_FIREBASE_APP_ID || '',
    });
    const fbAuth = getAuth(fbApp);
    await signInWithEmailAndPassword(fbAuth, authEmail, authPassword);
    console.log(`Signed in as ${authEmail} -> uploading to farmbookng...`);
    const fsDb = getFirestore(fbApp);

    async function batchWriteClient(collectionName, docs, idKey = 'docId') {
      const CHUNK = 400;
      for (let i = 0; i < docs.length; i += CHUNK) {
        const batch = writeBatch(fsDb);
        const slice = docs.slice(i, i + CHUNK);
        for (const item of slice) {
          const id = String(item[idKey]);
          const payload = { ...item };
          delete payload.docId;
          batch.set(doc(collection(fsDb, collectionName), id), payload, { merge: true });
        }
        await batch.commit();
      }
      console.log(`Committed ${docs.length} docs -> ${collectionName}`);
    }

    const lookupDocs = Object.entries(lookups).map(([k, items]) => ({ docId: k, items }));
    await batchWriteClient('lookups', lookupDocs);
    await batchWriteClient('targetProduction', targetProduction, 'id');
    await batchWriteClient('batches', batches);
    await batchWriteClient('dailyRecords', dailyRecords);
    await batchWriteClient('products', products);
    await batchWriteClient('customersVendors', customersVendors);
    await batchWriteClient('orders', orders);
    await batchWriteClient('payments', payments);
    await batchWriteClient('staff', staff);
    return;
  }

  if (isEmulator) {
    process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  }
  const { initializeApp, applicationDefault } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');

  const projectId = process.env.FIREBASE_PROJECT_ID || 'farmbookng';
  if (isEmulator) {
    initializeApp({ projectId });
  } else {
    initializeApp({ credential: applicationDefault(), projectId });
  }

  const fsDb = getFirestore();

  async function batchWrite(collectionName, docs, idKey = 'docId') {
    const CHUNK = 400;
    for (let i = 0; i < docs.length; i += CHUNK) {
      const batch = fsDb.batch();
      const slice = docs.slice(i, i + CHUNK);
      for (const item of slice) {
        const id = String(item[idKey]);
        const payload = { ...item };
        delete payload.docId;
        batch.set(fsDb.collection(collectionName).doc(id), payload, { merge: true });
      }
      await batch.commit();
    }
    console.log(`Committed ${docs.length} docs -> ${collectionName}`);
  }

  // Write lookups
  const lookupDocs = Object.entries(lookups).map(([k, items]) => ({ docId: k, items }));
  await batchWrite('lookups', lookupDocs);
  await batchWrite('targetProduction', targetProduction, 'id');
  await batchWrite('batches', batches);
  await batchWrite('dailyRecords', dailyRecords);
  await batchWrite('products', products);
  await batchWrite('customersVendors', customersVendors);
  await batchWrite('orders', orders);
  await batchWrite('payments', payments);
  await batchWrite('staff', staff);
}

const reportLines = [
  '# Firestore Migration Report',
  `Mode: ${isDryRun ? 'DRY RUN (no Firestore writes)' : isEmulator ? 'FIREBASE EMULATOR' : 'PRODUCTION FIRESTORE'}`,
  `Source: \`migration/autoxl_staging.db\``,
  '',
  '| Target Collection | Source Records | Status |',
  '|---|---:|---|',
  ...Object.entries(summaryStats).map(([k, v]) => `| \`${k}\` | ${v} | ${isDryRun ? 'VALIDATED (DRY-RUN)' : 'MIGRATED'} |`),
];

if (!isDryRun) {
  await writeToFirestore();
}

fs.writeFileSync(REPORT_PATH, reportLines.join('\n'), 'utf8');
console.log(`Wrote ${REPORT_PATH}`);
db.close();
process.exit(0);
