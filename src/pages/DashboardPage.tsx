import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Banknote,
  BarChart3,
  Bird,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Egg,
  FileWarning,
  Fuel,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { getAllExpenses, getStaff } from '../services/firestoreService';
import type { FarmExpense, StaffMember } from '../types/farm';
import {
  calculateAgeWeeks,
  computeBatchMetrics,
  formatCrates,
  formatDisplayDate,
  formatNaira,
  getBatchClosingBalance,
} from '../utils/farmCalculations';

const DAY = 86_400_000;
const isoToday = () => new Date().toISOString().slice(0, 10);
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
const asNumber = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);
const shortDate = (value: string) => value.slice(5).replace('-', '/');
const kpiToneClasses: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-700',
  rose: 'bg-rose-50 text-rose-700',
  amber: 'bg-amber-50 text-amber-700',
  orange: 'bg-orange-50 text-orange-700',
  blue: 'bg-blue-50 text-blue-700',
  indigo: 'bg-indigo-50 text-indigo-700',
  violet: 'bg-violet-50 text-violet-700',
  teal: 'bg-teal-50 text-teal-700',
};
const activityDotClasses: Record<string, string> = {
  emerald: 'bg-emerald-500',
  blue: 'bg-blue-500',
  violet: 'bg-violet-500',
};

function CardSkeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl border border-slate-200 bg-white p-5 ${className}`}><div className="h-3 w-24 rounded bg-slate-200" /><div className="mt-4 h-8 w-32 rounded bg-slate-100" /><div className="mt-3 h-3 w-40 rounded bg-slate-100" /></div>;
}

function EmptyState({ title, detail, icon: Icon = FileWarning }: { title: string; detail: string; icon?: typeof FileWarning }) {
  return <div className="flex min-h-32 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center"><Icon className="mb-2 h-5 w-5 text-slate-400" /><p className="text-sm font-semibold text-slate-700">{title}</p><p className="mt-1 max-w-sm text-xs text-slate-500">{detail}</p></div>;
}

function Section({ title, eyebrow, action, children, className = '' }: { title: string; eyebrow?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 ${className}`}><div className="mb-4 flex items-start justify-between gap-3"><div>{eyebrow && <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700">{eyebrow}</p>}<h2 className="mt-1 text-base font-bold text-slate-900">{title}</h2></div>{action}</div>{children}</section>;
}

export function DashboardPage() {
  const { hasUnitAccess, hasPerm, isOnline, profile } = useAuth();
  const { summaries, batches, products, recentRecords, recentOrders, recentPayments, farmConfig, loading, refreshSummariesAndRecent } = useFarmData();
  const [selectedUnit, setSelectedUnit] = useState('*');
  const [fromDate, setFromDate] = useState(isoDaysAgo(13));
  const [toDate, setToDate] = useState(isoToday());
  const [expenses, setExpenses] = useState<FarmExpense[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [secondaryLoading, setSecondaryLoading] = useState(false);
  const [secondaryError, setSecondaryError] = useState('');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const currency = farmConfig?.settings.currencySymbol || '₦';
  const canProduction = hasPerm('can_read_production');
  const canBatches = hasPerm('can_read_batches');
  const canSales = hasPerm('can_read_sales');
  const canPurchases = hasPerm('can_read_purchases');
  const canCustomers = hasPerm('can_read_customers');
  const canPayments = hasPerm('can_read_payments');
  const canInventory = hasPerm('can_read_inventory');
  const canFinance = hasPerm('can_read_finance');
  const canStaff = hasPerm('can_read_staff');

  const authorizedUnits = useMemo(() => (farmConfig?.structure ?? []).filter((unit) => unit.active && (hasUnitAccess(unit.id) || hasUnitAccess(unit.name))).sort((a, b) => a.displayOrder - b.displayOrder), [farmConfig, hasUnitAccess]);
  const unitLabel = selectedUnit === '*' ? 'All Units' : authorizedUnits.find((u) => u.id === selectedUnit)?.name ?? selectedUnit;
  const visibleBatches = useMemo(() => batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName) && (selectedUnit === '*' || b.unitId === selectedUnit || b.buildingName === unitLabel)), [batches, hasUnitAccess, selectedUnit, unitLabel]);
  const batchIds = useMemo(() => new Set(visibleBatches.map((b) => b.batchId)), [visibleBatches]);
  const visibleRecords = useMemo(() => recentRecords.filter((record) => batchIds.has(record.batchId) && record.recordDate >= fromDate && record.recordDate <= toDate), [recentRecords, batchIds, fromDate, toDate]);
  const activeBatches = useMemo(() => visibleBatches.filter((b) => b.active && b.quantityReceived > 0), [visibleBatches]);
  const allVisibleRecords = useMemo(() => recentRecords.filter((record) => batchIds.has(record.batchId)), [recentRecords, batchIds]);
  const visibleOrders = useMemo(() => recentOrders.filter((order) => order.recordDate >= fromDate && order.recordDate <= toDate), [recentOrders, fromDate, toDate]);
  const visiblePayments = useMemo(() => recentPayments.filter((payment) => payment.paymentDate >= fromDate && payment.paymentDate <= toDate), [recentPayments, fromDate, toDate]);

  const loadSecondaryData = useCallback(async () => {
    setSecondaryError('');
    setSecondaryLoading(true);
    try {
      const [nextExpenses, nextStaff] = await Promise.all([
        canFinance ? getAllExpenses() : Promise.resolve([] as FarmExpense[]),
        canStaff ? getStaff() : Promise.resolve([] as StaffMember[]),
      ]);
      setExpenses(nextExpenses);
      setStaff(nextStaff);
    } catch {
      setSecondaryError('Some optional dashboard panels could not be refreshed. Cached totals remain available.');
    } finally {
      setSecondaryLoading(false);
    }
  }, [canFinance, canStaff]);

  useEffect(() => { void loadSecondaryData(); }, [loadSecondaryData]);

  const metrics = useMemo(() => {
    let birds = 0; let mortality = 0; let openingBirds = 0; let eggs = 0; let feedBags = 0; let weightTotal = 0; let weightSamples = 0;
    for (const batch of activeBatches) {
      const batchMetrics = computeBatchMetrics(batch, allVisibleRecords);
      birds += batchMetrics.balance;
      const batchRecords = visibleRecords.filter((record) => record.batchId === batch.batchId);
      for (const record of batchRecords) {
        mortality += asNumber(record.mortality);
        const opening = getBatchClosingBalance(batch, allVisibleRecords, record.recordDate);
        openingBirds += Math.max(0, opening);
        eggs += asNumber(record.eggProduction?.cratesProduced) * 30 + asNumber(record.eggProduction?.piecesProduced) + asNumber(record.eggProduction?.crackedProduced) + asNumber(record.eggProduction?.damagedProduced);
        feedBags += (record.feedUsage ?? []).reduce((sum, item) => sum + asNumber(item.bagUsed), 0);
        if (asNumber(record.bodyWeightG) > 0) { weightTotal += asNumber(record.bodyWeightG); weightSamples += 1; }
      }
    }
    const sales = visibleOrders.filter((order) => order.orderType === 'Sale' && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + asNumber(order.totalAmount), 0);
    const purchases = visibleOrders.filter((order) => order.orderType === 'Purchase' && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + asNumber(order.totalAmount), 0);
    const periodExpenses = expenses.filter((expense) => expense.expenseDate >= fromDate && expense.expenseDate <= toDate).reduce((sum, expense) => sum + asNumber(expense.amount), 0);
    const received = canPayments ? visiblePayments.filter((payment) => payment.partyType !== 'supplier').reduce((sum, payment) => sum + asNumber(payment.amountPaid), 0) : 0;
    const paid = canPayments ? visiblePayments.filter((payment) => payment.partyType === 'supplier').reduce((sum, payment) => sum + asNumber(payment.amountPaid), 0) : 0;
    return { birds, mortality, mortalityRate: openingBirds > 0 ? (mortality / openingBirds) * 100 : 0, eggs, hdp: openingBirds > 0 ? (eggs / openingBirds) * 100 : 0, feedBags, avgWeight: weightSamples ? weightTotal / weightSamples : 0, sales, purchases, periodExpenses, received, paid, netCash: received - paid - periodExpenses };
  }, [activeBatches, allVisibleRecords, visibleRecords, visibleOrders, visiblePayments, expenses, fromDate, toDate, canPayments]);

  const chartData = useMemo(() => {
    const dates = Array.from(new Set(visibleRecords.map((record) => record.recordDate))).sort();
    return dates.map((date) => {
      const dayRecords = visibleRecords.filter((record) => record.recordDate === date);
      let dayEggs = 0; let dayMortality = 0; let dayFeed = 0; let weight = 0; let weights = 0; let birds = 0;
      for (const record of dayRecords) {
        const batch = visibleBatches.find((candidate) => candidate.batchId === record.batchId);
        if (!batch) continue;
        const opening = getBatchClosingBalance(batch, allVisibleRecords, date);
        birds += opening;
        dayEggs += asNumber(record.eggProduction?.cratesProduced) * 30 + asNumber(record.eggProduction?.piecesProduced) + asNumber(record.eggProduction?.crackedProduced) + asNumber(record.eggProduction?.damagedProduced);
        dayMortality += asNumber(record.mortality);
        dayFeed += (record.feedUsage ?? []).reduce((sum, item) => sum + asNumber(item.bagUsed), 0);
        if (asNumber(record.bodyWeightG) > 0) { weight += asNumber(record.bodyWeightG); weights += 1; }
      }
      return { date: shortDate(date), eggs: dayEggs, mortality: dayMortality, feed: Math.round(dayFeed * 100) / 100, weight: weights ? Math.round(weight / weights) : 0, hdp: birds ? Math.round((dayEggs / birds) * 1000) / 10 : 0 };
    });
  }, [visibleRecords, visibleBatches, allVisibleRecords]);

  const financeChart = useMemo(() => {
    const dates = Array.from(new Set(visibleOrders.map((order) => order.recordDate))).sort();
    return dates.map((date) => ({ date: shortDate(date), sales: visibleOrders.filter((order) => order.recordDate === date && order.orderType === 'Sale').reduce((sum, order) => sum + asNumber(order.totalAmount), 0), purchases: visibleOrders.filter((order) => order.recordDate === date && order.orderType === 'Purchase').reduce((sum, order) => sum + asNumber(order.totalAmount), 0) }));
  }, [visibleOrders]);

  const flockRows = useMemo(() => activeBatches.map((batch) => ({ batch, metrics: computeBatchMetrics(batch, allVisibleRecords) })).sort((a, b) => b.metrics.balance - a.metrics.balance).slice(0, 8), [activeBatches, allVisibleRecords]);
  const lowStock = useMemo(() => Object.entries(summaries?.feedLots ?? {}).map(([id, lot]) => ({ id, name: lot.productName || products.find((product) => product.id === id)?.productName || id, balance: asNumber(lot.balance), reorder: products.find((product) => product.id === id)?.reorderLevel ?? 0 })).filter((lot) => lot.reorder > 0 && lot.balance <= lot.reorder).sort((a, b) => a.balance - b.balance), [summaries, products]);
  const outstanding = useMemo(() => canCustomers ? Object.values(summaries?.customerBalances ?? {}).reduce((sum, balance) => sum + Math.max(0, -asNumber(balance.netBalance)), 0) : 0, [summaries, canCustomers]);
  const feedStock = useMemo(() => Object.values(summaries?.feedLots ?? {}).reduce((sum, lot) => sum + Math.max(0, asNumber(lot.balance)), 0), [summaries]);
  const alerts = useMemo(() => {
    const result: Array<{ label: string; detail: string; tone: 'red' | 'amber' | 'blue'; href: string }> = [];
    const lastDay = visibleRecords.filter((r) => r.recordDate === toDate).reduce((sum, r) => sum + asNumber(r.mortality), 0);
    const previous = visibleRecords.filter((r) => r.recordDate < toDate).reduce((sum, r) => sum + asNumber(r.mortality), 0);
    if (lastDay > 0 && previous > 0 && lastDay > previous / Math.max(1, new Set(visibleRecords.map((r) => r.recordDate)).size - 1) * 1.5) result.push({ label: 'Mortality increased', detail: `${lastDay} birds recorded on the latest day`, tone: 'red', href: '/production/history' });
    if (lowStock.length > 0) result.push({ label: 'Feed stock is low', detail: `${lowStock.length} feed item${lowStock.length > 1 ? 's' : ''} below reorder level`, tone: 'amber', href: '/inventory' });
    if (outstanding > 0) result.push({ label: 'Customer balances outstanding', detail: formatNaira(outstanding), tone: 'amber', href: '/customers' });
    const missingBatches = activeBatches.filter((batch) => !visibleRecords.some((record) => record.batchId === batch.batchId && record.recordDate === toDate));
    if (missingBatches.length > 0 && canProduction) result.push({ label: 'Daily records missing', detail: `${missingBatches.length} active batch${missingBatches.length > 1 ? 'es have' : ' has'} no record for ${formatDisplayDate(toDate, dateFormat)}`, tone: 'blue', href: '/production' });
    const pending = recentRecords.filter((record) => record.approvalStatus === 'pending' && batchIds.has(record.batchId)).length;
    if (pending > 0 && hasPerm('can_approve_production')) result.push({ label: 'Approvals pending', detail: `${pending} production record${pending > 1 ? 's' : ''} awaiting review`, tone: 'blue', href: '/production/history' });
    return result;
  }, [visibleRecords, toDate, lowStock, outstanding, activeBatches, canProduction, dateFormat, recentRecords, batchIds, hasPerm]);

  const recentActivity = useMemo(() => [...recentOrders.map((order) => ({ id: order.id, date: order.recordDate, label: `${order.orderType} #${order.purchaseId}`, detail: formatNaira(order.totalAmount), tone: order.orderType === 'Sale' ? 'emerald' : 'blue' })), ...recentPayments.map((payment) => ({ id: payment.id, date: payment.paymentDate, label: 'Payment recorded', detail: formatNaira(payment.amountPaid), tone: 'violet' }))].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6), [recentOrders, recentPayments]);
  const recentStaff = useMemo(() => staff.filter((member) => hasUnitAccess(member.assignedUnit || '')).filter((member) => member.employmentStatus !== 'Inactive').slice(0, 5), [staff, hasUnitAccess]);
  const refresh = async () => { await Promise.all([refreshSummariesAndRecent(), loadSecondaryData()]); };

  if (loading && !summaries) return <div className="space-y-5"><div className="h-24 animate-pulse rounded-2xl bg-emerald-900/10" /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <CardSkeleton key={i} />)}</div></div>;

  const kpis = [
    { label: 'Active birds', value: canBatches || canProduction ? metrics.birds.toLocaleString() : 'Restricted', sub: `${activeBatches.length} active batch${activeBatches.length === 1 ? '' : 'es'}`, icon: Bird, tone: 'emerald', href: '/batches' },
    { label: 'Mortality rate', value: canProduction ? `${metrics.mortalityRate.toFixed(2)}%` : 'Restricted', sub: `${metrics.mortality.toLocaleString()} recorded in range`, icon: Activity, tone: 'rose', href: '/production/history' },
    { label: 'Egg production / HDP', value: canProduction ? `${formatCrates(metrics.eggs)} / ${metrics.hdp.toFixed(1)}%` : 'Restricted', sub: 'Gross eggs in selected range', icon: Egg, tone: 'amber', href: '/production' },
    { label: 'Feed usage', value: canProduction ? `${metrics.feedBags.toFixed(1)} bags` : 'Restricted', sub: `${feedStock.toFixed(1)} bags currently in stock`, icon: Fuel, tone: 'orange', href: '/inventory' },
    { label: 'Sales', value: canSales ? formatNaira(metrics.sales) : 'Restricted', sub: 'Selected date range', icon: TrendingUp, tone: 'blue', href: '/sales/history' },
    { label: 'Purchases', value: canPurchases ? formatNaira(metrics.purchases) : 'Restricted', sub: 'Selected date range', icon: ShoppingCart, tone: 'indigo', href: '/purchases/history' },
    { label: 'Customer balances', value: canCustomers ? formatNaira(outstanding) : 'Restricted', sub: 'Outstanding receivables', icon: CircleDollarSign, tone: 'violet', href: '/customers' },
    { label: 'Net cash position', value: canFinance || canPayments ? `${currency}${metrics.netCash.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : 'Restricted', sub: 'Receipts less payments & expenses', icon: Banknote, tone: 'teal', href: '/finance' },
  ];

  return <div className="space-y-5 pb-4">
    <div className="rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-800 p-5 text-white shadow-lg sm:p-7">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div><div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-emerald-200"><span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1"><Clock3 className="h-3.5 w-3.5" />{formatDisplayDate(isoToday(), dateFormat)}</span><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${isOnline ? 'bg-emerald-400/20 text-emerald-100' : 'bg-amber-400/25 text-amber-100'}`}>{isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}{isOnline ? 'Online' : 'Offline mode'}</span></div><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{farmConfig?.info.farmName || 'PoultryLogNG'}</h1><p className="mt-1 max-w-xl text-sm text-emerald-100">A focused view of production, stock, transactions, and the work that needs attention.</p></div>
        <div className="grid gap-2 sm:grid-cols-2 xl:min-w-[560px] xl:grid-cols-4">
          <label className="text-xs text-emerald-100">Farm unit<select aria-label="Farm unit" value={selectedUnit} onChange={(event) => setSelectedUnit(event.target.value)} className="mt-1 w-full rounded-xl border-0 bg-white/10 px-3 py-2 text-sm text-white outline-none ring-1 ring-white/20 focus:ring-2 focus:ring-white/60"><option className="text-slate-900" value="*">All Units</option>{authorizedUnits.map((unit) => <option className="text-slate-900" key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>
          <label className="text-xs text-emerald-100">From<FormattedDateInput aria-label="Dashboard start date" value={fromDate} onChange={setFromDate} dateFormat={dateFormat} className="mt-1 w-full rounded-xl border-0 bg-white/10 px-3 py-2 text-sm text-white outline-none ring-1 ring-white/20" /></label>
          <label className="text-xs text-emerald-100">To<FormattedDateInput aria-label="Dashboard end date" value={toDate} onChange={setToDate} dateFormat={dateFormat} className="mt-1 w-full rounded-xl border-0 bg-white/10 px-3 py-2 text-sm text-white outline-none ring-1 ring-white/20" /></label>
          <button onClick={refresh} disabled={loading || secondaryLoading} className="mt-auto inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-emerald-900 transition hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-70"><RefreshCw className={`h-4 w-4 ${loading || secondaryLoading ? 'animate-spin' : ''}`} />Refresh</button>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/10 pt-3 text-xs text-emerald-100"><span>Showing: <strong className="text-white">{unitLabel}</strong></span><span>Last sync: <strong className="text-white">{summaries?.updatedAt ? new Date(summaries.updatedAt).toLocaleString() : 'Not available'}</strong></span><span>Welcome, {profile?.displayName || 'Farm user'}</span></div>
    </div>

    {secondaryError && <div role="status" className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><AlertTriangle className="h-4 w-4" />{secondaryError}</div>}
    {fromDate > toDate && <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><XCircle className="h-4 w-4" />Choose a start date on or before the end date.</div>}

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{kpis.map(({ label, value, sub, icon: Icon, tone, href }) => <Link key={label} to={href} className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md sm:p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{value}</p></div><span className={`rounded-xl p-2.5 ${kpiToneClasses[tone]}`}><Icon className="h-5 w-5" /></span></div><p className="mt-2 truncate text-xs text-slate-500">{sub}</p></Link>)}</div>

    <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
      <Section eyebrow="Operations" title="Production trend" action={<span className="text-xs text-slate-400">{chartData.length} logged days</span>}>
        {canProduction && chartData.length > 0 ? <div className="h-72"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={chartData} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}><CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" /><XAxis dataKey="date" tick={{ fontSize: 11 }} /><YAxis yAxisId="left" tick={{ fontSize: 11 }} /><YAxis yAxisId="right" orientation="right" unit="%" tick={{ fontSize: 11 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar yAxisId="left" dataKey="eggs" name="Eggs" fill="#f59e0b" radius={[4, 4, 0, 0]} /><Line yAxisId="left" type="monotone" dataKey="feed" name="Feed bags" stroke="#f97316" strokeWidth={2} dot={false} /><Line yAxisId="left" type="monotone" dataKey="mortality" name="Mortality" stroke="#e11d48" strokeWidth={2} dot={false} /><Line yAxisId="right" type="monotone" dataKey="hdp" name="HDP %" stroke="#047857" strokeWidth={2.5} dot={false} /></ComposedChart></ResponsiveContainer></div> : <EmptyState title={canProduction ? 'No production records in this range' : 'Production panel restricted'} detail={canProduction ? 'Try a wider date range or select another farm unit.' : 'Your role does not include production access.'} icon={BarChart3} />}
      </Section>
      <Section eyebrow="Cash movement" title="Sales versus purchases" action={<Link to="/analytics" className="text-xs font-semibold text-emerald-700 hover:text-emerald-900">Open analytics</Link>}>
        {canSales || canPurchases ? financeChart.length > 0 ? <div className="h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={financeChart} margin={{ top: 8, right: 4, left: -10, bottom: 0 }}><CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" /><XAxis dataKey="date" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip formatter={(value: number) => formatNaira(value)} /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="sales" name="Sales" fill="#0f766e" radius={[4, 4, 0, 0]} /><Bar dataKey="purchases" name="Purchases" fill="#6366f1" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div> : <EmptyState title="No transactions in this range" detail="Sales and purchases will appear here when recorded." icon={ShoppingCart} /> : <EmptyState title="Finance panels restricted" detail="Your role does not include sales or purchase access." />}
      </Section>
    </div>

    <div className="grid gap-5 lg:grid-cols-3">
      <Section eyebrow="Flock health" title="Flock summary by batch"><div className="space-y-2">{canBatches && flockRows.length > 0 ? flockRows.map(({ batch, metrics: batchMetrics }) => <Link to={`/batches?batch=${encodeURIComponent(batch.batchId)}`} key={batch.batchId} className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2.5 transition hover:bg-emerald-50"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{batch.batchId}</p><p className="truncate text-xs text-slate-500">{batch.breed} · {batch.buildingName} · {calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, batchMetrics.referenceDate)} wks</p></div><div className="text-right"><p className="text-sm font-bold text-emerald-700">{batchMetrics.balance.toLocaleString()}</p><p className="text-[11px] text-slate-500">{batchMetrics.lossRate.toFixed(1)}% loss</p></div></Link>) : <EmptyState title={canBatches ? 'No active flocks' : 'Flock panel restricted'} detail="Active batches and their latest balance will appear here." icon={Bird} />}</div></Section>
      <Section eyebrow="Stores" title="Below reorder level" action={<Link to="/inventory" className="text-xs font-semibold text-emerald-700">View inventory</Link>}><div className="space-y-2">{canInventory && lowStock.length > 0 ? lowStock.slice(0, 6).map((item) => <Link to={`/inventory?product=${encodeURIComponent(item.id)}`} key={item.id} className="flex items-center justify-between rounded-xl border border-amber-100 bg-amber-50/50 px-3 py-2.5"><div className="flex min-w-0 items-center gap-2"><Package className="h-4 w-4 shrink-0 text-amber-700" /><p className="truncate text-sm font-medium text-slate-800">{item.name}</p></div><span className="text-xs font-bold text-amber-800">{item.balance.toFixed(1)} / {item.reorder}</span></Link>) : <EmptyState title={canInventory ? 'Stock levels look healthy' : 'Inventory panel restricted'} detail={canInventory ? 'No feed items are currently below their reorder level.' : 'Your role does not include inventory access.'} icon={Package} />}</div></Section>
      <Section eyebrow="Team" title="Recently seen staff" action={canStaff ? <Link to="/staff" className="text-xs font-semibold text-emerald-700">Directory</Link> : undefined}><div className="space-y-2">{canStaff && recentStaff.length > 0 ? recentStaff.map((member) => <div key={member.id} className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2.5"><div className="flex min-w-0 items-center gap-2.5"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{`${member.firstName?.[0] || ''}${member.surname?.[0] || ''}`}</div><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{member.firstName} {member.surname}</p><p className="truncate text-xs text-slate-500">{member.positionName || member.department || 'Farm staff'}</p></div></div><span className={`text-[11px] font-semibold ${member.accountActive === false ? 'text-slate-400' : 'text-emerald-700'}`}>{member.accountActive === false ? 'Inactive' : 'Active'}</span></div>) : <EmptyState title={canStaff ? 'No staff records available' : 'Staff panel restricted'} detail="Staff activity appears here when the staff directory is available." icon={Users} />}</div></Section>
    </div>

    <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
      <Section eyebrow="Attention needed" title="Alerts" action={<span className="text-xs text-slate-400">{alerts.length} open</span>}><div className="space-y-2">{alerts.length > 0 ? alerts.map((alert) => <Link to={alert.href} key={alert.label} className={`flex items-start gap-3 rounded-xl border px-3 py-3 transition hover:shadow-sm ${alert.tone === 'red' ? 'border-rose-200 bg-rose-50' : alert.tone === 'amber' ? 'border-amber-200 bg-amber-50' : 'border-blue-200 bg-blue-50'}`}><AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${alert.tone === 'red' ? 'text-rose-700' : alert.tone === 'amber' ? 'text-amber-700' : 'text-blue-700'}`} /><div><p className="text-sm font-semibold text-slate-800">{alert.label}</p><p className="mt-0.5 text-xs text-slate-600">{alert.detail}</p></div></Link>) : <div className="flex items-center gap-3 rounded-xl bg-emerald-50 px-4 py-4 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5" />No urgent alerts for the selected range.</div>}</div></Section>
      <Section eyebrow="Latest activity" title="Recent sales, purchases & payments" action={<Link to="/sales/history" className="text-xs font-semibold text-emerald-700">History</Link>}><div className="space-y-2">{recentActivity.length > 0 ? recentActivity.map((item) => <div key={`${item.id}-${item.date}`} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 last:pb-0"><div className="flex min-w-0 items-center gap-2"><span className={`h-2 w-2 rounded-full ${activityDotClasses[item.tone] || 'bg-slate-400'}`} /><div className="min-w-0"><p className="truncate text-sm font-medium text-slate-800">{item.label}</p><p className="text-xs text-slate-500">{formatDisplayDate(item.date, dateFormat)}</p></div></div><span className="shrink-0 text-sm font-semibold text-slate-700">{item.detail}</span></div>) : <EmptyState title="No recent activity" detail="New transactions and payments will appear here." icon={Clock3} />}</div></Section>
    </div>

    <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Revenue</p><p className="mt-2 text-xl font-bold text-emerald-700">{canSales ? formatNaira(metrics.sales) : 'Restricted'}</p><p className="mt-1 text-xs text-slate-500">Sales in selected range</p></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Expenses</p><p className="mt-2 text-xl font-bold text-rose-700">{canFinance ? formatNaira(metrics.periodExpenses) : 'Restricted'}</p><p className="mt-1 text-xs text-slate-500">Operating expenses recorded</p></div><div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Operating result</p><p className="mt-2 text-xl font-bold text-emerald-900">{canSales && canFinance ? formatNaira(metrics.sales - metrics.purchases - metrics.periodExpenses) : 'Restricted'}</p><p className="mt-1 text-xs text-emerald-800">Revenue less purchases and expenses</p></div></div>
  </div>;
}
