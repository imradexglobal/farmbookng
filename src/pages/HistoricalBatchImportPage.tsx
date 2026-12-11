import { userFriendlyError } from '../utils/userFriendlyError';
import { useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { formatDisplayDate } from '../utils/farmCalculations';
import { DatabaseWorkbookPanel } from '../components/DatabaseWorkbookPanel';
import { PageHeader } from '../components/ui/PageHeader';
import {
  getBatches,
  getCustomersVendors,
  getDailyRecords,
  getOrders,
  getProducts,
  saveCustomerVendor,
  saveDailyRecord,
  saveOrder,
} from '../services/firestoreService';
import type { Batch, CustomerVendor, DailyRecord, OrderItem } from '../types/farm';

type SourceRow = {
  date: string;
  receivedDate: string;
  ageAtArrival: number;
  pen: string;
  feedKg: number;
  crates: number;
  pieces: number;
  mortality: number;
  eggWeight: number;
  bodyWeight: number;
  breed: string;
  birdType: string;
  hatchery: string;
};

type BatchPlan = { pen: string; receivedDate: string; ageAtArrival: number; rows: SourceRow[]; batch?: Batch };

const IMPORT_ORDER_INVOICE = 'HIST-2026-09-27-LAYER-MASH';
const IMPORT_SALE_INVOICE = 'HIST-2026-12-02-WALKIN-EGGS';

function parseDate(value: string) {
  const cleaned = value.trim().replace(/^[A-Za-z]+,\s*/, '');
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${value}`);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

function parseNumber(value: string, column: string, line: number) {
  const parsed = Number(value.trim().replace(/,/g, ''));
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`Line ${line}: invalid ${column} value "${value}".`);
  return parsed;
}

function parseTsv(text: string): SourceRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error('The selected file has no data rows.');
  const headers = lines[0].split('\t').map((header) => header.trim().toLowerCase());
  const index = (name: string) => headers.indexOf(name.toLowerCase());
  const columns = {
    date: index('date'), age: index('Age on arrival'), received: index('received date'), batchId: index('Batch id (Autogenerate)'),
    feed: index('Feed(kg)'), crates: index('Egg(crate)'), pieces: index('Egg(Pieces)'), mortality: index('Mortality'),
    eggWeight: index('Egg weight'), bodyWeight: index('body weight'), breed: index('breed'), birdType: index('Bird type'), hatchery: index('Hatchery'),
  };
  const missing = Object.entries(columns).filter(([, col]) => col < 0).map(([name]) => name);
  if (missing.length) throw new Error(`Missing columns: ${missing.join(', ')}.`);
  const records = new Map<string, SourceRow>();
  return lines.slice(1).map((line, offset) => {
    const values = line.split('\t');
    const get = (key: keyof typeof columns) => values[columns[key]]?.trim() ?? '';
    const pen = get('batchId').match(/Pen\s*\d+/i)?.[0]?.replace(/\s+/g, ' ');
    if (!pen) throw new Error(`Line ${offset + 2}: cannot read pen from the placeholder batch ID.`);
    const row: SourceRow = {
      date: parseDate(get('date')),
      receivedDate: parseDate(get('received')),
      ageAtArrival: get('age') ? parseNumber(get('age'), 'age on arrival', offset + 2) : 0,
      pen,
      feedKg: parseNumber(get('feed'), 'feed kg', offset + 2),
      crates: parseNumber(get('crates'), 'egg crates', offset + 2),
      pieces: parseNumber(get('pieces'), 'egg pieces', offset + 2),
      mortality: parseNumber(get('mortality'), 'mortality', offset + 2),
      eggWeight: get('eggWeight') ? parseNumber(get('eggWeight'), 'egg weight', offset + 2) : 0,
      bodyWeight: get('bodyWeight') ? parseNumber(get('bodyWeight'), 'body weight', offset + 2) : 0,
      breed: get('breed'),
      birdType: get('birdType'),
      hatchery: get('hatchery'),
    };
    const key = `${row.pen}|${row.date}`;
    if (records.has(key)) throw new Error(`Duplicate daily row for ${row.pen} on ${row.date}.`);
    records.set(key, row);
    return row;
  });
}

function numberSequence<T>(values: T[], key: (value: T) => number) {
  return Math.max(0, ...values.map(key)) + 1;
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
  const { profile, hasPerm, isAdmin } = useAuth();
  const canImportDatabase = isAdmin || hasPerm('can_manage_database_imports');
  const { refreshSummariesAndRecent, products, farmConfig } = useFarmData();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const [feedProductId, setFeedProductId] = useState('');
  const [feedUnitCost, setFeedUnitCost] = useState(14950);
  const [eggUnitPrice, setEggUnitPrice] = useState(5200);
  const [mobileSection, setMobileSection] = useState<'sqlite' | 'tsv'>('sqlite');

  const feedKg = useMemo(() => rows.reduce((sum, row) => sum + row.feedKg, 0), [rows]);
  const crateEquivalent = useMemo(() => rows.reduce((sum, row) => sum + row.crates + row.pieces / 30, 0), [rows]);
  const batchPlans = useMemo<BatchPlan[]>(() => {
    const grouped = new Map<string, SourceRow[]>();
    rows.forEach((row) => grouped.set(row.pen, [...(grouped.get(row.pen) ?? []), row]));
    return Array.from(grouped, ([pen, groupRows]) => ({
      pen,
      receivedDate: groupRows[0].receivedDate,
      ageAtArrival: groupRows.find((row) => row.ageAtArrival > 0)?.ageAtArrival ?? 0,
      rows: groupRows,
    })).sort((a, b) => a.pen.localeCompare(b.pen, undefined, { numeric: true }));
  }, [rows]);

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(''); setStatus(''); setRows([]); setFileName(file.name);
    try {
      const parsed = parseTsv(await file.text());
      setRows(parsed);
    } catch (err) {
      setError(userFriendlyError(err, 'read the selected file'));
    }
  }

  async function runImport() {
    if (!profile || !canImportDatabase) return setError('Database import permission is required.');
    if (!rows.length) return setError('Select and review a valid tab-separated production file first.');
    setRunning(true); setError(''); setStatus('Loading current farm records…');
    try {
      const [batches, products, customers, records, orders] = await Promise.all([
        getBatches(), getProducts(), getCustomersVendors(), getDailyRecords(10000), getOrders(5000),
      ]);
      const feed = products.find((product) => product.id === feedProductId);
      if (!feed || feed.category !== 'Feed') throw new Error('Choose a Layer Mash feed product from the catalog.');
      const plans = batchPlans.map((plan) => {
        const batch = batches.find((candidate) => candidate.buildingName === plan.pen && candidate.receivedDate === plan.receivedDate && candidate.ageAtArrival === plan.ageAtArrival && candidate.breed === (plan.rows[0].breed || candidate.breed));
        if (!batch) throw new Error(`Cannot find the registered ${plan.pen} batch received ${plan.receivedDate} with age ${plan.ageAtArrival}.`);
        return { ...plan, batch };
      });
      for (const plan of plans) {
        const saleQuantity = plan.rows.reduce((sum, row) => sum + row.crates + row.pieces / 30, 0);
        if (!Number.isInteger(saleQuantity)) throw new Error(`${plan.pen} has egg pieces that do not make whole 30-egg crates. The POS cannot record a fractional crate sale.`);
        if (!products.some((product) => product.productName === `${plan.pen} (Big egg)` && product.category === 'Egg')) {
          throw new Error(`Catalog product ${plan.pen} (Big egg) is missing.`);
        }
      }
      const existingDaily = new Map(records.map((record) => [`${record.batchId}|${record.recordDate}`, record]));
      const conflicts = rows.filter((row) => {
        const batch = plans.find((plan) => plan.pen === row.pen)?.batch;
        const existing = batch ? existingDaily.get(`${batch.batchId}|${row.date}`) : undefined;
        return existing && existing.id !== `hist_${batch!.batchId.replace(/[^A-Za-z0-9_-]/g, '_')}_${row.date}`;
      });
      if (conflicts.length) throw new Error(`${conflicts.length} batch/date records already exist outside this import. Remove duplicates from the file or resolve them before continuing.`);

      const walkIn = customers.find((customer) => customer.companyName.trim().toLowerCase() === 'walkin');
      const customerId = walkIn?.customerId ?? numberSequence(customers, (customer) => customer.customerId);
      if (!walkIn) {
        await saveCustomerVendor(emptyCustomer(customerId), String(customerId), profile.email, profile.role, true);
      }

      const existingPurchase = orders.find((order) => order.invoiceId === `IMPORT-${IMPORT_ORDER_INVOICE}` && order.orderType === 'Purchase');
      const purchaseId = existingPurchase?.purchaseId ?? numberSequence(orders, (order) => order.purchaseId);
      if (existingPurchase && existingPurchase.items[0]?.productName !== feed.productName) {
        throw new Error(`A prior import purchase already exists for ${existingPurchase.items[0]?.productName}. Select the same feed product before resuming.`);
      }
      const feedLotId = existingPurchase?.items[0]?.productUniqueId ?? `${feed.productName}_${purchaseId}`;
      const purchaseItems: OrderItem[] = [{
        productName: feed.productName,
        productUniqueId: feedLotId,
        category: feed.category,
        quantity: feedKg / 25,
        unitPrice: feedUnitCost,
        discount: 0,
        totalPrice: (feedKg / 25) * feedUnitCost,
      }];
      if (!existingPurchase) await saveOrder({
        purchaseId,
        recordDate: rows.map((row) => row.date).sort()[0],
        orderType: 'Purchase',
        customerId: null,
        partyType: 'supplier',
        status: 'Posted',
        dueDate: null,
        deliveredBy: '',
        invoiceId: `IMPORT-${IMPORT_ORDER_INVOICE}`,
        notes: `Historical Layer Mash stock for ${fileName}; quantity equals supplied feed use through 2026-12-02. Supplier not specified.`,
        totalAmount: purchaseItems[0].totalPrice,
        items: purchaseItems,
      }, String(purchaseId), profile.email, profile.role, true);

      let dailyId = numberSequence(records, (record) => record.dailyRecordId);
      const orderedRows = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.pen.localeCompare(b.pen, undefined, { numeric: true }));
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
        const record: Omit<DailyRecord, 'id'> = {
          dailyRecordId: dailyId++,
          batchId: batch.batchId,
          ...(batch.unitId ? { unitId: batch.unitId } : {}),
          unitName: batch.buildingName,
          recordDate: row.date,
          reconciliation: 0,
          mortality: row.mortality,
          culled: 0,
          sold: 0,
          lab: 0,
          waterIntakeLiters: 0,
          temperatureC: 0,
          humidity: 0,
          bodyWeightG: row.bodyWeight || null,
          dayLengthMin: 0,
          notes: 'Imported from supplied historical production data.',
          eggProduction: { cratesProduced: row.crates, piecesProduced: row.pieces, crackedProduced: 0, damagedProduced: 0, eggWeight: row.eggWeight || null },
          eggCollections: [{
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
          }],
          mortalityLogs: row.mortality > 0 ? [{ entryId, eventType: 'mortality', count: row.mortality, period: 'daily', reason: 'As recorded in supplied data', note: '' }] : [],
          feedUsage: [{ productUniqueId: feedLotId, bagUsed: row.feedKg / 25, kilogramsUsed: row.feedKg }],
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

      const cratesByPen = new Map<string, number>();
      rows.forEach((row) => cratesByPen.set(row.pen, (cratesByPen.get(row.pen) ?? 0) + row.crates + row.pieces / 30));
      const existingSale = orders.find((order) => order.invoiceId === `IMPORT-${IMPORT_SALE_INVOICE}` && order.orderType === 'Sale');
      const saleId = existingSale?.purchaseId ?? Math.max(0, purchaseId, ...orders.map((order) => order.purchaseId)) + 1;
      const saleItems: OrderItem[] = Array.from(cratesByPen, ([pen, quantity]) => {
        const product = products.find((item) => item.productName === `${pen} (Big egg)` && item.category === 'Egg');
        if (!product) throw new Error(`Catalog product ${pen} (Big egg) is missing.`);
        return {
          productName: product.productName,
          productUniqueId: `${product.productName}_${saleId}`,
          category: product.category,
          quantity,
          unitPrice: eggUnitPrice,
          discount: 0,
          totalPrice: quantity * eggUnitPrice,
        };
      });
      if (!existingSale) await saveOrder({
        purchaseId: saleId,
        recordDate: '2026-12-02',
        orderType: 'Sale',
        customerId,
        partyType: 'customer',
        status: 'Posted',
        dueDate: null,
        deliveredBy: '',
        invoiceId: `IMPORT-${IMPORT_SALE_INVOICE}`,
        notes: 'Sale of all supplied production through 2026-12-02 to Walkin. Egg pieces charged proportionally at the crate rate.',
        totalAmount: saleItems.reduce((sum, item) => sum + item.totalPrice, 0),
        items: saleItems,
      }, String(saleId), profile.email, profile.role, true);
      await refreshSummariesAndRecent();
      setStatus(`Import complete: ${plans.length} batches matched, ${orderedRows.length} daily records, one feed purchase, one Walkin egg sale.`);
    } catch (err) {
      setError(userFriendlyError(err, 'import production records'));
      setStatus('Import stopped. Review the error and current records before retrying.');
    } finally {
      setRunning(false);
    }
  }

  if (!canImportDatabase) return <div className="erp-banner-error">Database import permission is required for historical imports.</div>;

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
                  <span className="erp-label">Layer Mash product</span>
                  <select value={feedProductId} onChange={(event) => setFeedProductId(event.target.value)} className="erp-select !h-9 text-xs sm:!h-auto sm:text-sm">
                    <option value="">Select Layer Mash</option>
                    {products.filter((product) => product.category === 'Feed' && /layer mash/i.test(product.productName)).map((product) => <option key={product.id} value={product.id}>{product.productName}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="erp-label">Purchase cost per 25 kg bag (₦)</span>
                  <input type="number" min={0} value={feedUnitCost} onChange={(event) => setFeedUnitCost(Number(event.target.value))} className="erp-input !h-9 text-xs tabular-nums sm:!h-auto sm:text-sm" />
                </label>
                <label className="block">
                  <span className="erp-label">Egg price per crate equivalent (₦)</span>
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
                    </div>
                    <div className="text-right tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{plan.rows.length} days</p>
                      <p>Age {plan.ageAtArrival}d · 5,000 birds</p>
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
                        <td className="font-mono text-xs tabular-nums">{formatDisplayDate(plan.receivedDate, farmConfig?.settings.dateFormat)}</td>
                        <td className="text-right tabular-nums">{plan.ageAtArrival} days</td>
                        <td className="text-right tabular-nums">{plan.rows.length}</td>
                        <td className="text-right tabular-nums">5,000</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                This import creates one feed purchase sized to the supplied feed use, then assigns that lot to every daily record. It posts one Dec 2 sale for all eggs, creates Walkin if missing, and classifies eggs as Big egg by pen.
              </p>
            </>
          )}

          {error && <p role="alert" className="erp-banner-error">{error}</p>}
          {status && <p role="status" className="erp-banner-info">{status}</p>}

          <button type="button" onClick={runImport} disabled={running || !rows.length || !feedProductId} className="erp-btn-primary w-full justify-center !h-9 text-xs sm:w-auto sm:!h-auto sm:text-sm">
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
