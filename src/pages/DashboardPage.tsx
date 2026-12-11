import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Banknote,
  BarChart3,
  Bird,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Egg,
  FileWarning,
  Fuel,
  Package,
  RefreshCw,
  ShoppingCart,
  SlidersHorizontal,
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
import { useTheme } from '../contexts/ThemeContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { EmptyState } from '../components/ui/EmptyState';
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

type MobileDashboardTab = 'charts' | 'flocks' | 'activity';

const DAY = 86_400_000;
const isoToday = () => new Date().toISOString().slice(0, 10);
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
const asNumber = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);
const shortDate = (value: string) => value.slice(5).replace('-', '/');

const kpiToneClasses: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
  orange: 'bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-400',
  blue: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400',
  indigo: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400',
  teal: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400',
};

const activityToneText: Record<string, string> = {
  emerald: 'text-emerald-700 dark:text-emerald-400',
  blue: 'text-sky-700 dark:text-sky-400',
  violet: 'text-violet-700 dark:text-violet-400',
};

function CardSkeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`erp-card animate-pulse p-3.5 sm:p-5 ${className}`}>
      <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-700/70" />
      <div className="mt-3 h-7 w-24 rounded bg-slate-100 dark:bg-slate-800 sm:mt-4 sm:h-8 sm:w-32" />
      <div className="mt-2.5 h-3 w-28 rounded bg-slate-100 dark:bg-slate-800/70 sm:mt-3 sm:w-40" />
    </div>
  );
}

function Section({
  title,
  eyebrow,
  action,
  children,
  className = '',
}: {
  title: string;
  eyebrow?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`erp-card p-3.5 sm:p-5 ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-3 sm:mb-4">
        <div>
          {eyebrow && (
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-400">
              {eyebrow}
            </p>
          )}
          <h2 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DashboardPage() {
  const { hasUnitAccess, hasPerm, isOnline, profile } = useAuth();
  const { summaries, batches, products, recentRecords, recentOrders, recentPayments, farmConfig, loading, refreshSummariesAndRecent } = useFarmData();
  const { chartTheme } = useTheme();
  const [selectedUnit, setSelectedUnit] = useState('*');
  const [fromDate, setFromDate] = useState(isoDaysAgo(13));
  const [toDate, setToDate] = useState(isoToday());
  const [mobileDateOpen, setMobileDateOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileDashboardTab>('charts');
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

  const authorizedUnits = useMemo(
    () =>
      (farmConfig?.structure ?? [])
        .filter((unit) => unit.active && (hasUnitAccess(unit.id) || hasUnitAccess(unit.name)))
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [farmConfig, hasUnitAccess]
  );
  const unitLabel = selectedUnit === '*' ? 'All Units' : authorizedUnits.find((u) => u.id === selectedUnit)?.name ?? selectedUnit;
  const visibleBatches = useMemo(
    () => batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName) && (selectedUnit === '*' || b.unitId === selectedUnit || b.buildingName === unitLabel)),
    [batches, hasUnitAccess, selectedUnit, unitLabel]
  );
  const batchIds = useMemo(() => new Set(visibleBatches.map((b) => b.batchId)), [visibleBatches]);
  const visibleRecords = useMemo(
    () => recentRecords.filter((record) => batchIds.has(record.batchId) && record.recordDate >= fromDate && record.recordDate <= toDate),
    [recentRecords, batchIds, fromDate, toDate]
  );
  const activeBatches = useMemo(() => visibleBatches.filter((b) => b.active && b.quantityReceived > 0), [visibleBatches]);
  const allVisibleRecords = useMemo(() => recentRecords.filter((record) => batchIds.has(record.batchId)), [recentRecords, batchIds]);
  const visibleOrders = useMemo(() => recentOrders.filter((order) => order.recordDate >= fromDate && order.recordDate <= toDate), [recentOrders, fromDate, toDate]);
  const visiblePayments = useMemo(() => recentPayments.filter((payment) => payment.paymentDate >= fromDate && payment.paymentDate <= toDate), [recentPayments, fromDate, toDate]);

  const activeTenantId = profile?.tenantId ?? '';
  const loadSecondaryData = useCallback(async () => {
    if (!activeTenantId) {
      setExpenses([]);
      setStaff([]);
      return;
    }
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
  }, [activeTenantId, canFinance, canStaff]);

  useEffect(() => {
    setExpenses([]);
    setStaff([]);
    setSelectedUnit('*');
    void loadSecondaryData();
  }, [loadSecondaryData]);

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
        if (asNumber(record.bodyWeightG) > 0) {
          weightTotal += asNumber(record.bodyWeightG);
          weightSamples += 1;
        }
      }
    }
    const sales = visibleOrders.filter((order) => order.orderType === 'Sale' && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + asNumber(order.totalAmount), 0);
    const purchases = visibleOrders.filter((order) => order.orderType === 'Purchase' && order.status !== 'Cancelled' && order.status !== 'Draft').reduce((sum, order) => sum + asNumber(order.totalAmount), 0);
    const periodExpenses = expenses.filter((expense) => expense.expenseDate >= fromDate && expense.expenseDate <= toDate).reduce((sum, expense) => sum + asNumber(expense.amount), 0);
    const received = canPayments ? visiblePayments.filter((payment) => payment.partyType !== 'supplier').reduce((sum, payment) => sum + asNumber(payment.amountPaid), 0) : 0;
    const paid = canPayments ? visiblePayments.filter((payment) => payment.partyType === 'supplier').reduce((sum, payment) => sum + asNumber(payment.amountPaid), 0) : 0;
    return {
      birds,
      mortality,
      mortalityRate: openingBirds > 0 ? (mortality / openingBirds) * 100 : 0,
      eggs,
      hdp: openingBirds > 0 ? (eggs / openingBirds) * 100 : 0,
      feedBags,
      avgWeight: weightSamples ? weightTotal / weightSamples : 0,
      sales,
      purchases,
      periodExpenses,
      received,
      paid,
      netCash: received - paid - periodExpenses,
    };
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
        if (asNumber(record.bodyWeightG) > 0) {
          weight += asNumber(record.bodyWeightG);
          weights += 1;
        }
      }
      return {
        date: shortDate(date),
        eggs: dayEggs,
        mortality: dayMortality,
        feed: Math.round(dayFeed * 100) / 100,
        weight: weights ? Math.round(weight / weights) : 0,
        hdp: birds ? Math.round((dayEggs / birds) * 1000) / 10 : 0,
      };
    });
  }, [visibleRecords, visibleBatches, allVisibleRecords]);

  const financeChart = useMemo(() => {
    const dates = Array.from(new Set(visibleOrders.map((order) => order.recordDate))).sort();
    return dates.map((date) => ({
      date: shortDate(date),
      sales: visibleOrders.filter((order) => order.recordDate === date && order.orderType === 'Sale').reduce((sum, order) => sum + asNumber(order.totalAmount), 0),
      purchases: visibleOrders.filter((order) => order.recordDate === date && order.orderType === 'Purchase').reduce((sum, order) => sum + asNumber(order.totalAmount), 0),
    }));
  }, [visibleOrders]);

  const flockRows = useMemo(
    () => activeBatches.map((batch) => ({ batch, metrics: computeBatchMetrics(batch, allVisibleRecords) })).sort((a, b) => b.metrics.balance - a.metrics.balance).slice(0, 8),
    [activeBatches, allVisibleRecords]
  );
  const lowStock = useMemo(
    () =>
      Object.entries(summaries?.feedLots ?? {})
        .map(([id, lot]) => ({
          id,
          name: lot.productName || products.find((product) => product.id === id)?.productName || id,
          balance: asNumber(lot.balance),
          reorder: products.find((product) => product.id === id)?.reorderLevel ?? 0,
        }))
        .filter((lot) => lot.reorder > 0 && lot.balance <= lot.reorder)
        .sort((a, b) => a.balance - b.balance),
    [summaries, products]
  );
  const outstanding = useMemo(
    () => (canCustomers ? Object.values(summaries?.customerBalances ?? {}).reduce((sum, balance) => sum + Math.max(0, -asNumber(balance.netBalance)), 0) : 0),
    [summaries, canCustomers]
  );
  const feedStock = useMemo(() => Object.values(summaries?.feedLots ?? {}).reduce((sum, lot) => sum + Math.max(0, asNumber(lot.balance)), 0), [summaries]);

  const alerts = useMemo(() => {
    const result: Array<{ label: string; detail: string; tone: 'red' | 'amber' | 'blue'; href: string }> = [];
    const lastDay = visibleRecords.filter((r) => r.recordDate === toDate).reduce((sum, r) => sum + asNumber(r.mortality), 0);
    const previous = visibleRecords.filter((r) => r.recordDate < toDate).reduce((sum, r) => sum + asNumber(r.mortality), 0);
    if (lastDay > 0 && previous > 0 && lastDay > (previous / Math.max(1, new Set(visibleRecords.map((r) => r.recordDate)).size - 1)) * 1.5) {
      result.push({ label: 'Mortality increased', detail: `${lastDay} birds recorded on the latest day`, tone: 'red', href: '/production/history' });
    }
    if (lowStock.length > 0) {
      result.push({ label: 'Feed stock is low', detail: `${lowStock.length} feed item${lowStock.length > 1 ? 's' : ''} below reorder level`, tone: 'amber', href: '/inventory' });
    }
    if (outstanding > 0) {
      result.push({ label: 'Customer balances outstanding', detail: formatNaira(outstanding), tone: 'amber', href: '/customers' });
    }
    const missingBatches = activeBatches.filter((batch) => !visibleRecords.some((record) => record.batchId === batch.batchId && record.recordDate === toDate));
    if (missingBatches.length > 0 && canProduction) {
      result.push({ label: 'Daily records missing', detail: `${missingBatches.length} active batch${missingBatches.length > 1 ? 'es have' : ' has'} no record for ${formatDisplayDate(toDate, dateFormat)}`, tone: 'blue', href: '/production' });
    }
    const pending = recentRecords.filter((record) => record.approvalStatus === 'pending' && batchIds.has(record.batchId)).length;
    if (pending > 0 && hasPerm('can_approve_production')) {
      result.push({ label: 'Approvals pending', detail: `${pending} production record${pending > 1 ? 's' : ''} awaiting review`, tone: 'blue', href: '/production/history' });
    }
    return result;
  }, [visibleRecords, toDate, lowStock, outstanding, activeBatches, canProduction, dateFormat, recentRecords, batchIds, hasPerm]);

  const recentActivity = useMemo(
    () =>
      [
        ...recentOrders.map((order) => ({
          id: order.id,
          date: order.recordDate,
          typeLabel: order.orderType,
          label: `${order.orderType} #${order.purchaseId}`,
          detail: formatNaira(order.totalAmount),
          tone: order.orderType === 'Sale' ? 'emerald' : 'blue',
        })),
        ...recentPayments.map((payment) => ({
          id: payment.id,
          date: payment.paymentDate,
          typeLabel: 'Payment',
          label: 'Payment recorded',
          detail: formatNaira(payment.amountPaid),
          tone: 'violet',
        })),
      ]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 6),
    [recentOrders, recentPayments]
  );
  const recentStaff = useMemo(
    () => staff.filter((member) => hasUnitAccess(member.assignedUnit || '')).filter((member) => member.employmentStatus !== 'Inactive').slice(0, 5),
    [staff, hasUnitAccess]
  );
  const refresh = async () => {
    await Promise.all([refreshSummariesAndRecent(), loadSecondaryData()]);
  };

  const applyRangeDays = (days: number) => {
    setFromDate(isoDaysAgo(days - 1));
    setToDate(isoToday());
  };

  if (loading && !summaries) {
    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="h-24 animate-pulse rounded-2xl bg-emerald-950/20 dark:bg-emerald-900/20 sm:h-32" />
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  const kpis = [
    { label: 'Active birds', value: canBatches || canProduction ? metrics.birds.toLocaleString() : 'Restricted', sub: `${activeBatches.length} active batch${activeBatches.length === 1 ? '' : 'es'}`, icon: Bird, tone: 'emerald', href: '/batches' },
    { label: 'Mortality rate', value: canProduction ? `${metrics.mortalityRate.toFixed(2)}%` : 'Restricted', sub: `${metrics.mortality.toLocaleString()} in range`, icon: Activity, tone: 'rose', href: '/production/history' },
    { label: 'Eggs / HDP', value: canProduction ? `${formatCrates(metrics.eggs)} · ${metrics.hdp.toFixed(1)}%` : 'Restricted', sub: 'Gross eggs in range', icon: Egg, tone: 'amber', href: '/production' },
    { label: 'Feed usage', value: canProduction ? `${metrics.feedBags.toFixed(1)} bg` : 'Restricted', sub: `${feedStock.toFixed(1)} bg in stock`, icon: Fuel, tone: 'orange', href: '/inventory' },
    { label: 'Sales', value: canSales ? formatNaira(metrics.sales) : 'Restricted', sub: 'Selected range', icon: TrendingUp, tone: 'blue', href: '/sales/history' },
    { label: 'Purchases', value: canPurchases ? formatNaira(metrics.purchases) : 'Restricted', sub: 'Selected range', icon: ShoppingCart, tone: 'indigo', href: '/purchases/history' },
    { label: 'Receivables', value: canCustomers ? formatNaira(outstanding) : 'Restricted', sub: 'Customer balances', icon: CircleDollarSign, tone: 'violet', href: '/customers' },
    { label: 'Net cash', value: canFinance || canPayments ? `${currency}${metrics.netCash.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : 'Restricted', sub: 'Receipts net expenses', icon: Banknote, tone: 'teal', href: '/finance' },
  ];

  const tooltipStyle = {
    backgroundColor: chartTheme.tooltipBg,
    borderColor: chartTheme.tooltipBorder,
    borderRadius: '0.75rem',
    color: chartTheme.tooltipText,
    fontSize: '12px',
    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.25)',
  };

  const productionTrendCard = (
    <Section
      eyebrow="Operations"
      title="Production trend"
      action={<span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{chartData.length} days</span>}
    >
      {canProduction && chartData.length > 0 ? (
        <div className="h-56 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
              <CartesianGrid stroke={chartTheme.gridStroke} strokeDasharray="3 3" />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartTheme.tickFill }} stroke={chartTheme.axisStroke} />
              <YAxis yAxisId="left" tick={{ fontSize: 11, fill: chartTheme.tickFill }} stroke={chartTheme.axisStroke} />
              <YAxis yAxisId="right" orientation="right" unit="%" tick={{ fontSize: 11, fill: chartTheme.tickFill }} stroke={chartTheme.axisStroke} />
              <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600 }} />
              <Legend wrapperStyle={{ fontSize: 11, color: chartTheme.tickFill }} />
              <Bar yAxisId="left" dataKey="eggs" name="Eggs" fill={chartTheme.amber} radius={[4, 4, 0, 0]} />
              <Line yAxisId="left" type="monotone" dataKey="feed" name="Feed bags" stroke="#F97316" strokeWidth={2} dot={false} />
              <Line yAxisId="left" type="monotone" dataKey="mortality" name="Mortality" stroke={chartTheme.rose} strokeWidth={2} dot={false} />
              <Line yAxisId="right" type="monotone" dataKey="hdp" name="HDP %" stroke={chartTheme.emerald} strokeWidth={2.5} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <EmptyState
          title={canProduction ? 'No production records in this range' : 'Production panel restricted'}
          description={canProduction ? 'Try a wider date range or select another farm unit.' : 'Your role does not include production access.'}
          icon={BarChart3}
        />
      )}
    </Section>
  );

  const cashMovementCard = (
    <Section
      eyebrow="Cash movement"
      title="Sales versus purchases"
      action={
        <Link to="/analytics" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
          Analytics
        </Link>
      }
    >
      {canSales || canPurchases ? (
        financeChart.length > 0 ? (
          <div className="h-56 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={financeChart} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
                <CartesianGrid stroke={chartTheme.gridStroke} strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: chartTheme.tickFill }} stroke={chartTheme.axisStroke} />
                <YAxis tick={{ fontSize: 11, fill: chartTheme.tickFill }} stroke={chartTheme.axisStroke} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600 }}
                  formatter={(value: number) => formatNaira(value)}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: chartTheme.tickFill }} />
                <Bar dataKey="sales" name="Sales" fill={chartTheme.emerald} radius={[4, 4, 0, 0]} />
                <Bar dataKey="purchases" name="Purchases" fill={chartTheme.violet} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState title="No transactions in this range" description="Sales and purchases will appear here when recorded." icon={ShoppingCart} />
        )
      ) : (
        <EmptyState title="Finance panels restricted" description="Your role does not include sales or purchase access." icon={FileWarning} />
      )}
    </Section>
  );

  const flockSummaryCard = (
    <Section eyebrow="Flock health" title="Flock summary by batch">
      <div className="space-y-2">
        {canBatches && flockRows.length > 0 ? (
          flockRows.map(({ batch, metrics: batchMetrics }) => (
            <Link
              to={`/batches?batch=${encodeURIComponent(batch.batchId)}`}
              key={batch.batchId}
              className="flex items-center justify-between rounded-xl border border-[var(--erp-border)] px-3 py-2.5 transition hover:border-emerald-500/40 hover:bg-emerald-50/60 dark:hover:bg-emerald-500/10"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100 sm:text-sm">{batch.batchId}</p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400 sm:text-xs">
                  {batch.breed} · {batch.buildingName} · {calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, batchMetrics.referenceDate)} wks
                </p>
              </div>
              <div className="shrink-0 pl-2 text-right">
                <p className="text-xs font-bold text-emerald-700 tabular-nums dark:text-emerald-400 sm:text-sm">{batchMetrics.balance.toLocaleString()}</p>
                <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">{batchMetrics.lossRate.toFixed(1)}% loss</p>
              </div>
            </Link>
          ))
        ) : (
          <EmptyState
            title={canBatches ? 'No active flocks' : 'Flock panel restricted'}
            description="Active batches and their latest balance will appear here."
            icon={Bird}
          />
        )}
      </div>
    </Section>
  );

  const lowStockCard = (
    <Section
      eyebrow="Stores"
      title="Below reorder level"
      action={
        <Link to="/inventory" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
          View inventory
        </Link>
      }
    >
      <div className="space-y-2">
        {canInventory && lowStock.length > 0 ? (
          lowStock.slice(0, 6).map((item) => (
            <Link
              to={`/inventory?product=${encodeURIComponent(item.id)}`}
              key={item.id}
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 transition hover:border-amber-300 dark:border-amber-500/30 dark:bg-amber-500/10"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Package className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-100 sm:text-sm">{item.name}</p>
              </div>
              <span className="shrink-0 pl-2 text-xs font-bold tabular-nums text-amber-800 dark:text-amber-300">
                {item.balance.toFixed(1)} / {item.reorder}
              </span>
            </Link>
          ))
        ) : (
          <EmptyState
            title={canInventory ? 'Stock levels look healthy' : 'Inventory panel restricted'}
            description={canInventory ? 'No feed items are currently below their reorder level.' : 'Your role does not include inventory access.'}
            icon={Package}
          />
        )}
      </div>
    </Section>
  );

  const staffCard = (
    <Section
      eyebrow="Team"
      title="Active staff directory"
      action={
        canStaff ? (
          <Link to="/staff" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
            Directory
          </Link>
        ) : undefined
      }
    >
      <div className="space-y-2">
        {canStaff && recentStaff.length > 0 ? (
          recentStaff.map((member) => (
            <div
              key={member.id}
              className="flex items-center justify-between rounded-xl border border-[var(--erp-border)] px-3 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                  {`${member.firstName?.[0] || ''}${member.surname?.[0] || ''}`}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100 sm:text-sm">
                    {member.firstName} {member.surname}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400 sm:text-xs">
                    {member.positionName || member.department || 'Farm staff'}
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 text-[11px] font-semibold ${
                  member.accountActive === false
                    ? 'text-slate-400 dark:text-slate-500'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {member.accountActive === false ? 'Inactive' : 'Active'}
              </span>
            </div>
          ))
        ) : (
          <EmptyState
            title={canStaff ? 'No staff records available' : 'Staff panel restricted'}
            description="Staff activity appears here when the staff directory is available."
            icon={Users}
          />
        )}
      </div>
    </Section>
  );

  const alertsCard = (
    <Section
      eyebrow="Attention needed"
      title="Operational alerts"
      action={<span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{alerts.length} open</span>}
    >
      <div className="space-y-2">
        {alerts.length > 0 ? (
          alerts.map((alert) => (
            <Link
              to={alert.href}
              key={alert.label}
              className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 transition hover:shadow-xs sm:gap-3 sm:px-3.5 sm:py-3 ${
                alert.tone === 'red'
                  ? 'border-rose-200 bg-rose-50/80 dark:border-rose-500/30 dark:bg-rose-500/10'
                  : alert.tone === 'amber'
                    ? 'border-amber-200 bg-amber-50/80 dark:border-amber-500/30 dark:bg-amber-500/10'
                    : 'border-sky-200 bg-sky-50/80 dark:border-sky-500/30 dark:bg-sky-500/10'
              }`}
            >
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  alert.tone === 'red'
                    ? 'text-rose-700 dark:text-rose-400'
                    : alert.tone === 'amber'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-sky-700 dark:text-sky-400'
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 sm:text-sm">{alert.label}</p>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 sm:text-xs">{alert.detail}</p>
              </div>
            </Link>
          ))
        ) : (
          <div className="erp-banner-success flex items-center gap-2.5 text-xs sm:gap-3 sm:text-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" />
            <span>No urgent alerts for the selected range.</span>
          </div>
        )}
      </div>
    </Section>
  );

  const activityCard = (
    <Section
      eyebrow="Latest activity"
      title="Recent sales, purchases & payments"
      action={
        <Link to="/sales/history" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
          History
        </Link>
      }
    >
      <div className="space-y-2.5">
        {recentActivity.length > 0 ? (
          recentActivity.map((item) => (
            <div
              key={`${item.id}-${item.date}`}
              className="flex items-center justify-between gap-3 border-b border-[var(--erp-border)] pb-2.5 last:border-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100 sm:text-sm">{item.label}</p>
                <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 sm:text-xs">
                  <span className={`font-medium ${activityToneText[item.tone] || ''}`}>{item.typeLabel}</span>
                  {' · '}
                  {formatDisplayDate(item.date, dateFormat)}
                </p>
              </div>
              <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-800 dark:text-slate-200 sm:text-sm">
                {item.detail}
              </span>
            </div>
          ))
        ) : (
          <EmptyState title="No recent activity" description="New transactions and payments will appear here." icon={Clock3} />
        )}
      </div>
    </Section>
  );

  return (
    <div className="space-y-4 pb-4 sm:space-y-5">
      {/* Frozen Mobile Unit Switcher, Date Filter Toggle & Refresh Bar */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1.5">
          {authorizedUnits.length <= 7 ? (
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="group" aria-label="Farm unit filter">
              <button
                type="button"
                onClick={() => setSelectedUnit('*')}
                aria-pressed={selectedUnit === '*'}
                className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  selectedUnit === '*'
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-600'
                    : 'border-[var(--erp-border)] bg-[var(--erp-surface)] text-slate-700 dark:text-slate-200'
                }`}
              >
                All
              </button>
              {authorizedUnits.map((unit) => (
                <button
                  key={unit.id}
                  type="button"
                  onClick={() => setSelectedUnit(unit.id)}
                  aria-pressed={selectedUnit === unit.id}
                  className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    selectedUnit === unit.id
                      ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-600'
                      : 'border-[var(--erp-border)] bg-[var(--erp-surface)] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {unit.name}
                </button>
              ))}
            </div>
          ) : (
            <select
              aria-label="Farm unit"
              value={selectedUnit}
              onChange={(event) => setSelectedUnit(event.target.value)}
              className="erp-select h-8 min-w-0 flex-1 text-xs font-semibold"
            >
              <option value="*">All Units</option>
              {authorizedUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            aria-label="Toggle date range"
            aria-expanded={mobileDateOpen}
            onClick={() => setMobileDateOpen((open) => !open)}
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition ${
              mobileDateOpen
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'border-[var(--erp-border)] bg-[var(--erp-surface)] text-slate-700 dark:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Refresh dashboard"
            onClick={refresh}
            disabled={loading || secondaryLoading}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface)] text-slate-700 transition active:bg-slate-100 disabled:opacity-60 dark:text-slate-200 dark:active:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || secondaryLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Mobile Compact Context Strip & Collapsible Date Controls */}
      <div className="space-y-2 md:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex min-w-0 items-center gap-1.5 truncate">
            <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
              {farmConfig?.info.farmName || 'Farm Book Ng'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileDateOpen((open) => !open)}
            className="inline-flex shrink-0 items-center gap-1 font-medium tabular-nums text-emerald-700 dark:text-emerald-400"
          >
            <CalendarDays className="h-3 w-3" />
            {formatDisplayDate(fromDate, dateFormat)} – {formatDisplayDate(toDate, dateFormat)}
          </button>
        </div>

        {mobileDateOpen && (
          <div className="erp-card space-y-2.5 p-3">
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { label: '7 Days', days: 7 },
                { label: '14 Days', days: 14 },
                { label: '30 Days', days: 30 },
              ].map((preset) => {
                const isActive = fromDate === isoDaysAgo(preset.days - 1) && toDate === isoToday();
                return (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => applyRangeDays(preset.days)}
                    aria-pressed={isActive}
                    className={`h-7 whitespace-nowrap rounded-lg border text-xs font-semibold transition ${
                      isActive
                        ? 'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-600'
                        : 'border-[var(--erp-border)] bg-[var(--erp-surface-2)] text-slate-700 hover:border-emerald-500/50 dark:text-slate-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                From
                <FormattedDateInput
                  aria-label="Dashboard start date"
                  value={fromDate}
                  onChange={setFromDate}
                  dateFormat={dateFormat}
                  className="erp-input mt-1 h-9 text-xs font-semibold tabular-nums"
                />
              </label>
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                To
                <FormattedDateInput
                  aria-label="Dashboard end date"
                  value={toDate}
                  onChange={setToDate}
                  dateFormat={dateFormat}
                  className="erp-input mt-1 h-9 text-xs font-semibold tabular-nums"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Desktop Executive Command Header */}
      <div className="hidden rounded-2xl border border-emerald-800/30 bg-gradient-to-br from-[#072E23] via-[#0B3C2D] to-[#0F4D3B] p-5 text-white shadow-lg dark:border-emerald-500/20 dark:from-[#0C1D1A] dark:via-[#0F2420] dark:to-[#132E28] md:block sm:p-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs text-emerald-200">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 font-medium tabular-nums">
                <Clock3 className="h-3.5 w-3.5" />
                {formatDisplayDate(isoToday(), dateFormat)}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium ${
                  isOnline ? 'bg-emerald-400/20 text-emerald-100' : 'bg-amber-400/25 text-amber-100'
                }`}
              >
                {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                {isOnline ? 'Online' : 'Offline mode'}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {farmConfig?.info.farmName || 'Farm Book Ng'}
            </h1>
            <p className="mt-1 max-w-xl text-sm text-emerald-100/90">
              Real-time flock production, feed &amp; egg stock, trading balances, and daily alerts.
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 xl:min-w-[560px] xl:grid-cols-4">
            <label className="text-xs font-medium text-emerald-100">
              Farm unit
              <select
                aria-label="Farm unit"
                value={selectedUnit}
                onChange={(event) => setSelectedUnit(event.target.value)}
                className="mt-1 w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm text-white outline-none transition focus:border-emerald-300 focus:ring-2 focus:ring-emerald-400/30 [color-scheme:dark]"
              >
                <option className="bg-slate-900 text-white" value="*">All Units</option>
                {authorizedUnits.map((unit) => (
                  <option className="bg-slate-900 text-white" key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-emerald-100">
              From
              <FormattedDateInput
                aria-label="Dashboard start date"
                tone="inverse"
                value={fromDate}
                onChange={setFromDate}
                dateFormat={dateFormat}
                className="mt-1 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-400/30"
              />
            </label>
            <label className="text-xs font-medium text-emerald-100">
              To
              <FormattedDateInput
                aria-label="Dashboard end date"
                tone="inverse"
                value={toDate}
                onChange={setToDate}
                dateFormat={dateFormat}
                className="mt-1 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-400/30"
              />
            </label>
            <button
              type="button"
              onClick={refresh}
              disabled={loading || secondaryLoading}
              className="mt-auto inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-emerald-950 shadow-xs transition hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-70"
            >
              <RefreshCw className={`h-4 w-4 ${loading || secondaryLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-white/10 pt-3 text-xs text-emerald-100/90">
          <span>Showing: <strong className="text-white">{unitLabel}</strong></span>
          <span>Last sync: <strong className="tabular-nums text-white">{summaries?.updatedAt ? new Date(summaries.updatedAt).toLocaleString() : 'Not available'}</strong></span>
          <span>Welcome, <strong className="text-white">{profile?.displayName || 'Farm user'}</strong></span>
        </div>
      </div>

      {secondaryError && (
        <div role="status" className="erp-banner-warning flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{secondaryError}</span>
        </div>
      )}
      {fromDate > toDate && (
        <div className="erp-banner-error flex items-center gap-2">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>Choose a start date on or before the end date.</span>
        </div>
      )}

      {/* KPI Grid: 2-column compact cards on mobile, 4-column on xl */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        {kpis.map(({ label, value, sub, icon: Icon, tone, href }) => (
          <Link
            key={label}
            to={href}
            className="erp-card group p-3 transition hover:-translate-y-0.5 hover:border-emerald-500/50 sm:p-5"
          >
            <div className="flex items-start justify-between gap-2 sm:gap-3">
              <div className="min-w-0">
                <p className="truncate text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400 sm:text-[11px]">
                  {label}
                </p>
                <p className="mt-1 truncate text-base font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100 sm:mt-2 sm:text-2xl">
                  {value}
                </p>
              </div>
              <span className={`shrink-0 rounded-lg p-1.5 sm:rounded-xl sm:p-2.5 ${kpiToneClasses[tone]}`}>
                <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400 sm:mt-2 sm:text-xs">{sub}</p>
          </Link>
        ))}
      </div>

      {/* Period Financial Result */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="erp-card p-2.5 sm:p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400 sm:text-[11px]">Revenue</p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400 sm:mt-2 sm:text-xl">
            {canSales ? formatNaira(metrics.sales) : 'Restricted'}
          </p>
          <p className="mt-0.5 hidden text-xs text-slate-500 dark:text-slate-400 sm:mt-1 sm:block">Sales in selected range</p>
        </div>
        <div className="erp-card p-2.5 sm:p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400 sm:text-[11px]">Expenses</p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-rose-700 dark:text-rose-400 sm:mt-2 sm:text-xl">
            {canFinance ? formatNaira(metrics.periodExpenses) : 'Restricted'}
          </p>
          <p className="mt-0.5 hidden text-xs text-slate-500 dark:text-slate-400 sm:mt-1 sm:block">Operating expenses recorded</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 dark:border-emerald-500/30 dark:bg-emerald-500/10 sm:rounded-2xl sm:p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-emerald-800 dark:text-emerald-300 sm:text-[11px]">
            Net Result
          </p>
          <p className="mt-1 truncate text-sm font-bold tabular-nums text-emerald-950 dark:text-emerald-200 sm:mt-2 sm:text-xl">
            {canSales && canFinance ? formatNaira(metrics.sales - metrics.purchases - metrics.periodExpenses) : 'Restricted'}
          </p>
          <p className="mt-0.5 hidden text-xs text-emerald-800/80 dark:text-emerald-300/80 sm:mt-1 sm:block">Revenue less purchases and expenses</p>
        </div>
      </div>

      {/* Mobile Urgent Alerts (always visible when open) */}
      {alerts.length > 0 && (
        <div className="md:hidden">
          {alertsCard}
        </div>
      )}

      {/* Mobile Segmented Workspace Switcher */}
      <div className="space-y-3 md:hidden">
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--erp-border)] bg-[var(--erp-surface)] p-1" role="tablist" aria-label="Dashboard sections">
          {([
            ['charts', 'Trends'],
            ['flocks', 'Flocks & Stock'],
            ['activity', 'Activity & Team'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mobileTab === key}
              onClick={() => setMobileTab(key)}
              className={`h-8 rounded-lg px-2 text-xs font-semibold transition ${
                mobileTab === key
                  ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mobileTab === 'charts' && (
          <div className="space-y-3">
            {productionTrendCard}
            {cashMovementCard}
          </div>
        )}

        {mobileTab === 'flocks' && (
          <div className="space-y-3">
            {flockSummaryCard}
            {lowStockCard}
          </div>
        )}

        {mobileTab === 'activity' && (
          <div className="space-y-3">
            {alerts.length === 0 && alertsCard}
            {activityCard}
            {staffCard}
          </div>
        )}
      </div>

      {/* Desktop Full Grid Layout (md+) */}
      <div className="hidden space-y-5 md:block">
        <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
          {productionTrendCard}
          {cashMovementCard}
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {flockSummaryCard}
          {lowStockCard}
          {staffCard}
        </div>

        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          {alertsCard}
          {activityCard}
        </div>
      </div>
    </div>
  );
}
