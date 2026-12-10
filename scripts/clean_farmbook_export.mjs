import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';

const source = process.argv[2] ?? 'C:/Users/USER/Downloads/FarmBook_Database_Export_2026-12-04.db';
const output = process.argv[3] ?? 'C:/Users/USER/Downloads/FarmBook_Database_Export_2026-12-04_CLEANED.db';
const cutoff = '2026-12-02';
const eggPrice = 5200;
const eggSaleInvoice = 'ADJUST-2026-12-02-WALKIN-EGG-CLEARANCE';
const reportPath = path.resolve('audit-cleaned-export-2026-12-02.json');

const SQL = await initSqlJs({ locateFile: (file) => `./node_modules/sql.js/dist/${file}` });
const db = new SQL.Database(fs.readFileSync(source));
db.run('PRAGMA foreign_keys = ON');

function rows(sql, params = []) {
  const statement = db.prepare(sql);
  statement.bind(params);
  const result = [];
  while (statement.step()) result.push(statement.getAsObject());
  statement.free();
  return result;
}
function one(sql, params = []) { return rows(sql, params)[0] ?? null; }
function exec(sql, params = []) {
  const statement = db.prepare(sql);
  statement.run(params);
  statement.free();
}
function round(value, decimals = 6) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

const before = {
  activeFeed: rows(`
    select b.buildingName, b.batchId, f.dailyRecordId, f.rowIndex, d.recordDate,
           f.productUniqueId, f.bagUsed, f.kilogramsUsed
    from Batches b
    join DailyRecords d on d.batchId = b.batchId
    join FeedUsage f on f.dailyRecordId = d.id
    where b.active = 1 and d.recordDate <= ?
    order by b.buildingName, d.recordDate, f.rowIndex
  `, [cutoff]),
  eggStore: rows(`
    with produced as (
      select substr(b.buildingName, 5) as pen,
             sum(coalesce(e.cratesProduced, 0) * 30 + coalesce(e.piecesProduced, 0)) as eggs
      from DailyRecords d
      join Batches b on b.batchId = d.batchId
      left join DailyEggProduction e on e.dailyRecordId = d.id
      where d.recordDate <= ?
      group by b.buildingName
    ), sold as (
      select substr(oi.productName, 5, instr(oi.productName, ' (') - 5) as pen,
             sum(case when o.orderType = 'Sale' then round(oi.quantity * 30)
                      when o.orderType = 'Return' then -round(oi.quantity * 30)
                      else 0 end) as eggs
      from Orders o
      join OrderItems oi on oi.orderId = o.id
      where oi.category = 'Egg'
        and o.recordDate <= ?
        and coalesce(o.status, '') not in ('Cancelled', 'Draft')
      group by pen
    )
    select coalesce(produced.pen, sold.pen) as pen,
           coalesce(produced.eggs, 0) as producedEggs,
           coalesce(sold.eggs, 0) as soldEggs,
           coalesce(produced.eggs, 0) - coalesce(sold.eggs, 0) as balanceEggs
    from produced
    full outer join sold on sold.pen = produced.pen
    order by pen
  `, [cutoff, cutoff]),
};

// The supplied export has the bag count in kilogramsUsed for active batches.
// Treat that original kilogramsUsed value as authoritative, then store both
// measures consistently: bagUsed = original kilogramsUsed and kilogramsUsed = bags * 25.
for (const item of before.activeFeed) {
  const bagCount = Number(item.kilogramsUsed);
  exec(`update FeedUsage set kilogramsUsed = ? where dailyRecordId = ? and rowIndex = ?`, [
    round(bagCount * 25, 6), item.dailyRecordId, item.rowIndex,
  ]);
  exec(`update FeedUsage set bagUsed = ? where dailyRecordId = ? and rowIndex = ?`, [
    round(bagCount, 6), item.dailyRecordId, item.rowIndex,
  ]);
}

const correctedFeedBags = round(before.activeFeed.reduce((sum, item) => sum + Number(item.kilogramsUsed), 0), 6);
const layerPurchase = one(`
  select o.id, oi.itemIndex, oi.unitPrice
  from Orders o join OrderItems oi on oi.orderId = o.id
  where o.invoiceId = 'IMPORT-HIST-2026-09-27-LAYER-MASH' and o.orderType = 'Purchase'
  order by oi.itemIndex limit 1
`);
if (!layerPurchase) throw new Error('The existing historical Ch Layer Mash purchase was not found.');
const correctedFeedPurchaseTotal = round(correctedFeedBags * Number(layerPurchase.unitPrice), 2);
exec(`update OrderItems set quantity = ?, totalPrice = ? where orderId = ? and itemIndex = ?`, [
  correctedFeedBags, correctedFeedPurchaseTotal, layerPurchase.id, layerPurchase.itemIndex,
]);
exec(`update Orders set totalAmount = ? where id = ?`, [correctedFeedPurchaseTotal, layerPurchase.id]);

const balances = before.eggStore
  .map((item) => ({ pen: String(item.pen), balanceEggs: Number(item.balanceEggs) }))
  .filter((item) => item.balanceEggs > 0 && item.balanceEggs % 30 === 0);
const nonCrateEggBalances = before.eggStore.filter((item) => Number(item.balanceEggs) > 0 && Number(item.balanceEggs) % 30 !== 0);
if (nonCrateEggBalances.length) {
  throw new Error(`Positive egg balances not divisible into whole crates: ${JSON.stringify(nonCrateEggBalances)}`);
}

const walkin = one(`select customerId from CustomersVendors where lower(trim(companyName)) = 'walkin customer'`)
  ?? one(`select customerId from CustomersVendors where lower(trim(companyName)) = 'walkin'`);
if (!walkin) throw new Error('Walkin customer was not found in CustomersVendors.');

const existing = one(`select id, purchaseId from Orders where invoiceId = ?`, [eggSaleInvoice]);
const saleId = existing?.purchaseId ?? (Number(one('select coalesce(max(purchaseId), 0) as maxId from Orders').maxId) + 1);
const orderId = existing?.id ?? String(saleId);
const notes = 'Clearance of all egg store balances by pen through 2026-12-02 to Walkin Customer at 5200 per crate, using Big egg products.';
if (existing) {
  exec('delete from OrderItems where orderId = ?', [orderId]);
  exec('delete from OrderStockMovements where orderId = ?', [orderId]);
  exec(`update Orders set recordDate = ?, orderType = 'Sale', customerId = ?, partyType = 'customer',
    status = 'Posted', dueDate = null, deliveredBy = '', invoiceId = ?, notes = ?, totalAmount = 0, returnOfInvoiceId = null
    where id = ?`, [cutoff, walkin.customerId, eggSaleInvoice, notes, orderId]);
} else {
  exec(`insert into Orders
    (id, purchaseId, recordDate, orderType, customerId, partyType, status, dueDate, deliveredBy, invoiceId, notes, totalAmount, returnOfInvoiceId)
    values (?, ?, ?, 'Sale', ?, 'customer', 'Posted', null, '', ?, ?, 0, null)`,
    [orderId, saleId, cutoff, walkin.customerId, eggSaleInvoice, notes]);
}

const saleItems = balances.map((item, index) => {
  const quantity = round(item.balanceEggs / 30, 6);
  const productName = `Pen ${item.pen} (Big egg)`;
  const product = one(`select productName from Products where productName = ? and category = 'Egg'`, [productName]);
  if (!product) throw new Error(`Missing egg product: ${productName}`);
  const productUniqueId = `${productName}_${saleId}`;
  const totalPrice = round(quantity * eggPrice, 2);
  exec(`insert into OrderItems
    (orderId, itemIndex, detailsId, productName, productUniqueId, category, quantity, unitPrice, discount, totalPrice)
    values (?, ?, ?, ?, ?, 'Egg', ?, ?, 0, ?)`,
  [orderId, index, null, productName, productUniqueId, quantity, eggPrice, totalPrice]);
  exec(`insert into OrderStockMovements (orderId, rowIndex, stockMovementId) values (?, ?, ?)`,
    [orderId, index, `${orderId}__${index}`]);
  return { productName, productUniqueId, category: 'Egg', quantity, unitPrice: eggPrice, discount: 0, totalPrice };
});
const totalAmount = round(saleItems.reduce((sum, item) => sum + item.totalPrice, 0), 2);
exec('update Orders set totalAmount = ? where id = ?', [totalAmount, orderId]);

const afterFeed = rows(`
  select b.buildingName, round(sum(f.bagUsed), 6) as bagUsed,
         round(sum(f.kilogramsUsed), 6) as kilogramsUsed,
         round(sum(f.bagUsed) * 25, 6) as expectedKilograms
  from Batches b
  join DailyRecords d on d.batchId = b.batchId
  join FeedUsage f on f.dailyRecordId = d.id
  where b.active = 1 and d.recordDate <= ?
  group by b.buildingName order by b.buildingName
`, [cutoff]);
const afterEgg = rows(`
  with produced as (
    select substr(b.buildingName, 5) as pen,
           sum(coalesce(e.cratesProduced, 0) * 30 + coalesce(e.piecesProduced, 0)) as eggs
    from DailyRecords d join Batches b on b.batchId = d.batchId
    left join DailyEggProduction e on e.dailyRecordId = d.id
    where d.recordDate <= ? group by b.buildingName
  ), sold as (
    select substr(oi.productName, 5, instr(oi.productName, ' (') - 5) as pen,
           sum(case when o.orderType = 'Sale' then round(oi.quantity * 30)
                    when o.orderType = 'Return' then -round(oi.quantity * 30) else 0 end) as eggs
    from Orders o join OrderItems oi on oi.orderId = o.id
    where oi.category = 'Egg' and o.recordDate <= ?
      and coalesce(o.status, '') not in ('Cancelled', 'Draft') group by pen
  )
  select coalesce(produced.pen, sold.pen) as pen,
         coalesce(produced.eggs, 0) - coalesce(sold.eggs, 0) as balanceEggs
  from produced full outer join sold on sold.pen = produced.pen order by pen
`, [cutoff, cutoff]);

const integrity = one('pragma integrity_check')?.integrity_check ?? one('pragma integrity_check')?.['integrity_check'];
const fkErrors = db.exec('pragma foreign_key_check');
const badFeed = afterFeed.filter((item) => Math.abs(Number(item.kilogramsUsed) - Number(item.expectedKilograms)) > 0.000001);
const badEgg = afterEgg.filter((item) => Math.abs(Number(item.balanceEggs)) > 0.000001);
if (integrity !== 'ok' || fkErrors.length || badFeed.length || badEgg.length) {
  throw new Error(`Validation failed: integrity=${integrity}, fkErrors=${fkErrors.length}, badFeed=${badFeed.length}, badEgg=${badEgg.length}`);
}

const bytes = db.export();
fs.writeFileSync(output, Buffer.from(bytes));
const report = {
  source, output, cutoff, eggPrice,
  activeFeedRowsNormalized: before.activeFeed.length,
  correctedFeedPurchase: { orderId: layerPurchase.id, quantityBags: correctedFeedBags, unitPrice: Number(layerPurchase.unitPrice), totalPrice: correctedFeedPurchaseTotal },
  activeFeedBefore: before.activeFeed,
  activeFeedAfter: afterFeed,
  eggBalancesBefore: before.eggStore,
  eggClearanceSale: { orderId, saleId, invoiceId: eggSaleInvoice, customerId: walkin.customerId, items: saleItems, totalAmount },
  eggBalancesAfter: afterEgg,
  validation: { integrity, foreignKeyErrors: fkErrors.length, feedUnitErrors: badFeed.length, eggBalanceErrors: badEgg.length },
};
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ output, reportPath, activeFeedRowsNormalized: before.activeFeed.length, clearanceItems: saleItems.length, totalAmount, validation: report.validation }, null, 2));
db.close();
