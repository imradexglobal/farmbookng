import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useState } from 'react';
import { Archive, Bird, CalendarDays, CheckCircle2, Eye, Filter, Pencil, Plus, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { deleteBatch, getDailyRecordsByBatch, saveBatch } from '../services/firestoreService';
import type { Batch } from '../types/farm';
import type { GeneralSettings } from '../types/farmConfig';
import { calculateAgeWeeks, computeBatchMetrics, formatDisplayDate } from '../utils/farmCalculations';

type StatusFilter = 'all' | 'active' | 'closed';
type SortOption = 'newest' | 'oldest' | 'age' | 'balance' | 'pen';

type BatchForm = Omit<Batch, 'id'>;

const todayIso = () => new Date().toISOString().slice(0, 10);

export function BatchesPage() {
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const { confirm } = useDialog();
  const { batches, recentRecords, fullDailyHistoryLoaded, loadFullDailyHistory, lookups, farmConfig, refreshSummariesAndRecent } = useFarmData();
  const canCreate = hasPerm('can_create_batches');
  const canEdit = hasPerm('can_edit_batches');
  const canDelete = hasPerm('can_delete_batches');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const visibleBatches = useMemo(() => batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)), [batches, hasUnitAccess]);
  const authorizedUnits = useMemo(
    () => (farmConfig?.structure ?? []).filter((u) => u.active && ['pen', 'brooder', 'house', 'fish_pond', 'other'].includes(u.unitType) && (hasUnitAccess(u.id) || hasUnitAccess(u.name))),
    [farmConfig, hasUnitAccess]
  );

  const [showForm, setShowForm] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<Batch | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [breed, setBreed] = useState('all');
  const [sort, setSort] = useState<SortOption>('newest');
  const [form, setForm] = useState<BatchForm>({
    registrationId: 0,
    batchId: '',
    receivedDate: todayIso(),
    ageAtArrival: 0,
    arrivalWeight: 0,
    quantityReceived: 0,
    breed: '',
    birdType: 'Layer',
    active: true,
    farmId: 1,
    buildingName: 'Pen 1',
    hatchery: '',
  });

  const nextRegId = useMemo(() => Math.max(0, ...batches.map((b) => b.registrationId)) + 1, [batches]);
  const breeds = useMemo(() => Array.from(new Set(visibleBatches.map((b) => b.breed).filter(Boolean))).sort(), [visibleBatches]);
  const displayDate = (value: string) => formatDisplayDate(value, dateFormat);

  useEffect(() => {
    if (!fullDailyHistoryLoaded) void loadFullDailyHistory();
  }, [fullDailyHistoryLoaded, loadFullDailyHistory]);

  function buildAutoBatchId(receivedDate: string, regId: number, buildingName: string) {
    const datePart = (receivedDate || todayIso()).replace(/-/g, '');
    return `${datePart}-${String(regId).padStart(3, '0')}-${buildingName || 'Pen'}`;
  }

  const displayedBatchId = form.registrationId > 0 ? form.batchId : buildAutoBatchId(form.receivedDate, nextRegId, form.buildingName);

  const batchMetrics = useMemo(() => {
    const metrics = new Map<string, ReturnType<typeof computeBatchMetrics>>();
    for (const batch of visibleBatches) {
      metrics.set(batch.batchId, computeBatchMetrics(batch, recentRecords));
    }
    return metrics;
  }, [visibleBatches, recentRecords]);

  const rows = useMemo(
    () =>
      visibleBatches
        .filter((b) => status === 'all' || (status === 'active' ? b.active : !b.active))
        .filter((b) => breed === 'all' || b.breed === breed)
        .filter((b) => `${b.batchId} ${b.buildingName} ${b.breed} ${b.birdType}`.toLowerCase().includes(search.trim().toLowerCase()))
        .map((b) => {
          const metric = batchMetrics.get(b.batchId) ?? {
            balance: b.quantityReceived,
            referenceDate: b.receivedDate,
            ageWeeks: calculateAgeWeeks(b.receivedDate, b.ageAtArrival, b.receivedDate),
            losses: 0,
            reconciliation: 0,
            sales: 0,
            lossRate: 0,
          };
          return { batch: b, ...metric };
        })
        .sort((a, b) => {
          if (sort === 'age') return b.ageWeeks - a.ageWeeks;
          if (sort === 'balance') return b.balance - a.balance;
          if (sort === 'pen') return a.batch.buildingName.localeCompare(b.batch.buildingName);
          const direction = sort === 'newest' ? -1 : 1;
          return direction * a.batch.receivedDate.localeCompare(b.batch.receivedDate);
        }),
    [visibleBatches, status, breed, search, batchMetrics, sort]
  );

  const stats = useMemo(
    () => ({
      active: visibleBatches.filter((b) => b.active).length,
      closed: visibleBatches.filter((b) => !b.active).length,
      birds: visibleBatches.filter((b) => b.active).reduce((total, b) => total + (batchMetrics.get(b.batchId)?.balance ?? b.quantityReceived), 0),
      low: visibleBatches.filter((b) => b.active && (batchMetrics.get(b.batchId)?.balance ?? b.quantityReceived) <= b.quantityReceived * 0.8).length,
    }),
    [visibleBatches, batchMetrics]
  );

  function openNewForm() {
    if (!canCreate) return;
    const defaultUnit = authorizedUnits[0];
    setError('');
    setSelectedBatch(null);
    setForm({
      registrationId: 0,
      batchId: '',
      receivedDate: todayIso(),
      ageAtArrival: 0,
      arrivalWeight: 0,
      quantityReceived: 0,
      breed: lookups.breeds?.[0]?.name || '',
      birdType: 'Layer',
      active: true,
      farmId: 1,
      unitId: defaultUnit?.id,
      buildingName: defaultUnit?.name || lookups.buildings?.[0]?.name || 'Pen 1',
      hatchery: lookups.hatcheries?.[0]?.name || '',
    });
    setShowForm(true);
  }

  function openEdit(b: Batch) {
    if (!canEdit) return;
    const { id: _id, ...rest } = b;
    setError('');
    setSelectedBatch(null);
    setForm(rest);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    if (form.registrationId > 0 ? !canEdit : !canCreate) {
      return setError(form.registrationId > 0 ? 'You do not have permission to edit batches.' : 'You do not have permission to create batches.');
    }
    setError('');
    if (form.quantityReceived <= 0) return setError('Quantity received must be greater than zero.');
    if (form.ageAtArrival < 0 || form.arrivalWeight < 0) return setError('Age and arrival weight cannot be negative.');
    if (form.receivedDate > todayIso()) return setError('Received date cannot be in the future.');
    if (form.registrationId > 0 && !form.active && !form.closureReason) return setError('Select a closure reason before closing this batch.');
    setSaving(true);
    try {
      const regId = form.registrationId || nextRegId;
      const finalBatchId = form.registrationId > 0 ? form.batchId : buildAutoBatchId(form.receivedDate, regId, form.buildingName);
      if (form.registrationId > 0 && !form.active) {
        const records = await getDailyRecordsByBatch(finalBatchId);
        if (records.some((r) => r.approvalStatus === 'pending')) {
          setError(`Cannot close ${finalBatchId} while it has pending production records.`);
          setSaving(false);
          return;
        }
      }
      await saveBatch(
        {
          ...form,
          registrationId: regId,
          batchId: finalBatchId,
          closedDate: !form.active ? form.closedDate || todayIso() : undefined,
          closedBy: !form.active ? profile.email : undefined,
        },
        profile.email,
        profile.role
      );
      setShowForm(false);
      await refreshSummariesAndRecent();
    } catch (err) {
      setError(userFriendlyError(err, 'save batch'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!profile || !canDelete || !form.registrationId) return;
    setError('');
    setSaving(true);
    try {
      const records = await getDailyRecordsByBatch(form.batchId);
      if (records.length > 0) {
        setError(`Cannot delete ${form.batchId} because it has daily production records.`);
        setSaving(false);
        return;
      }
      const ok = await confirm({
        title: 'Delete Empty Batch',
        message: `Permanently delete empty batch ${form.batchId}? This cannot be undone.`,
        confirmLabel: 'Delete batch',
        tone: 'danger',
      });
      if (!ok) {
        setSaving(false);
        return;
      }
      await deleteBatch(form.batchId, profile.email, profile.role);
      setShowForm(false);
      await refreshSummariesAndRecent();
    } catch (err) {
      setError(userFriendlyError(err, 'delete batch'));
    } finally {
      setSaving(false);
    }
  }

  const hasActiveMobileFilters = Boolean(search.trim() || breed !== 'all' || sort !== 'newest');

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Farm Operations"
          title="Flocks & Batches"
          description="Track flock lifecycle, live bird balance, age, and production readiness."
          actions={
            canCreate && (
              <button type="button" onClick={openNewForm} className="erp-btn-primary">
                <Plus className="h-4 w-4" /> Register batch
              </button>
            )
          }
        />
      </div>

      {/* Frozen Mobile Quick Bar: Status Switcher, Search Toggle & Register */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1.5">
          <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl border border-[var(--erp-border)] bg-[var(--erp-surface)] p-1" role="group" aria-label="Filter batches by status">
            {([
              ['all', 'All'],
              ['active', 'Active'],
              ['closed', 'Closed'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatus(key)}
                aria-pressed={status === key}
                className={`h-7 rounded-lg px-2 text-xs font-semibold transition ${
                  status === key
                    ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Toggle search and filters"
            aria-expanded={mobileFiltersOpen}
            onClick={() => setMobileFiltersOpen((open) => !open)}
            className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
              mobileFiltersOpen || hasActiveMobileFilters
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'border-[var(--erp-border)] bg-[var(--erp-surface)] text-slate-700 dark:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={openNewForm}
              className="erp-btn-primary h-9 shrink-0 px-2.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" /> New
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="erp-banner-error flex items-start gap-2 font-medium">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Mobile Compact 4-up KPI Strip */}
      <div className="grid grid-cols-4 gap-1.5 text-center md:hidden">
        <div className="erp-card p-2">
          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Active</p>
          <p className="mt-0.5 text-sm font-bold text-emerald-700 tabular-nums dark:text-emerald-400">{stats.active.toLocaleString()}</p>
        </div>
        <div className="erp-card p-2">
          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Birds</p>
          <p className="mt-0.5 text-sm font-bold text-sky-700 tabular-nums dark:text-sky-400">{stats.birds.toLocaleString()}</p>
        </div>
        <div className="erp-card p-2">
          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Low</p>
          <p className="mt-0.5 text-sm font-bold text-amber-700 tabular-nums dark:text-amber-400">{stats.low.toLocaleString()}</p>
        </div>
        <div className="erp-card p-2">
          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Closed</p>
          <p className="mt-0.5 text-sm font-bold text-slate-700 tabular-nums dark:text-slate-300">{stats.closed.toLocaleString()}</p>
        </div>
      </div>

      {/* Desktop KPI Grid */}
      <div className="hidden gap-3 md:grid md:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active flocks" value={stats.active.toLocaleString()} icon={Bird} tone="emerald" />
        <StatCard label="Live birds" value={stats.birds.toLocaleString()} icon={CheckCircle2} tone="sky" />
        <StatCard label="Low balance" value={stats.low.toLocaleString()} icon={ShieldAlert} tone="amber" />
        <StatCard label="Closed flocks" value={stats.closed.toLocaleString()} icon={Archive} tone="slate" />
      </div>

      {showForm && (form.registrationId > 0 ? canEdit : canCreate) && (
        <form onSubmit={handleSave} className="erp-card space-y-4 p-4 sm:p-6">
          <div className="flex items-center justify-between border-b border-[var(--erp-border)] pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">
              {form.registrationId ? `Edit batch: ${form.batchId}` : 'Register new batch'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              aria-label="Close batch form"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <div className="col-span-2 sm:col-span-1">
              <Field label="Batch ID">
                <input disabled value={displayedBatchId} className="erp-input h-9 font-mono text-xs sm:h-10" />
              </Field>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <Field label="Received date">
                <FormattedDateInput
                  required
                  value={form.receivedDate}
                  onChange={(receivedDate) => setForm({ ...form, receivedDate })}
                  dateFormat={dateFormat}
                  className="erp-input h-9 text-sm sm:h-10"
                />
              </Field>
            </div>
            <Field label="Quantity received">
              <input type="number" inputMode="numeric" required min={1} value={form.quantityReceived} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ ...form, quantityReceived: Number(e.target.value) })} className="erp-input h-9 tabular-nums sm:h-10" />
            </Field>
            <Field label="Age at arrival (days)">
              <input type="number" inputMode="numeric" min={0} value={form.ageAtArrival} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ ...form, ageAtArrival: Number(e.target.value) })} className="erp-input h-9 tabular-nums sm:h-10" />
            </Field>
            <Field label="Arrival weight">
              <input type="number" inputMode="decimal" min={0} step="any" value={form.arrivalWeight} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ ...form, arrivalWeight: Number(e.target.value) })} className="erp-input h-9 tabular-nums sm:h-10" />
            </Field>
            <Field label="Bird type">
              <select value={form.birdType} onChange={(e) => setForm({ ...form, birdType: e.target.value })} className="erp-select h-9 sm:h-10">
                <option>Layer</option>
                <option>Broiler</option>
                <option>Breeder</option>
                <option>Other</option>
              </select>
            </Field>
            <Field label="Breed">
              <select value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })} className="erp-select h-9 sm:h-10">
                <option value="">Select breed</option>
                {(lookups.breeds || []).map((item) => (
                  <option key={item.id} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Building / pen">
              <select
                value={form.buildingName}
                onChange={(e) => {
                  const unit = authorizedUnits.find((u) => u.name === e.target.value);
                  setForm({ ...form, buildingName: e.target.value, unitId: unit?.id });
                }}
                className="erp-select h-9 sm:h-10"
              >
                {(authorizedUnits.length ? authorizedUnits : (lookups.buildings || []).filter((b) => hasUnitAccess(b.name))).map((item) => (
                  <option key={item.id} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="col-span-2 sm:col-span-1">
              <Field label="Hatchery">
                <select value={form.hatchery} onChange={(e) => setForm({ ...form, hatchery: e.target.value })} className="erp-select h-9 sm:h-10">
                  <option value="">Select hatchery</option>
                  {(lookups.hatcheries || []).map((item) => (
                    <option key={item.id} value={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {!form.active && (
              <div className="col-span-2 sm:col-span-1">
                <Field label="Closure reason">
                  <select required value={form.closureReason || ''} onChange={(e) => setForm({ ...form, closureReason: e.target.value })} className="erp-select h-9 sm:h-10">
                    <option value="">Select reason</option>
                    <option>All birds sold</option>
                    <option>Flock depleted</option>
                    <option>End of production cycle</option>
                    <option>Disease incident</option>
                    <option>Data correction</option>
                    <option>Other</option>
                  </select>
                </Field>
              </div>
            )}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 sm:text-sm">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked, closureReason: e.target.checked ? undefined : form.closureReason })}
              className="h-4 w-4 accent-emerald-600"
            />
            Active batch
          </label>
          <div className="sticky bottom-[calc(3.25rem+1px+env(safe-area-inset-bottom))] z-20 -mx-4 flex flex-wrap items-center justify-between gap-2 rounded-b-[0.875rem] border-t border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-4 py-2.5 backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-3 sm:backdrop-blur-none">
            <div>
              {form.registrationId > 0 && canDelete && (
                <button type="button" disabled={saving} onClick={handleDelete} className="erp-btn-danger h-9 px-3 text-xs sm:h-auto">
                  <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="hidden sm:inline">Delete empty batch</span>
                  <span className="sm:hidden">Delete</span>
                </button>
              )}
            </div>
            <div className="flex flex-1 justify-end gap-2 sm:flex-none">
              <button type="button" onClick={() => setShowForm(false)} className="erp-btn-secondary h-9 px-3 text-xs sm:h-auto">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="erp-btn-primary h-9 flex-1 px-4 text-xs sm:h-auto sm:flex-none">
                {saving ? 'Saving…' : 'Save batch'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Mobile Collapsible Search & Filters */}
      {(mobileFiltersOpen || hasActiveMobileFilters) && (
        <div className="erp-card space-y-2.5 p-3 md:hidden">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search batch, pen, breed…"
              className="erp-input h-9 pl-9 text-xs"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <select value={breed} onChange={(e) => setBreed(e.target.value)} className="erp-select h-9 text-xs">
              <option value="all">All breeds</option>
              {breeds.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortOption)} className="erp-select h-9 text-xs">
              <option value="newest">Newest received</option>
              <option value="oldest">Oldest received</option>
              <option value="age">Oldest age</option>
              <option value="balance">Lowest balance</option>
              <option value="pen">Pen name</option>
            </select>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Filter className="h-3 w-3" /> {rows.length} of {visibleBatches.length} flocks
            </span>
            <button
              type="button"
              onClick={() => refreshSummariesAndRecent()}
              className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
        </div>
      )}

      {/* Desktop Search & Filters */}
      <div className="erp-card hidden space-y-3 p-4 md:block">
        <div className="flex flex-col gap-2.5 lg:flex-row">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search batch, pen, breed or bird type"
              className="erp-input pl-9"
            />
          </label>
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="erp-select lg:w-40">
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="closed">Closed only</option>
          </select>
          <select value={breed} onChange={(e) => setBreed(e.target.value)} className="erp-select lg:w-40">
            <option value="all">All breeds</option>
            {breeds.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortOption)} className="erp-select lg:w-44">
            <option value="newest">Newest received</option>
            <option value="oldest">Oldest received</option>
            <option value="age">Oldest age</option>
            <option value="balance">Lowest balance</option>
            <option value="pen">Pen name</option>
          </select>
        </div>
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Filter className="h-3.5 w-3.5" /> Showing {rows.length} of {visibleBatches.length} flocks
          </span>
          <button
            type="button"
            onClick={() => refreshSummariesAndRecent()}
            className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh balances
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={Bird}
          title={visibleBatches.length ? 'No flocks match your filters' : 'No flocks found'}
          description={visibleBatches.length ? 'Clear the filters to see more batches.' : 'Register your first flock to begin tracking birds and production.'}
          action={
            canCreate && !visibleBatches.length ? (
              <button type="button" onClick={openNewForm} className="erp-btn-primary">
                Register first batch
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="erp-table-wrap hidden md:block">
            <table className="erp-table">
              <thead>
                <tr>
                  <th className="whitespace-nowrap">Batch ID</th>
                  <th className="whitespace-nowrap">Pen</th>
                  <th className="whitespace-nowrap">Breed</th>
                  <th className="whitespace-nowrap">Age</th>
                  <th className="whitespace-nowrap text-right">Initial birds</th>
                  <th className="whitespace-nowrap text-right">Live birds</th>
                  <th className="whitespace-nowrap text-right">Net losses</th>
                  <th className="whitespace-nowrap">Last record</th>
                  <th className="whitespace-nowrap">Status</th>
                  <th className="whitespace-nowrap text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ batch: b, balance, ageWeeks, losses, lossRate, referenceDate }) => (
                  <tr key={b.batchId}>
                    <td className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">{b.batchId}</td>
                    <td className="text-slate-700 dark:text-slate-300">{b.buildingName}</td>
                    <td className="text-slate-600 dark:text-slate-400">{b.breed || '—'}</td>
                    <td className="whitespace-nowrap">
                      <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">{ageWeeks} wks</span>
                      <span className="block text-[11px] text-slate-400">production age</span>
                    </td>
                    <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">{b.quantityReceived.toLocaleString()}</td>
                    <td
                      className={`text-right font-semibold tabular-nums ${
                        balance <= 0
                          ? 'text-red-600 dark:text-red-400'
                          : balance <= b.quantityReceived * 0.8
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {balance.toLocaleString()}
                      <span className="block text-[11px] font-normal text-slate-400">
                        {b.quantityReceived ? `${((balance / b.quantityReceived) * 100).toFixed(1)}% remaining` : '—'}
                      </span>
                    </td>
                    <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {losses.toLocaleString()}
                      <span className="block text-[11px] text-slate-400">{lossRate.toFixed(1)}% net loss</span>
                    </td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-400">{displayDate(referenceDate)}</td>
                    <td>
                      <StatusBadge tone={b.active ? 'success' : 'neutral'}>
                        {b.active ? 'Active' : 'Closed'}
                      </StatusBadge>
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedBatch(b)}
                          title="View details"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-emerald-400"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(b)}
                            title="Edit batch"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-emerald-400"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2.5 md:hidden">
            {rows.map(({ batch: b, balance, ageWeeks, losses, lossRate, referenceDate }) => (
              <article key={b.batchId} className="erp-card p-3">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <h3 className="truncate font-mono text-xs font-bold text-slate-900 dark:text-slate-100">{b.batchId}</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {b.buildingName} · {b.breed || 'Breed not set'} · {b.birdType}
                    </p>
                  </div>
                  <StatusBadge tone={b.active ? 'success' : 'neutral'}>{b.active ? 'Active' : 'Closed'}</StatusBadge>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <p className="text-[10px] text-slate-400">Live birds</p>
                    <p className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{balance.toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400">Age</p>
                    <p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{ageWeeks} wks</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400">Net losses</p>
                    <p className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {losses.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">({lossRate.toFixed(1)}%)</span>
                    </p>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center justify-between border-t border-[var(--erp-border)] pt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <CalendarDays className="h-3 w-3" /> {displayDate(referenceDate)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(b)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--erp-border)] bg-[var(--erp-surface-2)] px-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedBatch(b)}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    >
                      Details
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {selectedBatch && (
        <BatchDetails
          batch={selectedBatch}
          dateFormat={dateFormat}
          metric={batchMetrics.get(selectedBatch.batchId)}
          onClose={() => setSelectedBatch(null)}
          onEdit={canEdit ? () => openEdit(selectedBatch) : undefined}
        />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="erp-label">{label}</label>
      {children}
    </div>
  );
}

function BatchDetails({
  batch,
  dateFormat,
  metric,
  onClose,
  onEdit,
}: {
  batch: Batch;
  dateFormat: GeneralSettings['dateFormat'];
  metric?: { balance: number; referenceDate: string; ageWeeks: number; losses: number; reconciliation: number; sales: number; lossRate: number };
  onClose: () => void;
  onEdit?: () => void;
}) {
  const referenceDate = metric?.referenceDate || batch.receivedDate;
  const age = metric?.ageWeeks ?? calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, referenceDate);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-[110] flex justify-end bg-slate-950/65 backdrop-blur-xs"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Batch ${batch.batchId} details`}
        onClick={(e) => e.stopPropagation()}
        className="h-full w-full max-w-lg overflow-y-auto border-l border-[var(--erp-border)] bg-white p-5 shadow-2xl dark:bg-[#121A24] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--erp-border)] pb-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-400">
              Flock details
            </p>
            <h2 className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-slate-100">{batch.batchId}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {batch.buildingName} · {batch.breed || 'Breed not set'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flock details"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          {[
            ['Status', batch.active ? 'Active' : 'Closed'],
            ['Bird type', batch.birdType],
            ['Age at last record', `${age} weeks`],
            ['Last production', formatDisplayDate(referenceDate, dateFormat)],
            ['Initial birds', batch.quantityReceived.toLocaleString()],
            ['Live birds', (metric?.balance ?? batch.quantityReceived).toLocaleString()],
            ['Net losses', (metric?.losses ?? 0).toLocaleString()],
            ['Sales', (metric?.sales ?? 0).toLocaleString()],
            ['Reconciliation', (metric?.reconciliation ?? 0).toLocaleString()],
            ['Net loss %', `${(metric?.lossRate ?? 0).toFixed(1)}%`],
            ['Received', formatDisplayDate(batch.receivedDate, dateFormat)],
            ['Hatchery', batch.hatchery || '—'],
          ].map(([label, value]) => (
            <div key={label} className="erp-card-muted p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</p>
              <p className="mt-1 font-semibold tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
            </div>
          ))}
        </div>

        <div className="erp-banner-info mt-5">
          <p className="font-semibold">Age and balance source</p>
          <p className="mt-1 text-xs leading-relaxed">
            A recorded actual flock count is a checkpoint: it becomes the live balance for that date. Otherwise the balance carries forward after mortality, culls, lab losses, sales, and any legacy reconciliation adjustment. Loss percentage excludes sales and adjusts recorded losses by reconciliation.
          </p>
        </div>

        <div className="sticky bottom-0 mt-5 -mx-5 flex gap-2 border-t border-[var(--erp-border)] bg-white/95 px-5 py-3 backdrop-blur dark:bg-[#121A24]/95 sm:-mx-6 sm:px-6">
          {onEdit && (
            <button type="button" onClick={onEdit} className="erp-btn-primary h-9 flex-1 text-xs sm:h-auto sm:flex-none">
              <Pencil className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> Edit batch
            </button>
          )}
          <button type="button" onClick={onClose} className="erp-btn-secondary h-9 flex-1 text-xs sm:h-auto sm:flex-none">
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}
