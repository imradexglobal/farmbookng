/**
 * Production Backfill Script: Computes summaries/farmTotals from live Firestore data.
 * Safe & idempotent: reads live Firestore collections (including any new prod records)
 * and writes summaries/farmTotals.
 *
 * Usage:
 *   node migration/4_backfill_summaries.mjs --email <adminEmail> --password <adminPassword>
 */
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDocs, getFirestore, setDoc } from 'firebase/firestore';

const rawArgs = process.argv.slice(2);
function getArgVal(flag) {
  const idx = rawArgs.indexOf(flag);
  return idx >= 0 && idx + 1 < rawArgs.length ? rawArgs[idx + 1] : null;
}

const email = getArgVal('--email') || process.env.ADMIN_EMAIL;
const password = getArgVal('--password') || process.env.ADMIN_PASSWORD;

if (!email || !password) {
  console.error('Usage: node migration/4_backfill_summaries.mjs --email <email> --password <password>');
  process.exit(1);
}

const app = initializeApp({
  apiKey: process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || '',
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '',
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.VITE_FIREBASE_APP_ID || '',
});

const auth = getAuth(app);
await signInWithEmailAndPassword(auth, email, password);
const db = getFirestore(app);

async function fetchAll(name) {
  const snap = await getDocs(collection(db, name));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function extractPenFromBatchId(batchId) {
  const idx = String(batchId).lastIndexOf('-');
  return idx >= 0 ? String(batchId).slice(idx + 1).trim() : String(batchId);
}

function extractPenFromProductName(productName) {
  const idx = String(productName).indexOf('(');
  return idx > 0 ? String(productName).slice(0, idx).trim() : String(productName).trim();
}

console.log('Reading live collections from farmbookng...');
const [batches, dailyRecords, orders, payments, customers] = await Promise.all([
  fetchAll('batches'),
  fetchAll('dailyRecords'),
  fetchAll('orders'),
  fetchAll('payments'),
  fetchAll('customersVendors'),
]);

console.log(`Loaded: ${batches.length} batches, ${dailyRecords.length} dailyRecords, ${orders.length} orders, ${payments.length} payments, ${customers.length} customers`);

// 1. Batch Balances
const batchBalances = {};
for (const b of batches) {
  batchBalances[b.batchId] = {
    closingBalance: Number(b.quantityReceived || 0),
    totalMortality: 0,
    totalCulled: 0,
    totalSold: 0,
    totalLab: 0,
    totalReconciliation: 0,
    latestRecordDate: b.receivedDate || '',
  };
}

// 2. Egg Store & Feed/Med Lots
const eggStoreByPen = {};
const feedLots = {};
const medLots = {};

for (const r of dailyRecords) {
  const bb = batchBalances[r.batchId];
  if (bb) {
    const mort = Number(r.mortality || 0);
    const cull = Number(r.culled || 0);
    const sold = Number(r.sold || 0);
    const lab = Number(r.lab || 0);
    const rec = Number(r.reconciliation || 0);
    bb.totalMortality += mort;
    bb.totalCulled += cull;
    bb.totalSold += sold;
    bb.totalLab += lab;
    bb.totalReconciliation += rec;
    bb.closingBalance = bb.closingBalance - mort - cull - sold - lab + rec;
    if (r.recordDate && r.recordDate > bb.latestRecordDate) {
      bb.latestRecordDate = r.recordDate;
    }
  }

  if (r.eggProduction) {
    const pen = extractPenFromBatchId(r.batchId);
    if (!eggStoreByPen[pen]) eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
    const eggs = Number(r.eggProduction.cratesProduced || 0) * 30 + Number(r.eggProduction.piecesProduced || 0);
    eggStoreByPen[pen].producedEggs += eggs;
  }

  for (const f of r.feedUsage || []) {
    if (!f.productUniqueId) continue;
    if (!feedLots[f.productUniqueId]) feedLots[f.productUniqueId] = { purchased: 0, used: 0, balance: 0 };
    feedLots[f.productUniqueId].used += Number(f.bagUsed || 0);
  }

  for (const m of r.medicationUsage || []) {
    if (!m.productUniqueId) continue;
    if (!medLots[m.productUniqueId]) medLots[m.productUniqueId] = { category: m.category || '', purchased: 0, used: 0, balance: 0 };
    medLots[m.productUniqueId].used += Number(m.qtyUsed || 0);
  }
}

// 3. Orders (Egg Sales + Feed/Med Purchases + Customer Purchases)
const customerBalances = {};
for (const c of customers) {
  customerBalances[String(c.customerId)] = {
    totalPurchased: 0,
    totalPaid: 0,
    netBalance: Number(c.openingBalance || 0),
  };
}

for (const o of orders) {
  const cid = String(o.customerId ?? '');
  if (customerBalances[cid]) {
    customerBalances[cid].totalPurchased += Number(o.totalAmount || 0);
    customerBalances[cid].netBalance -= Number(o.totalAmount || 0);
  }

  if (o.orderType === 'Sale') {
    for (const it of o.items || []) {
      if (String(it.productName || '').startsWith('Pen ')) {
        const pen = extractPenFromProductName(it.productName);
        if (!eggStoreByPen[pen]) eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
        eggStoreByPen[pen].soldEggs += Math.round(Number(it.quantity || 0) * 30);
      }
    }
  } else if (o.orderType === 'Purchase') {
    for (const it of o.items || []) {
      const uid = it.productUniqueId;
      if (!uid) continue;
      if (it.category === 'Feed') {
        if (!feedLots[uid]) feedLots[uid] = { purchased: 0, used: 0, balance: 0 };
        feedLots[uid].purchased += Number(it.quantity || 0);
      } else if (!['Egg', 'Other'].includes(it.category)) {
        if (!medLots[uid]) medLots[uid] = { category: it.category || '', purchased: 0, used: 0, balance: 0 };
        medLots[uid].purchased += Number(it.quantity || 0);
      }
    }
  }
}

for (const p of payments) {
  const cid = String(p.customerId ?? '');
  if (customerBalances[cid]) {
    customerBalances[cid].totalPaid += Number(p.amountPaid || 0);
    customerBalances[cid].netBalance += Number(p.amountPaid || 0);
  }
}

for (const pen of Object.keys(eggStoreByPen)) {
  eggStoreByPen[pen].balanceEggs = eggStoreByPen[pen].producedEggs - eggStoreByPen[pen].soldEggs;
}
for (const uid of Object.keys(feedLots)) {
  feedLots[uid].balance = feedLots[uid].purchased - feedLots[uid].used;
}
for (const uid of Object.keys(medLots)) {
  medLots[uid].balance = medLots[uid].purchased - medLots[uid].used;
}

const summaryPayload = {
  updatedAt: new Date().toISOString(),
  counts: {
    batches: batches.length,
    dailyRecords: dailyRecords.length,
    orders: orders.length,
    payments: payments.length,
    customers: customers.length,
  },
  batchBalances,
  eggStoreByPen,
  feedLots,
  medLots,
  customerBalances,
};

await setDoc(doc(db, 'summaries', 'farmTotals'), summaryPayload);
console.log('Successfully backfilled summaries/farmTotals!');
process.exit(0);
