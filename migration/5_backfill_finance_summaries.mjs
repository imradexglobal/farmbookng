/**
 * Production Finance & Inventory Valuation Backfill Script.
 * Reads live Firestore collections from farmbookng and updates summaries/farmTotals
 * with lot unitCost, purchasedCost, usedCost, stockValue, batchFinancials, and financeTotals.
 *
 * Usage:
 *   node migration/5_backfill_finance_summaries.mjs --email <email> --password <password>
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
  console.error('Usage: node migration/5_backfill_finance_summaries.mjs --email <email> --password <password>');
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
const [batches, dailyRecords, orders, payments, customers, expenses] = await Promise.all([
  fetchAll('batches'),
  fetchAll('dailyRecords'),
  fetchAll('orders'),
  fetchAll('payments'),
  fetchAll('customersVendors'),
  fetchAll('expenses'),
]);

const batchBalances = {};
const batchFinancials = {};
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
  batchFinancials[b.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
}

const eggStoreByPen = {};
const feedLots = {};
const medLots = {};
const feedKeyByLower = new Map();
const medKeyByLower = new Map();

const customerBalances = {};
for (const c of customers) {
  customerBalances[String(c.customerId)] = {
    totalPurchased: 0,
    totalPaid: 0,
    netBalance: Number(c.openingBalance || 0),
  };
}

const financeTotals = {
  totalSales: 0,
  totalPurchases: 0,
  totalExpenses: 0,
  totalPaymentsReceived: 0,
  bankInflow: 0,
  cashInflow: 0,
};

// 1. Process Orders first so we know every lot's exact unitCost
for (const o of orders) {
  const amt = Number(o.totalAmount || 0);
  if (o.orderType === 'Sale') financeTotals.totalSales += amt;
  else if (o.orderType === 'Purchase') financeTotals.totalPurchases += amt;

  const cid = String(o.customerId ?? '');
  if (customerBalances[cid]) {
    customerBalances[cid].totalPurchased += amt;
    customerBalances[cid].netBalance -= amt;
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
      const qty = Number(it.quantity || 0);
      const total = Number(it.totalPrice || 0);
      const unitCost = qty > 0 ? total / qty : Number(it.unitPrice || 0);

      if (it.category === 'Feed') {
        if (!feedLots[uid]) {
          feedLots[uid] = { productName: it.productName || uid, purchased: 0, used: 0, balance: 0, unitCost, purchasedCost: 0, usedCost: 0, stockValue: 0 };
          feedKeyByLower.set(uid.toLowerCase(), uid);
        }
        feedLots[uid].purchased += qty;
        feedLots[uid].purchasedCost += total;
        if (unitCost > 0) feedLots[uid].unitCost = unitCost;
      } else if (!['Egg', 'Other'].includes(it.category)) {
        if (!medLots[uid]) {
          medLots[uid] = { productName: it.productName || uid, category: it.category || '', purchased: 0, used: 0, balance: 0, unitCost, purchasedCost: 0, usedCost: 0, stockValue: 0 };
          medKeyByLower.set(uid.toLowerCase(), uid);
        }
        medLots[uid].purchased += qty;
        medLots[uid].purchasedCost += total;
        if (unitCost > 0) medLots[uid].unitCost = unitCost;
      }
    }
  }
}

// 2. Process Daily Records (matching lots case-insensitively)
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
    if (r.recordDate && r.recordDate > bb.latestRecordDate) bb.latestRecordDate = r.recordDate;
  }

  if (!batchFinancials[r.batchId]) batchFinancials[r.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
  const bf = batchFinancials[r.batchId];

  if (r.eggProduction) {
    const pen = extractPenFromBatchId(r.batchId);
    if (!eggStoreByPen[pen]) eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
    eggStoreByPen[pen].producedEggs += Number(r.eggProduction.cratesProduced || 0) * 30 + Number(r.eggProduction.piecesProduced || 0);
  }

  for (const f of r.feedUsage || []) {
    if (!f.productUniqueId) continue;
    const key = feedKeyByLower.get(f.productUniqueId.toLowerCase()) || f.productUniqueId;
    if (!feedLots[key]) {
      feedLots[key] = { productName: key, purchased: 0, used: 0, balance: 0, unitCost: 0, purchasedCost: 0, usedCost: 0, stockValue: 0 };
    }
    const bags = Number(f.bagUsed || 0);
    const cost = bags * (feedLots[key].unitCost || 0);
    feedLots[key].used += bags;
    feedLots[key].usedCost += cost;
    bf.feedCost += cost;
  }

  for (const m of r.medicationUsage || []) {
    if (!m.productUniqueId) continue;
    const key = medKeyByLower.get(m.productUniqueId.toLowerCase()) || m.productUniqueId;
    if (!medLots[key]) {
      medLots[key] = { productName: key, category: m.category || '', purchased: 0, used: 0, balance: 0, unitCost: 0, purchasedCost: 0, usedCost: 0, stockValue: 0 };
    }
    const qty = Number(m.qtyUsed || 0);
    const cost = qty * (medLots[key].unitCost || 0);
    medLots[key].used += qty;
    medLots[key].usedCost += cost;
    bf.medCost += cost;
  }
}

// 3. Process Payments & Expenses
for (const p of payments) {
  const amt = Number(p.amountPaid || 0);
  const cid = String(p.customerId ?? '');
  if (customerBalances[cid]) {
    customerBalances[cid].totalPaid += amt;
    customerBalances[cid].netBalance += amt;
  }
  financeTotals.totalPaymentsReceived += amt;
  if (String(p.paymentChannel || '').toLowerCase() === 'cash') financeTotals.cashInflow += amt;
  else financeTotals.bankInflow += amt;
}

for (const e of expenses) {
  const amt = Number(e.amount || 0);
  financeTotals.totalExpenses += amt;
  if (e.batchId) {
    if (!batchFinancials[e.batchId]) batchFinancials[e.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
    batchFinancials[e.batchId].operatingExpenses += amt;
  }
}

for (const pen of Object.keys(eggStoreByPen)) {
  eggStoreByPen[pen].balanceEggs = eggStoreByPen[pen].producedEggs - eggStoreByPen[pen].soldEggs;
}
for (const uid of Object.keys(feedLots)) {
  feedLots[uid].balance = feedLots[uid].purchased - feedLots[uid].used;
  feedLots[uid].stockValue = feedLots[uid].balance * (feedLots[uid].unitCost || 0);
}
for (const uid of Object.keys(medLots)) {
  medLots[uid].balance = medLots[uid].purchased - medLots[uid].used;
  medLots[uid].stockValue = medLots[uid].balance * (medLots[uid].unitCost || 0);
}

await setDoc(doc(db, 'summaries', 'farmTotals'), {
  updatedAt: new Date().toISOString(),
  counts: {
    batches: batches.length,
    dailyRecords: dailyRecords.length,
    orders: orders.length,
    payments: payments.length,
    customers: customers.length,
    expenses: expenses.length,
  },
  batchBalances,
  eggStoreByPen,
  feedLots,
  medLots,
  customerBalances,
  batchFinancials,
  financeTotals,
});

console.log('Finance & Inventory Valuation Backfill COMPLETE!');
console.log('Finance Totals:', financeTotals);
process.exit(0);
