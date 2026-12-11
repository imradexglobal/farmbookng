import { userFriendlyError } from '../utils/userFriendlyError';
import { useEffect, useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { formatDisplayDate } from '../utils/farmCalculations';
import { DatabaseWorkbookPanel } from '../components/DatabaseWorkbookPanel';
import { PageHeader } from '../components/ui/PageHeader';
import {
  getAllDailyRecords,
  getAllOrders,
  getBatches,
  getCustomersVendors,
  getProducts,
  rebuildFarmSummaries,
  saveCustomerVendor,
  saveDailyRecord,
  saveOrder,
} from '../services/firestoreService';
import type { CustomerVendor, DailyRecord, OrderItem } from '../types/farm';
import { isFeedItem } from '../utils/inventoryCategories';
import {
  buildHistoricalInvoiceIds,
  computeHistoricalPenCrates,
  findEggProductForPen,
  groupHistoricalBatchPlans,
  matchHistoricalBatch,
  parseHistoricalTsv,
  resolveUnitIdForBuilding,
  type HistoricalBatchPlan,
  type HistoricalSourceRow,
} from '../utils/historicalTsvImport';

function numberSequence<T>(values: T[], key: (value: T) => number) {
  return Math.max(0, ...values.map(key).filter(Number.isFinite)) + 1;
}

function emptyCustomer(customerId: number): Omit<CustomerVendor, 'id'> {
  return {
    customerId,
    companyName: 'Walkin',
    contactPerson: '',
    businessPhone: '',
    homePhone: '',
    address: '',
    city: '',
    notes: 'Walk-in customer created for historical egg sales import.',
    openingBalance: 0,
    partyType: 'customer',
  };
}

export function HistoricalBatchImportPage() {
  const { profile, activeTenantId, hasPerm, isAdmin } = useAuth();
  const canImportDatabase = isAdmin || hasPerm('can_manage_database_imports');
  const { refreshSummariesAndRecent, batches: cachedBatches, products, farmConfig } = useFarmData();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<HistoricalSourceRow[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const [feedProductId, setFeedProductId] = useState('');
  const [feedUnitCost, setFeedUnitCost] = useState(14950);
  const [eggUnitPrice, setEggUnitPrice] = useState(5200);
  const [mobileSection, setMobileSection] = useState<'sqlite' | 'tsv'>('sqlite');

  useEffect(() => {
    setFileName('');
    setRows([]);
    setError('');
    setStatus('');
    setFeedProductId('');
  }, [activeTenantId]);

  const eggsPerCrate = farmConfig?.settings.eggsPerCrate || 30;
  const kgPerFeedBag = farmConfig?.settings.kgPerFeedBag || 25;
  const currencySymbol = farmConfig?.settings.currencySymbol || '₦';

  const feedProducts = useMemo(() => {
    return products
      .filter((product) => isFeedItem(product))
      .sort((a, b) => {
        const aLayer = /layer mash/i.test(a.productName) ? 0 : 1;
        const bLayer = /layer mash/i.test(b.productName) ? 0 : 1;
        return aLayer - bLayer || a.productName.localeCompare(b.productName);
      });
  }, [products]);

  const feedKg = useMemo(() => rows.reduce((sum, row) => sum + row.feedKg, 0), [rows]);
  const crateSummary = useMemo(
    () => computeHistoricalPenCrates(rows, eggsPerCrate),
    [rows, eggsPerCrate]
  );
  const crateEquivalent = useMemo(
    () => Number((crateSummary.totalEggs / eggsPerCrate).toFixed(2)),
    [crateSummary.totalEggs, eggsPerCrate]
  );
  const batchPlans = useMemo<HistoricalBatchPlan[]>(
    () => groupHistoricalBatchPlans(rows, cachedBatches),
    [rows, cachedBatches]
  );
  const invoiceBounds = useMemo(() => buildHistoricalInvoiceIds(rows), [rows]);
  const hasUnmatchedBatches = useMemo(
    () => batchPlans.some((plan) => !plan.batch),
    [batchPlans]
  );

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setStatus('');
    setRows([]);
    setFileName(file.name);
    try {
      const parsed = parseHistoricalTsv(await file.text());
      setRows(parsed);
    } catch (err) {
      setError(userFriendlyError(err, 'read the selected file'));
    }
  }

  async function runImport() {
    if (!profile || !canImportDatabase) return setError('Database import permission is required.');
    if (!rows.length) return setError('Select and review a valid tab-separated production file first.');
    setRunning(true);
    setError('');
    setStatus('Loading current farm records…');
    try {
      const [batches, liveProducts, customers, records, orders] = await Promise.all([
        getBatches(),
        getProducts(),
        getCustomersVendors(),
        getAllDailyRecords(),
        getAllOrders(),
      ]);

      const feed = liveProducts.find((product) => product.id === feedProductId);
      if (feedKg > 0 && (!feed || !isFeedItem(feed))) {
        throw new Error('Choose a valid Feed product from the catalog.');
      }

      const plans = batchPlans.map((plan) => {
        const batch = matchHistoricalBatch(plan, batches);
        if (!batch) {
          throw new Error(
            `Cannot find the registered ${plan.pen} batch received ${plan.receivedDate} with age ${plan.ageAtArrival}. Register the batch first in Flocks & Batches.`
          );
        }
        return { ...plan, batch };
      });

      const eggProductsByPen = new Map<string, ReturnType<typeof findEggProductForPen>>();
      for (const plan of plans) {
        const { totalEggs, wholeCrates, remainderPieces, isWholeCrates } = computeHistoricalPenCrates(
          plan.rows,
          eggsPerCrate
        );
        if (totalEggs > 0) {
          if (!isWholeCrates) {
            throw new Error(
              `${plan.pen} has ${remainderPieces} extra egg pieces (${wholeCrates} crates + ${remainderPieces}p) that do not make whole ${eggsPerCrate}-egg crates. The POS cannot record a fractional crate sale.`
            );
          }
          const eggProduct = findEggProductForPen(plan.pen, liveProducts);
          if (!eggProduct) {
            throw new Error(`Catalog egg product for ${plan.pen} (e.g. "${plan.pen} (Big egg)") is missing.`);
          }
          eggProductsByPen.set(plan.pen, eggProduct);
        }
      }

      const existingDaily = new Map(records.map((record) => [`${record.batchId}|${record.recordDate}`, record]));
      const conflicts = rows.filter((row) => {
        const batch = plans.find((plan) => plan.pen === row.pen)?.batch;
        const existing = batch ? existingDaily.get(`${batch.batchId}|${row.date}`) : undefined;
        return existing && existing.id !== `hist_${batch!.batchId.replace(/[^A-Za-z0-9_-]/g, '_')}_${row.date}`;
      });
      if (conflicts.length) {
        throw new Error(
          `${conflicts.length} batch/date records already exist outside this import. Remove duplicates from the file or resolve them before continuing.`
        );
      }

      const { firstDate, lastDate, purchaseInvoiceId, saleInvoiceId } = buildHistoricalInvoiceIds(rows);

      const walkIn = customers.find((customer) => customer.companyName.trim().toLowerCase() === 'walkin');
      const customerId = walkIn?.customerId ?? numberSequence(customers, (customer) => customer.customerId);
      if (!walkIn) {
        await saveCustomerVendor(emptyCustomer(customerId), String(customerId), profile.email, profile.role, true);
      }

      const existingPurchase = orders.find(
        (order) => order.invoiceId === purchaseInvoiceId && order.orderType === 'Purchase'
      );
      let purchaseId = existingPurchase?.purchaseId ?? numberSequence(orders, (order) => order.purchaseId);
      let feedLotId = existingPurchase?.items[0]?.productUniqueId ?? '';

      if (feedKg > 0 && feed) {
        if (existingPurchase && existingPurchase.items[0]?.productName !== feed.productName) {
          throw new Error(
            `A prior import purchase (${purchaseInvoiceId}) already exists for ${existingPurchase.items[0]?.productName}. Select the same feed product before resuming.`
          );
        }
        feedLotId = existingPurchase?.items[0]?.productUniqueId ?? `${feed.productName}_${purchaseId}`;
        const bagQty = Number((feedKg / kgPerFeedBag).toFixed(4));
        const totalCost = Number((bagQty * feedUnitCost).toFixed(2));
        const purchaseItems: OrderItem[] = [
          {
            productName: feed.productName,
            productUniqueId: feedLotId,
            category: feed.category,
            quantity: bagQty,
            unitPrice: feedUnitCost,
            discount: 0,
            totalPrice: totalCost,
          },
        ];
        if (!existingPurchase) {
          await saveOrder(
            {
              purchaseId,
              recordDate: firstDate,
              orderType: 'Purchase',
              customerId: null,
              partyType: 'supplier',
              status: 'Posted',
              dueDate: null,
              deliveredBy: '',
              invoiceId: purchaseInvoiceId,
              notes: `Historical ${feed.productName} stock for ${fileName}; quantity equals supplied feed use through ${lastDate}. Supplier not specified.`,
              totalAmount: totalCost,
              items: purchaseItems,
            },
            String(purchaseId),
            profile.email,
            profile.role,
            true
          );
        }
      }

      let dailyId = numberSequence(records, (record) => record.dailyRecordId);
      const orderedRows = [...rows].sort(
        (a, b) => a.date.localeCompare(b.date) || a.pen.localeCompare(b.pen, undefined, { numeric: true })
      );
      let savedCount = 0;
      for (const row of orderedRows) {
        const plan = plans.find((candidate) => candidate.pen === row.pen)!;
        const batch = plan.batch!;
        const entryId = `hist_${batch.batchId.replace(/[^A-Za-z0-9_-]/g, '_')}_${row.date}`;
        if (existingDaily.has(`${batch.batchId}|${row.date}`)) {
          savedCount += 1;
          setStatus(`Already saved ${savedCount} of ${orderedRows.length} daily records…`);
          continue;
        }
        const now = new Date().toISOString();
        const resolvedUnitId = batch.unitId ?? resolveUnitIdForBuilding(batch.buildingName, farmConfig?.structure);
        const bagUsed = Number((row.feedKg / kgPerFeedBag).toFixed(4));
        const record: Omit<DailyRecord, 'id'> = {
          dailyRecordId: dailyId++,
          batchId: batch.batchId,
          ...(resolvedUnitId ? { unitId: resolvedUnitId } : {}),
          unitName: batch.buildingName,
          recordDate: row.date,
          reconciliation: 0,
          actualFlockCount: 0,
          mortality: row.mortality,
          culled: 0,
          sold: 0,
          lab: 0,
          waterIntakeLiters: 0,
          temperatureC: 0,
          humidity: 0,
          bodyWeightG: row.bodyWeight || null,
          bodyWeightUnit: 'g',
          dayLengthMin: 0,
          notes: 'Imported from supplied historical production data.',
          eggProduction: {
            cratesProduced: row.crates,
            piecesProduced: row.pieces,
            crackedProduced: 0,
            damagedProduced: 0,
            eggWeight: row.eggWeight || null,
          },
          eggCollections: [
            {
              collectionId: entryId,
              label: 'Daily total',
              collectionTime: '12:00',
              cratesProduced: row.crates,
              piecesProduced: row.pieces,
              crackedProduced: 0,
              damagedProduced: 0,
              eggWeight: row.eggWeight || null,
              recordedBy: profile.displayName || profile.email,
              recordedByUid: profile.uid,
              recordedAt: now,
            },
          ],
          mortalityLogs:
            row.mortality > 0
              ? [
                  {
                    entryId,
                    eventType: 'mortality',
                    count: row.mortality,
                    period: 'daily',
                    reason: 'As recorded in supplied data',
                    note: '',
                  },
                ]
              : [],
          feedUsage:
            row.feedKg > 0 && feedLotId
              ? [{ productUniqueId: feedLotId, bagUsed, kilogramsUsed: row.feedKg }]
              : [],
          medicationUsage: [],
          approvalStatus: 'approved',
          approvedBy: profile.email,
          approvedAt: now,
          recordedBy: profile.displayName || profile.email,
          recordedByUid: profile.uid,
        };
        await saveDailyRecord(record, entryId, profile.email, profile.role, true);
        savedCount += 1;
        setStatus(`Saved ${savedCount} of ${orderedRows.length} daily records…`);
      }

      const existingSale = orders.find(
        (order) => order.invoiceId === saleInvoiceId && order.orderType === 'Sale'
      );
      const saleId = existingSale?.purchaseId ?? Math.max(0, purchaseId, ...orders.map((order) => order.purchaseId)) + 1;
      const saleItems: OrderItem[] = [];
      for (const plan of plans) {
        const { wholeCrates } = computeHistoricalPenCrates(plan.rows, eggsPerCrate);
        if (wholeCrates <= 0) continue;
        const product = eggProductsByPen.get(plan.pen);
        if (!product) {
          throw new Error(`Catalog egg product for ${plan.pen} is missing.`);
        }
        saleItems.push({
          productName: product.productName,
          productUniqueId: `${product.productName}_${saleId}`,
          category: product.category,
          quantity: wholeCrates,
          unitPrice: eggUnitPrice,
          discount: 0,
          totalPrice: Number((wholeCrates * eggUnitPrice).toFixed(2)),
        });
      }

      if (!existingSale && saleItems.length > 0) {
        await saveOrder(
          {
            purchaseId: saleId,
            recordDate: lastDate,
            orderType: 'Sale',
            customerId,
            partyType: 'customer',
            status: 'Posted',
            dueDate: null,
            deliveredBy: '',
            invoiceId: saleInvoiceId,
            notes: `Sale of all supplied production through ${lastDate} to Walkin. Egg pieces aggregated into whole ${eggsPerCrate}-egg crates.`,
            totalAmount: Number(saleItems.reduce((sum, item) => sum + item.totalPrice, 0).toFixed(2)),
            items: saleItems,
          },
          String(saleId),
          profile.email,
          profile.role,
          true
        );
      }

      await rebuildFarmSummaries({ eggsPerCrate });
      await refreshSummariesAndRecent();
      setStatus(
        `Import complete: ${plans.length} batches matched, ${orderedRows.length} daily records${
          feedKg > 0 ? ', one feed purchase' : ''
        }${saleItems.length > 0 ? ', one Walkin egg sale' : ''}.`
      );
    } catch (err) {
      setError(userFriendlyError(err, 'import production records'));
      setStatus('Import stopped. Review the error and current records before retrying.');
    } finally {
      setRunning(false);
    }
  }

  if (!canImportDatabase) {
    return <div className="erp-banner-error">Database import permission is required for historical imports.</div>;
  }

  return (
    <div className="max-w-5xl space-y-4 sm:space-y-6">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Database & Migration"
          title="Farm Data Import & Export"
          description="Download, edit and reimport your operational farm database, or use the historical production importer below"
        />
      </div>

      {/* Mobile Sticky Mode Switcher */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 backdrop-blur-sm md:hidden">
        <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setMobileSection('sqlite')}
            className={`h-8 rounded-md px-2 text-xs font-semibold transition-colors ${
              mobileSection === 'sqlite'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            SQLite DB Backup
          </button>
          <button
            type="button"
            onClick={() => setMobileSection('tsv')}
            className={`h-8 rounded-md px-2 text-xs font-semibold transition-colors ${
              mobileSection === 'tsv'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Batch TSV Import
          </button>
        </div>
      </div>

      <div className={mobileSection === 'sqlite' ? 'block' : 'hidden md:block'}>
        <DatabaseWorkbookPanel />
      </div>

      <div className={`space-y-3 ${mobileSection === 'tsv' ? 'block' : 'hidden md:block'}`}>
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 sm:text-lg">
          Specialized Historical Batch Import
        </h2>
        <section className="erp-card space-y-4 p-3.5 sm:p-5">
          <label className="block">
            <span className="erp-label">Production TSV file</span>
            <input
              type="file"
              accept=".txt,.tsv,text/plain,text/tab-separated-values"
              onChange={onFileChange}
              className="mt-1.5 block w-full cursor-pointer text-xs text-slate-600 dark:text-slate-300 sm:text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 dark:file:bg-emerald-500/15 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-emerald-800 dark:file:text-emerald-300 hover:file:bg-emerald-100 dark:hover:file:bg-emerald-500/25"
            />
          </label>
          {fileName && <p className="text-xs font-mono text-slate-600 dark:text-slate-400">Selected: {fileName}</p>}

          {rows.length > 0 && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
                <Summary label="Daily rows" value={rows.length.toLocaleString()} />
                <Summary label="Batches" value={batchPlans.length.toLocaleString()} />
                <Summary label="Feed used" value={`${feedKg.toLocaleString()} kg`} />
                <Summary label="Egg sales" value={`${crateEquivalent.toLocaleString()} crate eq.`} />
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
                <label className="block">
                  <span className="erp-label">Feed product</span>
                  <select value={feedProductId} onChange={(event) => setFeedProductId(event.target.value)} className="erp-select !h-9 text-xs sm:!h-auto sm:text-sm">
                    <option value="">Select feed product</option>
                    {feedProducts.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.productName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="erp-label">Purchase cost per {kgPerFeedBag} kg bag ({currencySymbol})</span>
                  <input type="number" min={0} value={feedUnitCost} onChange={(event) => setFeedUnitCost(Number(event.target.value))} className="erp-input !h-9 text-xs tabular-nums sm:!h-auto sm:text-sm" />
                </label>
                <label className="block">
                  <span className="erp-label">Egg price per crate ({currencySymbol})</span>
                  <input type="number" min={0} value={eggUnitPrice} onChange={(event) => setEggUnitPrice(Number(event.target.value))} className="erp-input !h-9 text-xs tabular-nums sm:!h-auto sm:text-sm" />
                </label>
              </div>
              {/* Mobile Batch Plan Cards */}
              <div className="divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden">
                {batchPlans.map((plan) => (
                  <div key={plan.pen} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{plan.pen}</p>
                      <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDisplayDate(plan.receivedDate, farmConfig?.settings.dateFormat)}
                      </p>
                      {!plan.batch && (
                        <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          No matching batch registered
                        </p>
                      )}
                    </div>
                    <div className="text-right tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{plan.rows.length} days</p>
                      <p>
                        Age {plan.ageAtArrival}d ·{' '}
                        {plan.batch ? `${plan.batch.quantityReceived.toLocaleString()} birds` : 'Unmatched'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop Table */}
              <div className="erp-table-wrap hidden md:block">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Pen</th>
                      <th>Registered Batch</th>
                      <th>Received</th>
                      <th className="text-right">Age</th>
                      <th className="text-right">Days</th>
                      <th className="text-right">Birds</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchPlans.map((plan) => (
                      <tr key={plan.pen}>
                        <td className="font-semibold text-slate-900 dark:text-slate-100">{plan.pen}</td>
                        <td className="font-mono text-xs">
                          {plan.batch ? (
                            <span className="text-emerald-700 dark:text-emerald-400">{plan.batch.batchId}</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400">Not registered</span>
                          )}
                        </td>
                        <td className="font-mono text-xs tabular-nums">{formatDisplayDate(plan.receivedDate, farmConfig?.settings.dateFormat)}</td>
                        <td className="text-right tabular-nums">{plan.ageAtArrival} days</td>
                        <td className="text-right tabular-nums">{plan.rows.length}</td>
                        <td className="text-right tabular-nums">
                          {plan.batch ? plan.batch.quantityReceived.toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {hasUnmatchedBatches && (
                <p role="alert" className="erp-banner-error">
                  One or more pens in this file do not match a registered batch for the active farm. Register them in Flocks &amp; Batches with the exact pen name, received date, arrival age, and breed before importing.
                </p>
              )}
              <p className="text-xs text-slate-600 dark:text-slate-400">
                This import creates one feed purchase sized to the supplied feed use ({kgPerFeedBag} kg/bag), assigns that lot to daily records, posts one sale on {formatDisplayDate(invoiceBounds.lastDate, farmConfig?.settings.dateFormat)} for all produced eggs ({eggsPerCrate} eggs/crate), creates Walkin if missing, and rebuilds farm summaries.
              </p>
            </>
          )}

          {error && <p role="alert" className="erp-banner-error">{error}</p>}
          {status && <p role="status" className="erp-banner-info">{status}</p>}

          <button
            type="button"
            onClick={runImport}
            disabled={running || !rows.length || (feedKg > 0 && !feedProductId) || hasUnmatchedBatches}
            className="erp-btn-primary w-full justify-center !h-9 text-xs sm:w-auto sm:!h-auto sm:text-sm"
          >
            <FileUp className="w-4 h-4" />
            {running ? 'Importing…' : 'Import historical data'}
          </button>
        </section>
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="erp-card-muted p-3">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 font-bold tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}
