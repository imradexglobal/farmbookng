import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useState } from 'react';
import { Archive, Bird, CalendarDays, CheckCircle2, Eye, Filter, Pencil, Plus, RefreshCw, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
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
  const { batches, recentRecords, fullDailyHistoryLoaded, loadFullDailyHistory, lookups, farmConfig, refreshSummariesAndRecent } = useFarmData();
  const canCreate = hasPerm('can_create_batches');
  const canEdit = hasPerm('can_edit_batches');
  const canDelete = hasPerm('can_delete_batches');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const visibleBatches = useMemo(() => batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)), [batches, hasUnitAccess]);
  const authorizedUnits = useMemo(() => (farmConfig?.structure ?? []).filter(
    (u) => u.active && ['pen', 'brooder', 'house', 'fish_pond', 'other'].includes(u.unitType) && (hasUnitAccess(u.id) || hasUnitAccess(u.name))
  ), [farmConfig, hasUnitAccess]);

  const [showForm, setShowForm] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<Batch | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [breed, setBreed] = useState('all');
  const [sort, setSort] = useState<SortOption>('newest');
  const [form, setForm] = useState<BatchForm>({
    registrationId: 0, batchId: '', receivedDate: todayIso(), ageAtArrival: 0, arrivalWeight: 0,
    quantityReceived: 0, breed: '', birdType: 'Layer', active: true, farmId: 1, buildingName: 'Pen 1', hatchery: '',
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

  const rows = useMemo(() => visibleBatches
    .filter((b) => status === 'all' || (status === 'active' ? b.active : !b.active))
    .filter((b) => breed === 'all' || b.breed === breed)
    .filter((b) => `${b.batchId} ${b.buildingName} ${b.breed} ${b.birdType}`.toLowerCase().includes(search.trim().toLowerCase()))
    .map((b) => {
      const metric = batchMetrics.get(b.batchId) ?? { balance: b.quantityReceived, referenceDate: b.receivedDate, ageWeeks: calculateAgeWeeks(b.receivedDate, b.ageAtArrival, b.receivedDate), losses: 0, reconciliation: 0, sales: 0, lossRate: 0 };
      return { batch: b, ...metric };
    })
    .sort((a, b) => {
      if (sort === 'age') return b.ageWeeks - a.ageWeeks;
      if (sort === 'balance') return b.balance - a.balance;
      if (sort === 'pen') return a.batch.buildingName.localeCompare(b.batch.buildingName);
      const direction = sort === 'newest' ? -1 : 1;
      return direction * a.batch.receivedDate.localeCompare(b.batch.receivedDate);
    }), [visibleBatches, status, breed, search, batchMetrics, sort]);

  const stats = useMemo(() => ({
    active: visibleBatches.filter((b) => b.active).length,
    closed: visibleBatches.filter((b) => !b.active).length,
    birds: visibleBatches.filter((b) => b.active).reduce((total, b) => total + (batchMetrics.get(b.batchId)?.balance ?? b.quantityReceived), 0),
    low: visibleBatches.filter((b) => b.active && (batchMetrics.get(b.batchId)?.balance ?? b.quantityReceived) <= b.quantityReceived * 0.8).length,
  }), [visibleBatches, batchMetrics]);

  function openNewForm() {
    if (!canCreate) return;
    const defaultUnit = authorizedUnits[0];
    setError(''); setSelectedBatch(null);
    setForm({ registrationId: 0, batchId: '', receivedDate: todayIso(), ageAtArrival: 0, arrivalWeight: 0, quantityReceived: 0,
      breed: lookups.breeds?.[0]?.name || '', birdType: 'Layer', active: true, farmId: 1, unitId: defaultUnit?.id,
      buildingName: defaultUnit?.name || lookups.buildings?.[0]?.name || 'Pen 1', hatchery: lookups.hatcheries?.[0]?.name || '' });
    setShowForm(true);
  }

  function openEdit(b: Batch) {
    if (!canEdit) return;
    const { id: _id, ...rest } = b;
    setError(''); setSelectedBatch(null); setForm(rest); setShowForm(true); window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    if (form.registrationId > 0 ? !canEdit : !canCreate) return setError(form.registrationId > 0 ? 'You do not have permission to edit batches.' : 'You do not have permission to create batches.');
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
          setError(`Cannot close ${finalBatchId} while it has pending production records.`); setSaving(false); return;
        }
      }
      await saveBatch({ ...form, registrationId: regId, batchId: finalBatchId,
        closedDate: !form.active ? form.closedDate || todayIso() : undefined,
        closedBy: !form.active ? profile.email : undefined,
      }, profile.email, profile.role);
      setShowForm(false); await refreshSummariesAndRecent();
    } catch (err) { setError(userFriendlyError(err, 'save batch')); }
    finally { setSaving(false); }
  }

  async function handleDelete() {
    if (!profile || !canDelete || !form.registrationId) return;
    setError(''); setSaving(true);
    try {
      const records = await getDailyRecordsByBatch(form.batchId);
      if (records.length > 0) { setError(`Cannot delete ${form.batchId} because it has daily production records.`); setSaving(false); return; }
      if (!confirm(`Permanently delete empty batch ${form.batchId}?`)) { setSaving(false); return; }
      await deleteBatch(form.batchId, profile.email, profile.role); setShowForm(false); await refreshSummariesAndRecent();
    } catch (err) { setError(userFriendlyError(err, 'delete batch')); }
    finally { setSaving(false); }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-bold text-slate-900">Flocks & Batches</h1><p className="text-sm text-slate-500">Track flock lifecycle, live bird balance, age and production readiness.</p></div>
        {canCreate && <button onClick={openNewForm} className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-lg"><Plus className="w-4 h-4" /> Register batch</button>}
      </div>

      {error && <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium"><ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />{error}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Active flocks" value={stats.active.toLocaleString()} icon={<Bird className="w-4 h-4" />} tone="emerald" />
        <Stat label="Live birds" value={stats.birds.toLocaleString()} icon={<CheckCircle2 className="w-4 h-4" />} tone="blue" />
        <Stat label="Low balance" value={stats.low.toLocaleString()} icon={<ShieldAlert className="w-4 h-4" />} tone="amber" />
        <Stat label="Closed flocks" value={stats.closed.toLocaleString()} icon={<Archive className="w-4 h-4" />} tone="slate" />
      </div>

      {showForm && (form.registrationId > 0 ? canEdit : canCreate) && <form onSubmit={handleSave} className="bg-white p-5 sm:p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-800">{form.registrationId ? `Edit batch: ${form.batchId}` : 'Register new batch'}</h2><button type="button" onClick={() => setShowForm(false)} className="p-1 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Field label="Batch ID"><input disabled value={displayedBatchId} className="input bg-slate-100 font-mono text-slate-600" /></Field>
          <Field label="Received date"><FormattedDateInput required value={form.receivedDate} onChange={(receivedDate) => setForm({ ...form, receivedDate })} dateFormat={dateFormat} className="input" /></Field>
          <Field label="Quantity received"><input type="number" required min={1} value={form.quantityReceived} onChange={(e) => setForm({ ...form, quantityReceived: Number(e.target.value) })} className="input" /></Field>
          <Field label="Age at arrival (days)"><input type="number" min={0} value={form.ageAtArrival} onChange={(e) => setForm({ ...form, ageAtArrival: Number(e.target.value) })} className="input" /></Field>
          <Field label="Arrival weight"><input type="number" min={0} step="any" value={form.arrivalWeight} onChange={(e) => setForm({ ...form, arrivalWeight: Number(e.target.value) })} className="input" /></Field>
          <Field label="Bird type"><select value={form.birdType} onChange={(e) => setForm({ ...form, birdType: e.target.value })} className="input"><option>Layer</option><option>Broiler</option><option>Breeder</option><option>Other</option></select></Field>
          <Field label="Breed"><select value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })} className="input"><option value="">Select breed</option>{(lookups.breeds || []).map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></Field>
          <Field label="Building / pen"><select value={form.buildingName} onChange={(e) => { const unit = authorizedUnits.find((u) => u.name === e.target.value); setForm({ ...form, buildingName: e.target.value, unitId: unit?.id }); }} className="input">{(authorizedUnits.length ? authorizedUnits : (lookups.buildings || []).filter((b) => hasUnitAccess(b.name))).map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></Field>
          <Field label="Hatchery"><select value={form.hatchery} onChange={(e) => setForm({ ...form, hatchery: e.target.value })} className="input"><option value="">Select hatchery</option>{(lookups.hatcheries || []).map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></Field>
          {!form.active && <Field label="Closure reason"><select required value={form.closureReason || ''} onChange={(e) => setForm({ ...form, closureReason: e.target.value })} className="input"><option value="">Select reason</option><option>All birds sold</option><option>Flock depleted</option><option>End of production cycle</option><option>Disease incident</option><option>Data correction</option><option>Other</option></select></Field>}
        </div>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked, closureReason: e.target.checked ? undefined : form.closureReason })} className="w-4 h-4 accent-emerald-700" /> Active batch</label>
        <div className="flex flex-wrap gap-2 justify-between pt-2"><div>{form.registrationId > 0 && canDelete && <button type="button" disabled={saving} onClick={handleDelete} className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-50 text-red-700 border border-red-200 rounded-lg text-sm font-medium"><Trash2 className="w-4 h-4" /> Delete empty batch</button>}</div><div className="flex gap-2"><button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 border border-slate-300 rounded-lg text-sm">Cancel</button><button type="submit" disabled={saving} className="px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-medium">{saving ? 'Saving…' : 'Save batch'}</button></div></div>
      </form>}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-3 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2"><label className="relative flex-1"><Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search batch, pen, breed or bird type" className="input pl-9" /></label><select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="input lg:w-36"><option value="all">All statuses</option><option value="active">Active only</option><option value="closed">Closed only</option></select><select value={breed} onChange={(e) => setBreed(e.target.value)} className="input lg:w-36"><option value="all">All breeds</option>{breeds.map((item) => <option key={item}>{item}</option>)}</select><select value={sort} onChange={(e) => setSort(e.target.value as SortOption)} className="input lg:w-40"><option value="newest">Newest received</option><option value="oldest">Oldest received</option><option value="age">Oldest age</option><option value="balance">Lowest balance</option><option value="pen">Pen name</option></select></div>
        <div className="flex items-center justify-between text-xs text-slate-500"><span className="inline-flex items-center gap-1"><Filter className="w-3.5 h-3.5" /> Showing {rows.length} of {visibleBatches.length} flocks</span><button onClick={() => refreshSummariesAndRecent()} className="inline-flex items-center gap-1 hover:text-emerald-700"><RefreshCw className="w-3.5 h-3.5" /> Refresh balances</button></div>
      </div>

      {rows.length === 0 ? <div className="bg-white rounded-xl border border-slate-200 p-10 text-center"><Bird className="w-10 h-10 mx-auto text-slate-300" /><h2 className="mt-3 font-semibold text-slate-800">{visibleBatches.length ? 'No flocks match your filters' : 'No flocks found'}</h2><p className="mt-1 text-sm text-slate-500">{visibleBatches.length ? 'Clear the filters to see more batches.' : 'Register your first flock to begin tracking birds and production.'}</p>{canCreate && !visibleBatches.length && <button onClick={openNewForm} className="mt-4 px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-medium">Register first batch</button>}</div> : <>
        <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-slate-50 text-slate-600 border-b border-slate-200"><tr>{['Batch ID', 'Pen', 'Breed', 'Age at last record', 'Initial birds', 'Live birds', 'Net losses', 'Last record', 'Status', 'Actions'].map((heading) => <th key={heading} className="px-4 py-3 font-medium whitespace-nowrap">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map(({ batch: b, balance, ageWeeks, losses, lossRate, referenceDate }) => <tr key={b.batchId} className="hover:bg-emerald-50/40"><td className="px-4 py-3 font-medium text-slate-900">{b.batchId}</td><td className="px-4 py-3">{b.buildingName}</td><td className="px-4 py-3">{b.breed || '—'}</td><td className="px-4 py-3 whitespace-nowrap"><span className="font-medium">{ageWeeks} wks</span><span className="block text-xs text-slate-400">production age</span></td><td className="px-4 py-3 text-right">{b.quantityReceived.toLocaleString()}</td><td className={`px-4 py-3 text-right font-semibold ${balance <= 0 ? 'text-red-700' : balance <= b.quantityReceived * 0.8 ? 'text-amber-700' : 'text-emerald-700'}`}>{balance.toLocaleString()}<span className="block text-xs font-normal text-slate-400">{b.quantityReceived ? `${((balance / b.quantityReceived) * 100).toFixed(1)}% remaining` : '—'}</span></td><td className="px-4 py-3 text-right">{losses.toLocaleString()}<span className="block text-xs text-slate-400">{lossRate.toFixed(1)}% net loss</span></td><td className="px-4 py-3 whitespace-nowrap">{displayDate(referenceDate)}</td><td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${b.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{b.active ? 'Active' : 'Closed'}</span></td><td className="px-4 py-3"><div className="flex gap-1"><button onClick={() => setSelectedBatch(b)} title="View details" className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-emerald-700"><Eye className="w-4 h-4" /></button>{canEdit && <button onClick={() => openEdit(b)} title="Edit batch" className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-emerald-700"><Pencil className="w-4 h-4" /></button>}</div></td></tr>)}</tbody></table></div>
        <div className="md:hidden space-y-3">{rows.map(({ batch: b, balance, ageWeeks, losses, lossRate, referenceDate }) => <article key={b.batchId} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm"><div className="flex justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{b.batchId}</h3><p className="text-xs text-slate-500">{b.buildingName} · {b.breed || 'Breed not set'} · {b.birdType}</p></div><span className={`h-fit px-2 py-0.5 rounded-full text-xs font-medium ${b.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{b.active ? 'Active' : 'Closed'}</span></div><div className="grid grid-cols-3 gap-3 mt-4 text-sm"><div><p className="text-xs text-slate-400">Live birds</p><p className="font-semibold text-emerald-700">{balance.toLocaleString()}</p></div><div><p className="text-xs text-slate-400">Age</p><p className="font-semibold">{ageWeeks} weeks</p></div><div><p className="text-xs text-slate-400">Net losses</p><p className="font-semibold">{losses.toLocaleString()} <span className="text-xs font-normal text-slate-400">({lossRate.toFixed(1)}%)</span></p></div></div><div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between"><span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5" /> Last production: {displayDate(referenceDate)}</span><button onClick={() => setSelectedBatch(b)} className="text-emerald-700 font-medium">View details</button></div></article>)}</div>
      </>}

      {selectedBatch && <BatchDetails batch={selectedBatch} dateFormat={dateFormat} metric={batchMetrics.get(selectedBatch.batchId)} onClose={() => setSelectedBatch(null)} onEdit={canEdit ? () => openEdit(selectedBatch) : undefined} />}
    </div>
  );
}

function Stat({ label, value, icon, tone }: { label: string; value: string; icon: React.ReactNode; tone: 'emerald' | 'blue' | 'amber' | 'slate' }) {
  const colors = { emerald: 'bg-emerald-50 text-emerald-700', blue: 'bg-blue-50 text-blue-700', amber: 'bg-amber-50 text-amber-700', slate: 'bg-slate-100 text-slate-600' };
  return <div className="bg-white border border-slate-200 rounded-xl p-4"><div className={`w-8 h-8 rounded-lg flex items-center justify-center ${colors[tone]}`}>{icon}</div><p className="mt-3 text-xs text-slate-500">{label}</p><p className="text-xl font-bold text-slate-900">{value}</p></div>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div><label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>{children}</div>; }

function BatchDetails({ batch, dateFormat, metric, onClose, onEdit }: { batch: Batch; dateFormat: GeneralSettings['dateFormat']; metric?: { balance: number; referenceDate: string; ageWeeks: number; losses: number; reconciliation: number; sales: number; lossRate: number }; onClose: () => void; onEdit?: () => void }) {
  const referenceDate = metric?.referenceDate || batch.receivedDate;
  const age = metric?.ageWeeks ?? calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, referenceDate);
  return <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}><aside className="w-full max-w-lg h-full overflow-y-auto bg-white shadow-2xl p-5 sm:p-6" onClick={(e) => e.stopPropagation()}><div className="flex items-start justify-between"><div><p className="text-xs uppercase tracking-wide text-emerald-700 font-semibold">Flock details</p><h2 className="mt-1 text-xl font-bold text-slate-900">{batch.batchId}</h2><p className="text-sm text-slate-500">{batch.buildingName} · {batch.breed || 'Breed not set'}</p></div><button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button></div><div className="grid grid-cols-2 gap-3 mt-6">{[['Status', batch.active ? 'Active' : 'Closed'], ['Bird type', batch.birdType], ['Age at last record', `${age} weeks`], ['Last production', formatDisplayDate(referenceDate, dateFormat)], ['Initial birds', batch.quantityReceived.toLocaleString()], ['Live birds', (metric?.balance ?? batch.quantityReceived).toLocaleString()], ['Net losses', (metric?.losses ?? 0).toLocaleString()], ['Sales', (metric?.sales ?? 0).toLocaleString()], ['Reconciliation', (metric?.reconciliation ?? 0).toLocaleString()], ['Net loss %', `${(metric?.lossRate ?? 0).toFixed(1)}%`], ['Received', formatDisplayDate(batch.receivedDate, dateFormat)], ['Hatchery', batch.hatchery || '—']].map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold text-slate-800">{value}</p></div>)}</div><div className="mt-6 rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800"><p className="font-semibold">Age and balance source</p><p className="mt-1">A recorded actual flock count is a checkpoint: it becomes the live balance for that date. Otherwise the balance carries forward after mortality, culls, lab losses, sales, and any legacy reconciliation adjustment. Loss percentage excludes sales and adjusts recorded losses by reconciliation.</p></div><div className="mt-6 flex gap-2">{onEdit && <button onClick={onEdit} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-lg text-sm font-medium"><Pencil className="w-4 h-4" /> Edit batch</button>}<button onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg text-sm">Close</button></div></aside></div>;
}
