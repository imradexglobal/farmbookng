import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Egg,
  History,
  Minus,
  Plus,
  RotateCcw,
  Scale,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { deleteDailyRecord, getDailyRecordsByBatch, saveDailyRecord } from '../services/firestoreService';
import type {
  BodyWeightSample,
  DailyRecord,
  EggCollection,
  FeedUsageItem,
  MedicationUsageItem,
  MortalityLogEntry,
} from '../types/farm';
import {
  aggregateBodyWeightSamples,
  aggregateEggCollections,
  aggregateMortalityLogs,
  bagsToKg,
  calculateAgeWeeks,
  computeEggTargetMetrics,
  extractPenFromBatchId,
  getBatchClosingBalance,
  formatCrates,
  formatDisplayDate,
  kgToBags,
  requiredSampleBirds,
} from '../utils/farmCalculations';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';

type EntryTab = 'eggs' | 'mortality' | 'bodyweight' | 'flock' | 'inputs';

function makeId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function shiftIsoDate(isoDate: string, days: number): string {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : new Date().toISOString().slice(0, 10);
  const date = new Date(`${baseDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const COLLECTION_PRESETS = [
  { label: 'Morning', time: '10:00' },
  { label: 'Afternoon', time: '14:00' },
  { label: 'Evening', time: '17:00' },
];

const EVENT_TYPE_OPTIONS: Array<{
  value: MortalityLogEntry['eventType'];
  label: string;
  activeClass: string;
}> = [
  {
    value: 'mortality',
    label: 'Mortality',
    activeClass: 'border-red-500 bg-red-600 text-white dark:border-red-500 dark:bg-red-600',
  },
  {
    value: 'culled',
    label: 'Culled',
    activeClass: 'border-amber-500 bg-amber-600 text-white dark:border-amber-500 dark:bg-amber-600',
  },
  {
    value: 'lab',
    label: 'Lab',
    activeClass: 'border-violet-500 bg-violet-600 text-white dark:border-violet-500 dark:bg-violet-600',
  },
  {
    value: 'sold',
    label: 'Sold',
    activeClass: 'border-sky-500 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-600',
  },
];

interface TouchStepperProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  accentClass?: string;
}

function TouchStepper({ label, value, min = 0, max, onChange, accentClass = '' }: TouchStepperProps) {
  const canDecrement = value > min;
  const canIncrement = max === undefined || value < max;

  return (
    <div className="min-w-0">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <div className={`flex h-9 items-stretch overflow-hidden rounded-lg border border-slate-300 bg-white dark:border-slate-700 dark:bg-[#0F1721] ${accentClass}`}>
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={!canDecrement}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="flex w-9 shrink-0 items-center justify-center border-r border-slate-200 text-slate-600 transition active:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:active:bg-slate-800"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <input
          type="number"
          inputMode="numeric"
          aria-label={label}
          min={min}
          max={max}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const raw = Math.floor(Number(e.target.value) || 0);
            const clamped = max !== undefined ? Math.min(max, Math.max(min, raw)) : Math.max(min, raw);
            onChange(clamped);
          }}
          className="min-w-0 flex-1 bg-transparent px-1 text-center text-sm font-bold text-slate-900 tabular-nums focus:outline-none dark:text-slate-100"
        />
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={!canIncrement}
          onClick={() => onChange(max !== undefined ? Math.min(max, value + 1) : value + 1)}
          className="flex w-9 shrink-0 items-center justify-center border-l border-slate-200 text-slate-600 transition active:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:active:bg-slate-800"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function ProductionLogPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const { confirm } = useDialog();
  const {
    batches: allBatches,
    recentRecords: allRecords,
    recentOrders,
    summaries,
    targets,
    farmConfig,
    refreshSummariesAndRecent,
  } = useFarmData();

  const canCreate = hasPerm('can_create_production');
  const canEdit = hasPerm('can_edit_production');
  const canDelete = hasPerm('can_delete_production');
  const canApprove = hasPerm('can_approve_production');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';

  // Active batches only in the picker (#2)
  const activeBatches = useMemo(
    () => allBatches.filter((b) => b.active && hasUnitAccess(b.unitId || b.buildingName)),
    [allBatches, hasUnitAccess]
  );
  const authorizedBatches = useMemo(
    () => allBatches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)),
    [allBatches, hasUnitAccess]
  );
  const records = useMemo(
    () =>
      allRecords.filter((r) => {
        const b = allBatches.find((bt) => bt.batchId === r.batchId);
        return Boolean(b?.active) && hasUnitAccess(r.unitId || r.unitName || b?.unitId || b?.buildingName);
      }),
    [allRecords, allBatches, hasUnitAccess]
  );

  const shiftPresets = useMemo(() => {
    const active = (farmConfig?.sections.collectionShifts ?? []).filter((s) => s.active);
    return active.length > 0
      ? active.map((s) => ({ label: s.name, time: s.category || '12:00' }))
      : COLLECTION_PRESETS;
  }, [farmConfig]);

  const reasonOptions = useMemo(() => {
    const items = (farmConfig?.sections.mortalityReasons ?? []).filter((r) => r.active).map((r) => r.name);
    return items.length > 0
      ? items
      : ['Unknown', 'Heat Stress', 'Prolapse / Cannibalism', 'Respiratory / Newcastle', 'Coccidiosis / Enteritis', 'Predator / Injury', 'Weak / Runts'];
  }, [farmConfig]);

  const periodOptions = useMemo(() => {
    const items = (farmConfig?.sections.mortalityPeriods ?? []).filter((p) => p.active).map((p) => p.name);
    return items.length > 0 ? items : ['Morning', 'Afternoon', 'Night'];
  }, [farmConfig]);

  const [activeTab, setActiveTab] = useState<EntryTab>('eggs');
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Form state
  const [batchId, setBatchId] = useState(() => searchParams.get('batchId') || '');
  const [batchHistory, setBatchHistory] = useState<DailyRecord[]>([]);
  const [batchHistoryLoadedFor, setBatchHistoryLoadedFor] = useState('');
  const [recordDate, setRecordDate] = useState(() => /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('date') || '') ? searchParams.get('date')! : new Date().toISOString().slice(0, 10));
  const [actualFlockCount, setActualFlockCount] = useState(0);
  const [waterIntakeLiters, setWaterIntakeLiters] = useState(0);
  const [temperatureC, setTemperatureC] = useState(0);
  const [humidity, setHumidity] = useState(0);
  const [dayLengthMin, setDayLengthMin] = useState(0);
  const [notes, setNotes] = useState('');

  const [collections, setCollections] = useState<EggCollection[]>([]);
  const [mortalityLogs, setMortalityLogs] = useState<MortalityLogEntry[]>([]);
  const [weightUnit, setWeightUnit] = useState<'kg' | 'g'>('kg');
  const [bodyWeightSamples, setBodyWeightSamples] = useState<BodyWeightSample[]>([]);
  const [feedUsage, setFeedUsage] = useState<FeedUsageItem[]>([]);
  const [medicationUsage, setMedicationUsage] = useState<MedicationUsageItem[]>([]);
  const [draftRestored, setDraftRestored] = useState(false);

  const draftKey = profile?.tenantId ? `farmbookng_prod_draft_${profile.tenantId}_${profile.uid}` : null;

  // Restore draft on mount or tenant switch (#13)
  useEffect(() => {
    setBatchHistory([]);
    setBatchHistoryLoadedFor('');
    if (!draftKey) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw);
        setBatchId(d.batchId || searchParams.get('batchId') || '');
        if (d.recordDate) setRecordDate(d.recordDate);
        setEditingId(d.editingId !== undefined ? d.editingId : null);
        setActualFlockCount(d.actualFlockCount !== undefined && d.actualFlockCount !== null ? Math.max(0, Number(d.actualFlockCount) || 0) : 0);
        setWaterIntakeLiters(d.waterIntakeLiters ?? 0);
        setTemperatureC(d.temperatureC ?? 0);
        setHumidity(d.humidity ?? 0);
        setDayLengthMin(d.dayLengthMin ?? 0);
        setNotes(d.notes ?? '');
        setCollections(Array.isArray(d.collections) ? d.collections : []);
        setMortalityLogs(Array.isArray(d.mortalityLogs) ? d.mortalityLogs : []);
        setWeightUnit(d.weightUnit === 'g' ? 'g' : 'kg');
        setBodyWeightSamples(Array.isArray(d.bodyWeightSamples) ? d.bodyWeightSamples : []);
        setFeedUsage(Array.isArray(d.feedUsage) ? d.feedUsage : []);
        setMedicationUsage(Array.isArray(d.medicationUsage) ? d.medicationUsage : []);
        setDraftRestored(true);
      } else {
        setBatchId(searchParams.get('batchId') || '');
        setEditingId(null);
        setActualFlockCount(0);
        setWaterIntakeLiters(0);
        setTemperatureC(0);
        setHumidity(0);
        setDayLengthMin(0);
        setNotes('');
        setCollections([]);
        setMortalityLogs([]);
        setWeightUnit('kg');
        setBodyWeightSamples([]);
        setFeedUsage([]);
        setMedicationUsage([]);
        setDraftRestored(false);
      }
    } catch {
      // Ignore corrupt draft
    }
  }, [draftKey]);

  // Persist draft automatically on every change (#13)
  useEffect(() => {
    if (!draftKey) return;
    const payload = {
      batchId,
      recordDate,
      editingId,
      actualFlockCount,
      waterIntakeLiters,
      temperatureC,
      humidity,
      dayLengthMin,
      notes,
      collections,
      mortalityLogs,
      weightUnit,
      bodyWeightSamples,
      feedUsage,
      medicationUsage,
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [
    draftKey,
    batchId,
    recordDate,
    editingId,
    actualFlockCount,
    waterIntakeLiters,
    temperatureC,
    humidity,
    dayLengthMin,
    notes,
    collections,
    mortalityLogs,
    weightUnit,
    bodyWeightSamples,
    feedUsage,
    medicationUsage,
  ]);

  useEffect(() => {
    if (!batchId && activeBatches.length > 0) {
      setBatchId(activeBatches[0].batchId);
    }
  }, [activeBatches, batchId]);

  const existingForSelection = useMemo(
    () => records.find((r) => r.batchId === batchId && r.recordDate === recordDate),
    [records, batchId, recordDate]
  );
  const lastSelectionRef = useRef('');
  const lastAutoLoadedRecordRef = useRef('');

  const { feedLots, medLots } = useMemo(() => {
    return {
      feedLots: reconcileFeedLots(recentOrders, allRecords, summaries?.feedLots)
        .filter((v) => v.balance > 0)
        .map((v) => ({ id: v.id, bal: v.balance, productName: v.productName })),
      medLots: Object.entries(summaries?.medLots ?? {})
        .filter(([, v]) => v.balance > 0)
        .map(([id, v]) => ({ id, bal: v.balance, category: v.category })),
    };
  }, [summaries, recentOrders, allRecords]);

  const consolidated = useMemo(() => aggregateEggCollections(collections), [collections]);
  const mortalitySummary = useMemo(() => aggregateMortalityLogs(mortalityLogs), [mortalityLogs]);
  const bwSummary = useMemo(() => aggregateBodyWeightSamples(bodyWeightSamples), [bodyWeightSamples]);

  const selectedBatch = authorizedBatches.find((b) => b.batchId === batchId);
  const isBatchClosed = Boolean(selectedBatch && !selectedBatch.active);

  const activeTenantId = profile?.tenantId ?? '';
  const historyKey = activeTenantId && batchId ? `${activeTenantId}:${batchId}` : '';

  useEffect(() => {
    if (!batchId || !historyKey || batchHistoryLoadedFor === historyKey) return;
    let cancelled = false;
    getDailyRecordsByBatch(batchId).then((rows) => {
      if (!cancelled) {
        setBatchHistory(rows);
        setBatchHistoryLoadedFor(historyKey);
      }
    }).catch((err) => {
      if (!cancelled) setError(userFriendlyError(err, 'load this batch history'));
    });
    return () => { cancelled = true; };
  }, [batchId, historyKey, batchHistoryLoadedFor]);

  const flockHistory = useMemo(() => {
    if (!historyKey || batchHistoryLoadedFor !== historyKey) return records;
    const byId = new Map(records.map((record) => [record.id, record]));
    batchHistory.forEach((record) => byId.set(record.id, record));
    return [...byId.values()];
  }, [records, batchHistory, batchHistoryLoadedFor, batchId]);

  const selectedBatchRecords = useMemo(
    () => flockHistory.filter((record) => record.batchId === batchId),
    [flockHistory, batchId]
  );
  const previousBatchRecord = useMemo(() => selectedBatchRecords
    .filter((record) => record.recordDate < recordDate)
    .sort((a, b) => b.recordDate.localeCompare(a.recordDate))[0], [selectedBatchRecords, recordDate]);
  const lastRecordedDate = selectedBatchRecords.reduce<string | null>(
    (latest, record) => !latest || record.recordDate > latest ? record.recordDate : latest,
    null
  );
  const expectedNextDate = lastRecordedDate ? (() => {
    const date = new Date(`${lastRecordedDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  })() : '';
  const dateSequenceError = Boolean(
    selectedBatch &&
    batchHistoryLoadedFor === selectedBatch.batchId &&
    !existingForSelection &&
    expectedNextDate &&
    recordDate !== expectedNextDate
  );

  const openingBalanceForSelectedDate = useMemo(() => {
    if (!selectedBatch || recordDate < selectedBatch.receivedDate) return 0;
    const recordsBeforeDate = flockHistory.filter((record) => record.recordDate < recordDate);
    return getBatchClosingBalance(selectedBatch, recordsBeforeDate);
  }, [selectedBatch, recordDate, flockHistory]);

  const previewMetrics = useMemo(() => {
    if (!selectedBatch) return null;
    const age = calculateAgeWeeks(selectedBatch.receivedDate, selectedBatch.ageAtArrival, recordDate);
    const bal = openingBalanceForSelectedDate;
    return {
      age,
      bal,
      ...computeEggTargetMetrics(
        bal,
        consolidated.cratesProduced,
        consolidated.piecesProduced,
        age,
        targets,
        consolidated.crackedProduced,
        consolidated.damagedProduced ?? 0
      ),
    };
  }, [selectedBatch, recordDate, openingBalanceForSelectedDate, consolidated, targets]);

  const bookBalanceAfterDailyEvents =
    openingBalanceForSelectedDate -
    mortalitySummary.totalMortality -
    mortalitySummary.totalCulled -
    mortalitySummary.totalLab -
    mortalitySummary.totalSold;
  const liveActualTotal = actualFlockCount > 0 ? actualFlockCount : bookBalanceAfterDailyEvents;
  const reconciliationDelta = actualFlockCount > 0 ? actualFlockCount - bookBalanceAfterDailyEvents : 0;
  const displayedActualFlock = existingForSelection && !editingId
    ? Number(existingForSelection.actualFlockCount) > 0
      ? Number(existingForSelection.actualFlockCount)
      : openingBalanceForSelectedDate - existingForSelection.mortality - existingForSelection.culled - existingForSelection.lab - existingForSelection.sold + existingForSelection.reconciliation
    : liveActualTotal;

  const minSampleRequired = requiredSampleBirds(Math.max(0, liveActualTotal));

  function addCollection(presetOverride?: { label: string; time: string }) {
    const preset = presetOverride ?? shiftPresets[collections.length % shiftPresets.length];
    setCollections([
      ...collections,
      {
        collectionId: makeId(),
        label: presetOverride ? preset.label : (collections.length < 3 ? preset.label : `Collection ${collections.length + 1}`),
        collectionTime: preset.time,
        cratesProduced: 0,
        piecesProduced: 0,
        crackedProduced: 0,
        damagedProduced: 0,
        eggWeight: null,
        recordedBy: profile?.displayName || profile?.email || '',
        recordedByUid: profile?.uid || '',
        recordedAt: new Date().toISOString(),
      },
    ]);
  }

  function updateCollection(idx: number, patch: Partial<EggCollection>) {
    const next = [...collections];
    const updated = { ...next[idx], ...patch };
    updated.cratesProduced = Math.max(0, Math.floor(updated.cratesProduced || 0));
    updated.piecesProduced = Math.min(29, Math.max(0, Math.floor(updated.piecesProduced || 0)));
    updated.crackedProduced = Math.max(0, Math.floor(updated.crackedProduced || 0));
    updated.damagedProduced = Math.max(0, Math.floor(updated.damagedProduced || 0));
    if (patch.eggWeight !== undefined) {
      updated.eggWeight = patch.eggWeight === null || Number.isNaN(patch.eggWeight) ? null : Math.max(0, patch.eggWeight);
    }
    next[idx] = updated;
    setCollections(next);
  }

  function addMortalityEntry(eventType: MortalityLogEntry['eventType'] = 'mortality') {
    setMortalityLogs([
      ...mortalityLogs,
      {
        entryId: makeId(),
        eventType,
        count: 1,
        period: periodOptions[0] || 'Morning',
        reason: reasonOptions.includes('Unknown') ? 'Unknown' : reasonOptions[0] || 'Unknown',
        note: '',
        recordedBy: profile?.displayName || profile?.email || '',
        recordedAt: new Date().toISOString(),
      },
    ]);
  }

  function updateMortalityEntry(idx: number, patch: Partial<MortalityLogEntry>) {
    const next = [...mortalityLogs];
    const updated = { ...next[idx], ...patch };
    updated.count = Math.max(0, Math.floor(updated.count || 0));
    next[idx] = updated;
    setMortalityLogs(next);
  }

  function addBodyWeightRow() {
    setBodyWeightSamples([
      ...bodyWeightSamples,
      {
        sampleId: makeId(),
        birdsWeighed: 0,
        basketWeightG: 0,
        totalWeightG: 0,
        netWeightG: 0,
        avgWeightG: 0,
      },
    ]);
  }

  function updateBodyWeightRow(idx: number, field: 'birdsWeighed' | 'basket' | 'total', rawVal: number) {
    const val = Math.max(0, rawVal || 0);
    const factor = weightUnit === 'kg' ? 1000 : 1;
    const next = [...bodyWeightSamples];
    const cur = { ...next[idx] };
    if (field === 'birdsWeighed') cur.birdsWeighed = Math.floor(val);
    if (field === 'basket') cur.basketWeightG = Math.round(val * factor);
    if (field === 'total') cur.totalWeightG = Math.round(val * factor);
    cur.netWeightG = Math.max(0, cur.totalWeightG - cur.basketWeightG);
    cur.avgWeightG = cur.birdsWeighed > 0 ? Math.round((cur.netWeightG / cur.birdsWeighed) * 10) / 10 : 0;
    next[idx] = cur;
    setBodyWeightSamples(next);
  }

  function resetForm() {
    setEditingId(null);
    setActualFlockCount(0);
    setWaterIntakeLiters(0);
    setTemperatureC(0);
    setHumidity(0);
    setDayLengthMin(0);
    setNotes('');
    setCollections([]);
    setMortalityLogs([]);
    setBodyWeightSamples([]);
    setFeedUsage([]);
    setMedicationUsage([]);
    setError('');
    setDraftRestored(false);
    if (draftKey) localStorage.removeItem(draftKey);
  }

  function prefillFeedUsage() {
    if (!previousBatchRecord?.feedUsage?.length) {
      const firstLot = feedLots.find((lot) => !feedUsage.some((usage) => usage.productUniqueId === lot.id));
      setFeedUsage([...feedUsage, { productUniqueId: firstLot?.id || '', bagUsed: 0, kilogramsUsed: 0 }]);
      return;
    }

    const nextRows: FeedUsageItem[] = [...feedUsage];
    const priorTotals = new Map<string, number>();
    for (const usage of previousBatchRecord.feedUsage) {
      const source = feedLots.find((lot) => lot.id === usage.productUniqueId);
      const type = source?.productName || usage.productUniqueId.replace(/_\d+$/, '');
      priorTotals.set(type, (priorTotals.get(type) ?? 0) + usage.bagUsed);
    }
    for (const [type, total] of priorTotals) {
      const previousRows = previousBatchRecord.feedUsage.filter((usage) => {
        const source = feedLots.find((lot) => lot.id === usage.productUniqueId);
        return (source?.productName || usage.productUniqueId.replace(/_\d+$/, '')) === type;
      });
      const sourceIds = [...new Set(previousRows.map((usage) => usage.productUniqueId))];
      const candidates = [
        ...sourceIds.map((id) => feedLots.find((lot) => lot.id === id)).filter((lot): lot is (typeof feedLots)[number] => Boolean(lot)),
        ...feedLots.filter((lot) => lot.productName === type && !sourceIds.includes(lot.id)),
      ];
      const alreadyEntered = nextRows.reduce((sum, usage) => sum + (getFeedType(usage.productUniqueId) === type ? usage.bagUsed : 0), 0);
      let remaining = Math.max(0, total - alreadyEntered);
      for (const lot of candidates) {
        if (remaining <= 0.001) break;
        const alreadyFromLot = nextRows.reduce((sum, usage) => sum + (usage.productUniqueId === lot.id ? usage.bagUsed : 0), 0);
        const qty = Math.min(remaining, Math.max(0, lot.bal - alreadyFromLot));
        if (qty > 0) {
          const existingRow = nextRows.find((usage) => usage.productUniqueId === lot.id);
          if (existingRow) {
            existingRow.bagUsed += qty;
            existingRow.kilogramsUsed = bagsToKg(existingRow.bagUsed);
          } else {
            nextRows.push({ productUniqueId: lot.id, bagUsed: qty, kilogramsUsed: bagsToKg(qty) });
          }
          remaining -= qty;
        }
      }
    }
    setFeedUsage(nextRows);
  }

  function addFeedUsage() {
    if (feedUsage.length === 0 && previousBatchRecord?.feedUsage?.length) {
      prefillFeedUsage();
      return;
    }
    const nextLot = feedLots.find((lot) => {
      const alreadyEntered = feedUsage.reduce((sum, usage) => sum + (usage.productUniqueId === lot.id ? usage.bagUsed : 0), 0);
      return lot.bal - alreadyEntered > 0.001;
    });
    setFeedUsage([...feedUsage, { productUniqueId: nextLot?.id || '', bagUsed: 0, kilogramsUsed: 0 }]);
  }

  function availableFeedForEntry(index: number, lotId: string): number {
    const balance = feedLots.find((lot) => lot.id === lotId)?.bal ?? 0;
    const previousUsed = (editingId ? records.find((record) => record.id === editingId) : existingForSelection)
      ?.feedUsage?.filter((usage) => usage.productUniqueId === lotId)
      .reduce((sum, usage) => sum + usage.bagUsed, 0) ?? 0;
    const otherEntered = feedUsage.reduce((sum, usage, rowIndex) => rowIndex !== index && usage.productUniqueId === lotId ? sum + usage.bagUsed : sum, 0);
    return Math.max(0, balance + previousUsed - otherEntered);
  }

  function getFeedType(lotId: string): string {
    return feedLots.find((lot) => lot.id === lotId)?.productName || lotId.replace(/_\d+$/, '');
  }

  function loadForEdit(r: DailyRecord) {
    setEditingId(r.id);
    setBatchId(r.batchId);
    setRecordDate(r.recordDate);
    setActualFlockCount(Math.max(0, r.actualFlockCount ?? 0));
    setWaterIntakeLiters(r.waterIntakeLiters);
    setTemperatureC(r.temperatureC);
    setHumidity(r.humidity);
    setDayLengthMin(r.dayLengthMin);
    setNotes(r.notes);

    if (r.mortalityLogs && r.mortalityLogs.length > 0) {
      setMortalityLogs(r.mortalityLogs);
    } else {
      const legacyLogs: MortalityLogEntry[] = [];
      if (r.mortality > 0) legacyLogs.push({ entryId: makeId(), eventType: 'mortality', count: r.mortality, period: 'Morning', reason: 'Unknown', note: 'Historical record' });
      if (r.culled > 0) legacyLogs.push({ entryId: makeId(), eventType: 'culled', count: r.culled, period: 'Morning', reason: 'Unknown', note: 'Historical record' });
      if (r.lab > 0) legacyLogs.push({ entryId: makeId(), eventType: 'lab', count: r.lab, period: 'Morning', reason: 'Unknown', note: 'Historical record' });
      if (r.sold > 0) legacyLogs.push({ entryId: makeId(), eventType: 'sold', count: r.sold, period: 'Morning', reason: 'Unknown', note: 'Historical record' });
      setMortalityLogs(legacyLogs);
    }

    if (r.bodyWeightSamples && r.bodyWeightSamples.length > 0) {
      setWeightUnit(r.bodyWeightUnit || 'kg');
      setBodyWeightSamples(r.bodyWeightSamples);
    } else {
      setBodyWeightSamples([]);
    }

    if (r.eggCollections && r.eggCollections.length > 0) {
      setCollections(r.eggCollections);
    } else if (r.eggProduction) {
      setCollections([
        {
          collectionId: makeId(),
          label: 'Daily Entry',
          collectionTime: '12:00',
          cratesProduced: r.eggProduction.cratesProduced,
          piecesProduced: r.eggProduction.piecesProduced,
          crackedProduced: r.eggProduction.crackedProduced,
          damagedProduced: r.eggProduction.damagedProduced ?? 0,
          eggWeight: r.eggProduction.eggWeight,
        },
      ]);
    } else {
      setCollections([]);
    }

    setFeedUsage(r.feedUsage || []);
    setMedicationUsage(r.medicationUsage || []);
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  useEffect(() => {
    if (draftRestored) return;
    const selectionKey = `${batchId}\u0000${recordDate}`;
    const selectionChanged = lastSelectionRef.current !== selectionKey;
    if (selectionChanged) lastSelectionRef.current = selectionKey;

    if (existingForSelection) {
      if (selectionChanged && batchHistoryLoadedFor !== batchId) resetForm();
      const recordKey = `${selectionKey}:${existingForSelection.id}`;
      if (batchHistoryLoadedFor === batchId && lastAutoLoadedRecordRef.current !== recordKey) {
        lastAutoLoadedRecordRef.current = recordKey;
        loadForEdit(existingForSelection);
      }
    } else if (selectionChanged) {
      resetForm();
    }
  }, [batchId, recordDate, existingForSelection?.id, batchHistoryLoadedFor, draftRestored]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setError('');

    if (isBatchClosed) {
      setError('This batch is closed. Reopen it in Flocks & Batches before editing.');
      return;
    }

    if (selectedBatch && batchHistoryLoadedFor !== selectedBatch.batchId) {
      setError('This batch history is still loading. Wait for it to finish, then save the production record.');
      return;
    }

    const targetExisting = editingId ? records.find((r) => r.id === editingId) : existingForSelection;
    const isUpdate = Boolean(targetExisting);

    if (!isUpdate && dateSequenceError) {
      setError(`Daily flock records must be consecutive. The next valid date for this batch is ${formatDisplayDate(expectedNextDate, dateFormat)}.`);
      return;
    }

    if (isUpdate && !canEdit) {
      setError('You do not have permission to edit existing daily production records.');
      return;
    }
    if (!isUpdate && !canCreate) {
      setError('You do not have permission to create daily production records.');
      return;
    }

    if ([waterIntakeLiters, temperatureC, humidity, dayLengthMin].some((v) => v < 0)) {
      setError('Environmental metrics cannot be negative.');
      return;
    }

    const feedUsageByLot = new Map<string, number>();
    feedUsage.forEach((usage) => {
      if (usage.productUniqueId && usage.bagUsed > 0) feedUsageByLot.set(usage.productUniqueId, (feedUsageByLot.get(usage.productUniqueId) ?? 0) + usage.bagUsed);
    });
    for (const [lotId, entered] of feedUsageByLot) {
      const lotBal = feedLots.find((lot) => lot.id === lotId)?.bal ?? 0;
      const prevUsed = targetExisting?.feedUsage?.filter((usage) => usage.productUniqueId === lotId).reduce((sum, usage) => sum + usage.bagUsed, 0) ?? 0;
      const available = lotBal + prevUsed;
      if (entered > available + 0.001) {
        setError(`Feed over-usage blocked: "${lotId}" only has ${available.toFixed(2)} bags available (entered ${entered.toFixed(2)}).`);
        setActiveTab('inputs');
        return;
      }
    }
    for (const m of medicationUsage) {
      if (!m.productUniqueId || m.qtyUsed <= 0) continue;
      const lotBal = summaries?.medLots[m.productUniqueId]?.balance ?? 0;
      const prevUsed = targetExisting?.medicationUsage?.find((pm) => pm.productUniqueId === m.productUniqueId)?.qtyUsed ?? 0;
      const available = lotBal + prevUsed;
      if (m.qtyUsed > available + 0.001) {
        setError(`Medication over-usage blocked: "${m.productUniqueId}" only has ${available.toFixed(2)} available (entered ${m.qtyUsed}).`);
        setActiveTab('inputs');
        return;
      }
    }

    if (bodyWeightSamples.length > 0 && bwSummary.totalBirdsWeighed < minSampleRequired) {
      setError(
        `Body weight sample requires at least ${minSampleRequired} birds weighed (10% of flock, min 100 cap). Currently: ${bwSummary.totalBirdsWeighed} birds.`
      );
      setActiveTab('bodyweight');
      return;
    }

    if (liveActualTotal < 0) {
      setError(`This entry would reduce the flock below zero (${liveActualTotal.toLocaleString()} birds). Check the sold, mortality, cull, lab, and reconciliation counts.`);
      setActiveTab('mortality');
      return;
    }

    const reconciliationToSave = actualFlockCount > 0
      ? reconciliationDelta
      : targetExisting?.reconciliation ?? 0;

    if (previousBatchRecord?.feedUsage?.length) {
      const byType = (rows: FeedUsageItem[]) => {
        const totals = new Map<string, number>();
        rows.forEach((usage) => totals.set(getFeedType(usage.productUniqueId), (totals.get(getFeedType(usage.productUniqueId)) ?? 0) + usage.bagUsed));
        return totals;
      };
      const previousTotals = byType(previousBatchRecord.feedUsage);
      const currentTotals = byType(feedUsage);
      const types = new Set([...previousTotals.keys(), ...currentTotals.keys()]);
      const changed = [...types].some((type) => Math.abs((previousTotals.get(type) ?? 0) - (currentTotals.get(type) ?? 0)) > 0.01);
      if (changed) {
        const proceed = await confirm({
          title: 'Feed Difference Detected',
          message: 'Today’s feed type or total differs from the previous production date. Do you want to proceed with this feed entry?',
          confirmLabel: 'Proceed & Save',
        });
        if (!proceed) return;
      }
    }

    setSaving(true);
    try {
      const nextDailyId = targetExisting
        ? targetExisting.dailyRecordId
        : Math.max(0, ...records.map((r) => r.dailyRecordId)) + 1;
      const docId = targetExisting ? targetExisting.id : String(nextDailyId);

      const approvalStatus: 'pending' | 'approved' = canApprove ? 'approved' : 'pending';
      const resolvedUnitId =
        selectedBatch?.unitId ??
        farmConfig?.structure.find((u) => u.name === selectedBatch?.buildingName)?.id;

      const bodyWeightG =
        bodyWeightSamples.length > 0
          ? bwSummary.avgWeightG
          : targetExisting?.bodyWeightG ?? null;

      const payload: Omit<DailyRecord, 'id'> = {
        dailyRecordId: nextDailyId,
        batchId,
        ...(resolvedUnitId ? { unitId: resolvedUnitId } : {}),
        ...(selectedBatch?.buildingName ? { unitName: selectedBatch.buildingName } : {}),
        recordDate,
        reconciliation: reconciliationToSave,
        actualFlockCount,
        mortality: mortalitySummary.totalMortality,
        culled: mortalitySummary.totalCulled,
        sold: mortalitySummary.totalSold,
        lab: mortalitySummary.totalLab,
        waterIntakeLiters,
        temperatureC,
        humidity,
        bodyWeightG,
        dayLengthMin,
        notes,
        eggProduction:
          collections.length > 0
            ? {
                cratesProduced: consolidated.cratesProduced,
                piecesProduced: consolidated.piecesProduced,
                crackedProduced: consolidated.crackedProduced,
                damagedProduced: consolidated.damagedProduced,
                eggWeight: consolidated.eggWeight,
              }
            : null,
        eggCollections: collections,
        mortalityLogs,
        bodyWeightSamples,
        bodyWeightUnit: weightUnit,
        feedUsage,
        medicationUsage,
        approvalStatus,
        ...(approvalStatus === 'approved' ? { approvedBy: profile.email, approvedAt: new Date().toISOString() } : {}),
        recordedBy: targetExisting?.recordedBy || profile.displayName || profile.email,
        recordedByUid: targetExisting?.recordedByUid || profile.uid,
      };

      await saveDailyRecord(payload, docId, profile.email, profile.role, !isUpdate);
      lastAutoLoadedRecordRef.current = `${batchId}\u0000${recordDate}:${docId}`;
      resetForm();
      await refreshSummariesAndRecent();
      setBatchHistoryLoadedFor('');
    } catch (err) {
      setError(userFriendlyError(err, 'save record'));
    } finally {
      setSaving(false);
    }
  }

  const selectionStatus = existingForSelection ? existingForSelection.approvalStatus ?? 'approved' : 'new';
  const totalFeedBags = feedUsage.reduce((sum, item) => sum + (item.bagUsed || 0), 0);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Desktop Header */}
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Daily Operations"
          title="Daily Production & Egg Collections"
          description="Choose a flock and date, enter the day’s production, then save. Drafts are saved on this device."
          actions={
            <>
              <button
                type="button"
                onClick={() => navigate(`/production/history${batchId ? `?batchId=${encodeURIComponent(batchId)}` : ''}`)}
                className="erp-btn-secondary tabular-nums"
              >
                <History className="h-4 w-4" /> History ({selectedBatchRecords.length})
              </button>
              {(draftRestored || editingId) && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="erp-btn-secondary"
                >
                  <RotateCcw className="h-4 w-4" /> {editingId ? 'New Entry' : 'Discard Draft'}
                </button>
              )}
            </>
          }
        />
      </div>

      {error && (
        <div role="alert" className="erp-banner-error font-medium">
          {error}
        </div>
      )}

      {isBatchClosed && (
        <div className="erp-banner-warning font-medium">
          Batch <strong>{batchId}</strong> is closed. Editing is locked — reopen it in Flocks &amp; Batches to make changes.
        </div>
      )}

      {(canCreate || canEdit) && (
        <form onSubmit={handleSave} className="erp-card">
          {/* Frozen Mobile Pen Selector Bar */}
          <div className="sticky top-13 z-20 rounded-t-[0.875rem] border-b border-slate-200 bg-slate-50/95 px-3 py-2 backdrop-blur dark:border-slate-800 dark:bg-[#0F1721]/95 md:hidden">
            {activeBatches.length <= 10 ? (
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1" role="group" aria-label="Active flock batches">
                {activeBatches.map((b) => {
                  const active = b.batchId === batchId;
                  return (
                    <button
                      key={b.batchId}
                      type="button"
                      onClick={() => { setDraftRestored(false); setError(''); setBatchId(b.batchId); }}
                      aria-pressed={active}
                      className={`h-8 shrink-0 rounded-lg border px-2.5 text-xs font-semibold transition ${
                        active
                          ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-600'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-200'
                      }`}
                    >
                      {extractPenFromBatchId(b.batchId)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <select
                required
                aria-label="Active batch"
                value={batchId}
                onChange={(e) => { setDraftRestored(false); setError(''); setBatchId(e.target.value); }}
                className="erp-select h-9 text-xs font-semibold"
              >
                {activeBatches.map((b) => (
                  <option key={b.batchId} value={b.batchId}>
                    {extractPenFromBatchId(b.batchId)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Context Switcher: Date + Live Day Status */}
          <div className="space-y-2.5 border-b border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-[#0F1721] sm:p-5 md:rounded-t-[0.875rem]">
            {/* Mobile: Date Stepper + Slim Flock & Status Line */}
            <div className="space-y-2 md:hidden">
              <div className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  aria-label="Previous day"
                  onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, -1)); }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 active:bg-slate-100 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-200"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="relative min-w-0 flex-1">
                  <input
                    type="date"
                    required
                    aria-label="Production date"
                    value={recordDate}
                    onChange={(e) => { setDraftRestored(false); setError(''); setRecordDate(e.target.value); }}
                    className="erp-input h-9 w-full px-2.5 text-xs font-semibold text-transparent caret-transparent"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center pr-8 text-xs font-bold text-slate-900 tabular-nums dark:text-slate-100"
                  >
                    {formatDisplayDate(recordDate, dateFormat)}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Next day"
                  onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, 1)); }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 active:bg-slate-100 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-200"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* Slim Mobile Flock, Status & Quick Links Line */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-[#131C26]">
                <div className="flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <strong className="font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {displayedActualFlock.toLocaleString()}
                  </strong>
                  <span>birds</span>
                  {previewMetrics && (
                    <>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <span className="tabular-nums">{previewMetrics.age}w</span>
                    </>
                  )}
                  {selectionStatus === 'new' && <StatusBadge tone="neutral">New</StatusBadge>}
                  {selectionStatus === 'pending' && (
                    <StatusBadge tone="warning">
                      <Clock className="h-3 w-3" /> Pending
                    </StatusBadge>
                  )}
                  {selectionStatus === 'approved' && (
                    <StatusBadge tone="success">
                      <CheckCircle2 className="h-3 w-3" /> Approved
                    </StatusBadge>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {(draftRestored || editingId) && (
                    <button
                      type="button"
                      onClick={resetForm}
                      aria-label={editingId ? 'Reset entry' : 'Discard draft'}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-[#0F1721] dark:text-slate-200"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{editingId ? 'Reset' : 'Discard'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => navigate(`/production/history${batchId ? `?batchId=${encodeURIComponent(batchId)}` : ''}`)}
                    aria-label={`View history (${selectedBatchRecords.length} records)`}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 tabular-nums dark:border-slate-700 dark:bg-[#0F1721] dark:text-slate-200"
                  >
                    <History className="h-3 w-3" />
                    <span>{selectedBatchRecords.length}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Desktop Header Row (md+) */}
            <div className="hidden items-end gap-4 md:grid md:grid-cols-12">
              <div className="min-w-0 md:col-span-4">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Active batch
                </label>
                <select
                  required
                  value={batchId}
                  onChange={(e) => { setDraftRestored(false); setError(''); setBatchId(e.target.value); }}
                  className="erp-select h-10 min-w-0 truncate px-3 text-sm font-medium"
                >
                  {activeBatches.map((b) => (
                    <option key={b.batchId} value={b.batchId} title={b.batchId}>
                      {extractPenFromBatchId(b.batchId)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0 md:col-span-3">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Production date
                </label>
                <div className="flex min-w-0 items-stretch gap-1">
                  <button
                    type="button"
                    aria-label="Previous day"
                    title="Previous day"
                    onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, -1)); }}
                    className="shrink-0 rounded-lg border border-slate-300 bg-white px-2 text-slate-600 transition hover:bg-emerald-50 hover:text-emerald-800 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-300 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div className="relative min-w-0 flex-1">
                    <input
                      type="date"
                      required
                      aria-label="Production date"
                      value={recordDate}
                      onChange={(e) => { setDraftRestored(false); setError(''); setRecordDate(e.target.value); }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                          e.preventDefault();
                          setDraftRestored(false);
                          setError('');
                          setRecordDate((date) => shiftIsoDate(date, e.key === 'ArrowUp' ? 1 : -1));
                        }
                      }}
                      className="erp-input h-10 w-full min-w-0 px-3 text-sm font-medium text-transparent caret-transparent"
                    />
                    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center pr-8 text-sm font-medium text-slate-900 tabular-nums dark:text-slate-100">
                      {formatDisplayDate(recordDate, dateFormat)}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Next day"
                    title="Next day"
                    onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, 1)); }}
                    className="shrink-0 rounded-lg border border-slate-300 bg-white px-2 text-slate-600 transition hover:bg-emerald-50 hover:text-emerald-800 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-300 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_minmax(8rem,0.8fr)] gap-2 md:col-span-5">
                <div className="flex min-h-[76px] flex-col justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700/80 dark:bg-[#131C26]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">Day Status:</span>
                    {selectionStatus === 'new' && <StatusBadge tone="neutral">Not Yet Recorded</StatusBadge>}
                    {selectionStatus === 'pending' && (
                      <StatusBadge tone="warning">
                        <Clock className="h-3 w-3" /> Pending Approval
                      </StatusBadge>
                    )}
                    {selectionStatus === 'approved' && (
                      <StatusBadge tone="success">
                        <CheckCircle2 className="h-3 w-3" /> Approved
                      </StatusBadge>
                    )}
                  </div>
                  {previewMetrics && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Flock age: <strong className="tabular-nums text-slate-900 dark:text-slate-100">{previewMetrics.age} weeks</strong>
                    </p>
                  )}
                </div>
                <div className="flex min-h-[76px] flex-col justify-center rounded-xl bg-gradient-to-br from-emerald-800 to-emerald-950 px-3 py-2 text-white shadow-sm ring-1 ring-emerald-500/20">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-100">Actual flock</span>
                  <span className="text-2xl font-bold leading-tight tabular-nums">{displayedActualFlock.toLocaleString()}</span>
                  <span className="text-[10px] text-emerald-100/85">birds on selected date</span>
                </div>
              </div>
            </div>

            {dateSequenceError && (
              <div
                role="alert"
                className="erp-banner-warning flex flex-col gap-2 px-3 py-2 text-xs font-medium sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  Next consecutive date for this flock: <strong>{formatDisplayDate(expectedNextDate, dateFormat)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftRestored(false);
                    setError('');
                    setRecordDate(expectedNextDate);
                  }}
                  className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg bg-amber-600 px-3 text-xs font-bold text-white transition hover:bg-amber-700"
                >
                  Jump to {formatDisplayDate(expectedNextDate, dateFormat)}
                </button>
              </div>
            )}
          </div>

          {/* Mobile Compact Expandable Summary Strip */}
          <div className="border-b border-slate-200 bg-slate-50/50 px-3 py-1.5 dark:border-slate-800 dark:bg-[#0D141D] md:hidden">
            <button
              type="button"
              onClick={() => setMobileSummaryOpen((open) => !open)}
              aria-expanded={mobileSummaryOpen}
              className="flex min-h-[34px] w-full items-center justify-between gap-2 rounded-lg text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span>
                  <span className="text-slate-500 dark:text-slate-400">Saleable: </span>
                  <strong className="font-bold text-emerald-700 tabular-nums dark:text-emerald-300">
                    {formatCrates(consolidated.saleableEggs)}
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  <span className="text-slate-500 dark:text-slate-400">HDP: </span>
                  <strong className="font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {previewMetrics ? `${(previewMetrics.actualHdp * 100).toFixed(1)}%` : '-'}
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  <span className="text-slate-500 dark:text-slate-400">Losses: </span>
                  <strong className={`font-bold tabular-nums ${mortalitySummary.totalLosses > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {mortalitySummary.totalLosses}
                  </strong>
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                {mobileSummaryOpen ? 'Hide' : 'Totals'}
                {mobileSummaryOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </span>
            </button>

            {mobileSummaryOpen && (
              <div className="mt-2 grid grid-cols-3 gap-2 border-t border-slate-200 pt-2.5 text-center dark:border-slate-800">
                <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Collections</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums dark:text-slate-100">{collections.length}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Cracked</p>
                  <p className="text-sm font-bold text-amber-700 tabular-nums dark:text-amber-400">{consolidated.crackedProduced}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Damaged</p>
                  <p className="text-sm font-bold text-red-600 tabular-nums dark:text-red-400">{consolidated.damagedProduced ?? 0}</p>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50 p-2 dark:border-red-500/25 dark:bg-red-500/10">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Rejected</p>
                  <p className="text-sm font-bold text-red-700 tabular-nums dark:text-red-300">{consolidated.rejectedEggs}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Gross eggs</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums dark:text-slate-100">{consolidated.grossEggs.toLocaleString()}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 dark:border-emerald-500/25 dark:bg-emerald-500/10">
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Feed (bags)</p>
                  <p className="text-sm font-bold text-emerald-800 tabular-nums dark:text-emerald-300">{totalFeedBags.toFixed(1)}</p>
                </div>
              </div>
            )}
          </div>

          {/* Desktop KPI Strip */}
          <div className="hidden grid-cols-7 gap-3 border-b border-slate-200 bg-slate-50/50 px-5 py-3.5 text-center dark:border-slate-800 dark:bg-[#0D141D] md:grid">
            <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Collections</p>
              <p className="text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">{collections.length}</p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 dark:border-emerald-500/25 dark:bg-emerald-500/10">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Saleable eggs</p>
              <p className="text-base font-bold text-emerald-800 tabular-nums dark:text-emerald-300">
                {formatCrates(consolidated.saleableEggs)} <span className="text-xs font-medium">({consolidated.saleableEggs})</span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Cracked</p>
              <p className="text-base font-bold text-amber-700 tabular-nums dark:text-amber-400">{consolidated.crackedProduced}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Damaged</p>
              <p className="text-base font-bold text-red-600 tabular-nums dark:text-red-400">{consolidated.damagedProduced ?? 0}</p>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50 p-2 dark:border-red-500/25 dark:bg-red-500/10">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Total rejected</p>
              <p className="text-base font-bold text-red-700 tabular-nums dark:text-red-300">{consolidated.rejectedEggs}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#131C26]">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Gross collected</p>
              <p className="text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">{consolidated.grossEggs.toLocaleString()}</p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-white p-2 dark:border-emerald-500/25 dark:bg-[#131C26]">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Gross HDP %</p>
              <p className="text-base font-bold text-emerald-800 tabular-nums dark:text-emerald-400">
                {previewMetrics ? `${(previewMetrics.actualHdp * 100).toFixed(1)}%` : '-'}
              </p>
            </div>
          </div>

          {/* Section Tabs (In-flow on mobile to avoid stacked sticky headers; sticky below desktop header on md+) */}
          <div
            role="tablist"
            aria-label="Production entry sections"
            className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 dark:border-slate-800 dark:bg-[#121A24] sm:px-5 md:sticky md:top-14 md:z-20 md:bg-white/95 md:backdrop-blur md:dark:bg-[#121A24]/95"
          >
            {(
              [
                ['eggs', 'Eggs', 'Egg Collections', collections.length],
                ['mortality', 'Losses', 'Flock Events', mortalityLogs.length],
                ['inputs', 'Feed & Meds', 'Feed & Medication', feedUsage.length + medicationUsage.length],
                ['bodyweight', 'Weights', 'Body Weight', bodyWeightSamples.length],
                ['flock', 'Env & Count', 'Environment', null],
              ] as const
            ).map(([key, mobileLabel, desktopLabel, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                role="tab"
                aria-selected={activeTab === key}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-semibold transition sm:gap-2 sm:px-3 sm:py-2.5 sm:text-sm ${
                  activeTab === key
                    ? 'border-emerald-700 text-emerald-800 dark:border-emerald-400 dark:text-emerald-300'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">{mobileLabel}</span>
                <span className="hidden sm:inline">{desktopLabel}</span>
                {count !== null && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums ${
                      activeTab === key
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="space-y-4 p-3.5 sm:p-5">
            {/* TAB 1: EGG COLLECTIONS */}
            {activeTab === 'eggs' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    1 crate = 30 saleable eggs. Quick-tap a shift or add a custom collection.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {shiftPresets.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => addCollection(preset)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 active:scale-[0.98] dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                      >
                        <Plus className="h-3.5 w-3.5" /> {preset.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => addCollection()}
                      className="erp-btn-primary h-8 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Custom
                    </button>
                  </div>
                </div>

                {collections.length === 0 ? (
                  <EmptyState
                    icon={Egg}
                    title="No egg collections added yet"
                    description="Tap Morning, Afternoon, Evening, or Custom above to log today’s trays."
                  />
                ) : (
                  <>
                    {/* Mobile Egg Collection Cards */}
                    <div className="space-y-3 md:hidden">
                      {collections.map((c, idx) => {
                        const rowGross = c.cratesProduced * 30 + c.piecesProduced + c.crackedProduced + c.damagedProduced;
                        return (
                          <section key={c.collectionId} className="erp-card-muted space-y-2.5 p-3">
                            <div className="flex items-end gap-2">
                              <label className="min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Collection
                                <input
                                  type="text"
                                  required
                                  value={c.label}
                                  onChange={(e) => updateCollection(idx, { label: e.target.value })}
                                  className="erp-input mt-1 h-9 px-2.5 text-sm font-semibold"
                                  placeholder="e.g. Morning"
                                />
                              </label>
                              <label className="w-26 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Time
                                <input
                                  type="time"
                                  value={c.collectionTime}
                                  onChange={(e) => updateCollection(idx, { collectionTime: e.target.value })}
                                  className="erp-input mt-1 h-9 px-2 text-xs tabular-nums"
                                />
                              </label>
                              <button
                                type="button"
                                aria-label={`Remove ${c.label || `collection ${idx + 1}`}`}
                                onClick={() => setCollections(collections.filter((_, i) => i !== idx))}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 active:bg-red-50 dark:border-red-500/30 dark:bg-[#131C26] dark:text-red-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            {/* Primary Saleable Inputs with Touch Steppers */}
                            <div className="grid grid-cols-2 gap-2.5">
                              <TouchStepper
                                label="Crates"
                                value={c.cratesProduced}
                                onChange={(next) => updateCollection(idx, { cratesProduced: next })}
                              />
                              <TouchStepper
                                label="Pieces (0–29)"
                                value={c.piecesProduced}
                                max={29}
                                onChange={(next) => updateCollection(idx, { piecesProduced: next })}
                              />
                            </div>

                            {/* Secondary Defect & Weight Inputs */}
                            <div className="grid grid-cols-3 gap-2">
                              <label className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                                Cracked
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={c.crackedProduced}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateCollection(idx, { crackedProduced: Number(e.target.value) })}
                                  className="erp-input mt-1 h-9 border-amber-300 bg-amber-50/40 px-2 text-center text-sm font-semibold tabular-nums dark:border-amber-500/40 dark:bg-amber-500/10"
                                />
                              </label>
                              <label className="text-[11px] font-semibold uppercase tracking-wide text-red-600 dark:text-red-400">
                                Damaged
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={c.damagedProduced}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateCollection(idx, { damagedProduced: Number(e.target.value) })}
                                  className="erp-input mt-1 h-9 border-red-300 bg-red-50/40 px-2 text-center text-sm font-semibold tabular-nums dark:border-red-500/40 dark:bg-red-500/10"
                                />
                              </label>
                              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Wt (g)
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  step="any"
                                  min={0}
                                  placeholder="—"
                                  value={c.eggWeight ?? ''}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateCollection(idx, { eggWeight: e.target.value === '' ? null : Number(e.target.value) })}
                                  className="erp-input mt-1 h-9 px-2 text-center text-sm font-semibold tabular-nums"
                                />
                              </label>
                            </div>

                            <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs dark:border-slate-700/80">
                              <span className="text-slate-500 dark:text-slate-400">
                                Saleable: <strong className="font-semibold text-slate-800 tabular-nums dark:text-slate-200">{c.cratesProduced} cr {c.piecesProduced} pcs</strong>
                              </span>
                              <span className="font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                                Gross: {rowGross.toLocaleString()} eggs
                              </span>
                            </div>
                          </section>
                        );
                      })}

                      <section className="grid grid-cols-2 gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-500/25 dark:bg-emerald-500/10">
                        <div className="col-span-2 flex items-baseline justify-between border-b border-emerald-200 pb-2 dark:border-emerald-500/25">
                          <strong className="text-sm text-emerald-900 dark:text-emerald-300">Consolidated total</strong>
                          <span className="text-xs text-emerald-700 tabular-nums dark:text-emerald-400">{consolidated.cratesProduced} crates · {consolidated.piecesProduced} pieces</span>
                        </div>
                        <div className="rounded-lg bg-white/80 p-2 dark:bg-[#131C26]">
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">Saleable eggs</span>
                          <strong className="text-sm text-emerald-800 tabular-nums dark:text-emerald-300">{formatCrates(consolidated.saleableEggs)} ({consolidated.saleableEggs})</strong>
                        </div>
                        <div className="rounded-lg bg-white/80 p-2 dark:bg-[#131C26]">
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">Gross collected</span>
                          <strong className="text-sm text-slate-900 tabular-nums dark:text-slate-100">{consolidated.grossEggs.toLocaleString()}</strong>
                        </div>
                        <div className="rounded-lg bg-white/80 p-2 dark:bg-[#131C26]">
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">Cracked / damaged</span>
                          <strong className="text-sm text-amber-800 tabular-nums dark:text-amber-300">{consolidated.crackedProduced} / {consolidated.damagedProduced ?? 0}</strong>
                        </div>
                        <div className="rounded-lg bg-white/80 p-2 dark:bg-[#131C26]">
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">Rejected / Egg Wt</span>
                          <strong className="text-sm text-red-700 tabular-nums dark:text-red-300">{consolidated.rejectedEggs} · {consolidated.eggWeight ?? '—'} g</strong>
                        </div>
                      </section>
                    </div>

                    {/* Desktop Egg Collection Table */}
                    <div className="erp-table-wrap hidden md:block">
                      <table className="erp-table">
                        <thead>
                          <tr>
                            <th className="text-left">Collection</th>
                            <th className="text-left">Time</th>
                            <th className="text-right">Crates</th>
                            <th className="text-right">Pieces (0-29)</th>
                            <th className="text-right">Cracked</th>
                            <th className="text-right">Damaged</th>
                            <th className="text-right">Egg Wt (g)</th>
                            <th className="text-right">Gross</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {collections.map((c, idx) => {
                            const rowGross = c.cratesProduced * 30 + c.piecesProduced + c.crackedProduced + c.damagedProduced;
                            return (
                              <tr key={c.collectionId}>
                                <td><input type="text" required value={c.label} onChange={(e) => updateCollection(idx, { label: e.target.value })} className="erp-input w-28 px-2 py-1.5 text-sm" /></td>
                                <td><input type="time" value={c.collectionTime} onChange={(e) => updateCollection(idx, { collectionTime: e.target.value })} className="erp-input w-28 px-2 py-1.5 text-sm" /></td>
                                <td className="text-right"><input type="number" min={0} value={c.cratesProduced} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateCollection(idx, { cratesProduced: Number(e.target.value) })} className="erp-input w-20 px-2 py-1.5 text-right text-sm tabular-nums" /></td>
                                <td className="text-right"><input type="number" min={0} max={29} value={c.piecesProduced} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateCollection(idx, { piecesProduced: Number(e.target.value) })} className="erp-input w-20 px-2 py-1.5 text-right text-sm tabular-nums" /></td>
                                <td className="text-right"><input type="number" min={0} value={c.crackedProduced} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateCollection(idx, { crackedProduced: Number(e.target.value) })} className="erp-input w-20 border-amber-300 bg-amber-50/40 px-2 py-1.5 text-right text-sm tabular-nums dark:border-amber-500/40 dark:bg-amber-500/10" /></td>
                                <td className="text-right"><input type="number" min={0} value={c.damagedProduced} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateCollection(idx, { damagedProduced: Number(e.target.value) })} className="erp-input w-20 border-red-300 bg-red-50/40 px-2 py-1.5 text-right text-sm tabular-nums dark:border-red-500/40 dark:bg-red-500/10" /></td>
                                <td className="text-right"><input type="number" step="any" min={0} value={c.eggWeight ?? ''} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateCollection(idx, { eggWeight: e.target.value === '' ? null : Number(e.target.value) })} className="erp-input w-20 px-2 py-1.5 text-right text-sm tabular-nums" /></td>
                                <td className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{rowGross}</td>
                                <td className="text-right">
                                  <button type="button" onClick={() => setCollections(collections.filter((_, i) => i !== idx))} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"><Trash2 className="h-4 w-4" /></button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="border-t border-emerald-200 bg-emerald-50/70 font-semibold dark:border-emerald-500/25 dark:bg-emerald-500/10">
                          <tr>
                            <td colSpan={2} className="px-3.5 py-2.5 text-slate-900 dark:text-slate-100">Consolidated Total</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-900 dark:text-slate-100">{consolidated.cratesProduced}</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-900 dark:text-slate-100">{consolidated.piecesProduced}</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-amber-700 dark:text-amber-300">{consolidated.crackedProduced}</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-red-700 dark:text-red-300">{consolidated.damagedProduced ?? 0}</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">{consolidated.eggWeight ?? '-'}</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-900 dark:text-slate-100">{consolidated.grossEggs}</td>
                            <td></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 2: MORTALITY, CULLS, LAB & SOLD */}
            {activeTab === 'mortality' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All 4 event types (Mortality, Culled, Lab, Sold) deduct from flock balance with separate reasons and periods.
                  </p>
                  <button
                    type="button"
                    onClick={() => addMortalityEntry('mortality')}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Flock Loss / Sold
                  </button>
                </div>

                {mortalityLogs.length === 0 ? (
                  <EmptyState
                    title="No flock losses or bird sales recorded"
                    description="Tap Add Flock Loss / Sold to record mortality, culls, lab samples, or bird sales."
                  />
                ) : (
                  <>
                    {/* Mobile Flock Event Cards */}
                    <div className="space-y-3 md:hidden">
                      {mortalityLogs.map((m, idx) => (
                        <section key={m.entryId} className="erp-card-muted space-y-2.5 p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                              Flock Event #{idx + 1}
                            </span>
                            <button
                              type="button"
                              aria-label="Remove flock event"
                              onClick={() => setMortalityLogs(mortalityLogs.filter((_, i) => i !== idx))}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 active:bg-red-50 dark:border-red-500/30 dark:bg-[#131C26] dark:text-red-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>

                          {/* 4-way Segmented Type Selector */}
                          <div>
                            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              Event Type
                            </span>
                            <div className="grid grid-cols-4 gap-1.5">
                              {EVENT_TYPE_OPTIONS.map((opt) => {
                                const selected = m.eventType === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => updateMortalityEntry(idx, { eventType: opt.value })}
                                    className={`h-8 rounded-lg border px-1.5 text-xs font-semibold transition ${
                                      selected
                                        ? opt.activeClass
                                        : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-300'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Count Stepper + Period */}
                          <div className="grid grid-cols-2 items-end gap-2.5">
                            <TouchStepper
                              label="Bird Count"
                              value={m.count}
                              onChange={(next) => updateMortalityEntry(idx, { count: next })}
                            />
                            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              Period
                              <select
                                value={m.period}
                                onChange={(e) => updateMortalityEntry(idx, { period: e.target.value })}
                                className="erp-select mt-1 h-9 px-2.5 text-sm"
                              >
                                {periodOptions.map((p) => (<option key={p} value={p}>{p}</option>))}
                              </select>
                            </label>
                          </div>

                          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Reason
                            <select
                              value={m.reason}
                              onChange={(e) => updateMortalityEntry(idx, { reason: e.target.value })}
                              className="erp-select mt-1 h-9 px-2.5 text-sm"
                            >
                              {reasonOptions.map((r) => (<option key={r} value={r}>{r}</option>))}
                            </select>
                          </label>

                          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Comment / note
                            <input
                              type="text"
                              placeholder="Optional note..."
                              value={m.note}
                              onChange={(e) => updateMortalityEntry(idx, { note: e.target.value })}
                              className="erp-input mt-1 h-9 px-2.5 text-sm"
                            />
                          </label>
                        </section>
                      ))}

                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-center text-xs text-slate-600 dark:border-red-500/25 dark:bg-red-500/10 dark:text-slate-300">
                        <div>Mortality <strong className="block text-red-700 tabular-nums dark:text-red-300">{mortalitySummary.totalMortality}</strong></div>
                        <div>Culled <strong className="block text-amber-700 tabular-nums dark:text-amber-300">{mortalitySummary.totalCulled}</strong></div>
                        <div>Lab <strong className="block text-violet-700 tabular-nums dark:text-violet-300">{mortalitySummary.totalLab}</strong></div>
                        <div>Sold <strong className="block text-sky-700 tabular-nums dark:text-sky-300">{mortalitySummary.totalSold}</strong></div>
                        <div className="col-span-2">Total deducted <strong className="block text-slate-900 tabular-nums dark:text-slate-100">{mortalitySummary.totalLosses}</strong></div>
                      </div>
                    </div>

                    {/* Desktop Flock Event Table */}
                    <div className="erp-table-wrap hidden md:block">
                      <table className="erp-table">
                        <thead>
                          <tr>
                            <th className="text-left">Type</th>
                            <th className="text-right">Count</th>
                            <th className="text-left">Period</th>
                            <th className="text-left">Reason</th>
                            <th className="text-left">Comment / Note</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {mortalityLogs.map((m, idx) => (
                            <tr key={m.entryId}>
                              <td>
                                <select value={m.eventType} onChange={(e) => updateMortalityEntry(idx, { eventType: e.target.value as MortalityLogEntry['eventType'] })} className="erp-select w-32 px-2.5 py-1.5 text-sm">
                                  <option value="mortality">Mortality</option>
                                  <option value="culled">Culled</option>
                                  <option value="lab">Lab</option>
                                  <option value="sold">Sold</option>
                                </select>
                              </td>
                              <td className="text-right">
                                <input type="number" min={0} value={m.count} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateMortalityEntry(idx, { count: Number(e.target.value) })} className="erp-input w-20 px-2 py-1.5 text-right text-sm tabular-nums" />
                              </td>
                              <td>
                                <select value={m.period} onChange={(e) => updateMortalityEntry(idx, { period: e.target.value })} className="erp-select w-32 px-2.5 py-1.5 text-sm">
                                  {periodOptions.map((p) => (<option key={p} value={p}>{p}</option>))}
                                </select>
                              </td>
                              <td>
                                <select value={m.reason} onChange={(e) => updateMortalityEntry(idx, { reason: e.target.value })} className="erp-select w-48 px-2.5 py-1.5 text-sm">
                                  {reasonOptions.map((r) => (<option key={r} value={r}>{r}</option>))}
                                </select>
                              </td>
                              <td>
                                <input type="text" placeholder="Note..." value={m.note} onChange={(e) => updateMortalityEntry(idx, { note: e.target.value })} className="erp-input w-full min-w-[160px] px-2.5 py-1.5 text-sm" />
                              </td>
                              <td className="text-right">
                                <button type="button" onClick={() => setMortalityLogs(mortalityLogs.filter((_, i) => i !== idx))} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"><Trash2 className="h-4 w-4" /></button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t border-red-200 bg-red-50/70 font-semibold dark:border-red-500/25 dark:bg-red-500/10">
                          <tr>
                            <td colSpan={6} className="px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                              Mortality: <strong className="tabular-nums text-red-700 dark:text-red-300">{mortalitySummary.totalMortality}</strong>
                              <span className="mx-2 text-slate-300 dark:text-slate-600">|</span>
                              Culled: <strong className="tabular-nums text-amber-700 dark:text-amber-300">{mortalitySummary.totalCulled}</strong>
                              <span className="mx-2 text-slate-300 dark:text-slate-600">|</span>
                              Lab: <strong className="tabular-nums text-violet-700 dark:text-violet-300">{mortalitySummary.totalLab}</strong>
                              <span className="mx-2 text-slate-300 dark:text-slate-600">|</span>
                              Sold: <strong className="tabular-nums text-sky-700 dark:text-sky-300">{mortalitySummary.totalSold}</strong>
                              <span className="mx-2 text-slate-300 dark:text-slate-600">|</span>
                              Total Deducted: <strong className="tabular-nums text-slate-900 dark:text-slate-100">{mortalitySummary.totalLosses}</strong>
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 3: FEED & MEDICATION */}
            {activeTab === 'inputs' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="erp-card-muted space-y-3 p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Feed Usage (1 bag = 25 kg)</h3>
                    <button
                      type="button"
                      onClick={addFeedUsage}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-xs font-semibold text-white transition hover:bg-emerald-800 dark:bg-emerald-600"
                    >
                      <Plus className="h-3.5 w-3.5" /> {feedUsage.length === 0 && previousBatchRecord?.feedUsage?.length ? 'Prefill Yesterday' : 'Add Feed'}
                    </button>
                  </div>

                  {feedUsage.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">No feed usage logged for this day yet.</p>
                  )}

                  {feedUsage.map((f, idx) => {
                    const maxBags = availableFeedForEntry(idx, f.productUniqueId);
                    return (
                      <div key={idx} className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700/80 dark:bg-[#131C26]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Feed entry {idx + 1} · Max {maxBags.toFixed(2)} bags
                          </span>
                          <button
                            type="button"
                            aria-label="Remove feed entry"
                            onClick={() => setFeedUsage(feedUsage.filter((_, i) => i !== idx))}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Feed lot
                          <select
                            value={f.productUniqueId}
                            onChange={(e) => {
                              const next = [...feedUsage];
                              next[idx] = { ...f, productUniqueId: e.target.value };
                              setFeedUsage(next);
                            }}
                            className="erp-select mt-1 h-9 w-full px-2.5 text-sm"
                          >
                            {!feedLots.some((lot) => lot.id === f.productUniqueId) && (
                              <option value={f.productUniqueId}>{f.productUniqueId || 'Select feed lot'}</option>
                            )}
                            {feedLots.map((lot) => (
                              <option key={lot.id} value={lot.id}>{lot.id} ({lot.bal.toFixed(1)} bags)</option>
                            ))}
                          </select>
                        </label>

                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Bags
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min={0}
                              max={maxBags}
                              value={f.bagUsed}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => {
                                const bags = Math.min(maxBags, Math.max(0, Number(e.target.value)));
                                const next = [...feedUsage];
                                next[idx] = { ...f, bagUsed: bags, kilogramsUsed: bagsToKg(bags) };
                                setFeedUsage(next);
                              }}
                              className="erp-input mt-1 h-9 w-full px-2.5 text-center text-sm font-semibold tabular-nums"
                            />
                          </label>
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Kg
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min={0}
                              max={bagsToKg(maxBags)}
                              value={f.kilogramsUsed}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => {
                                const maxKg = bagsToKg(maxBags);
                                const kg = Math.min(maxKg, Math.max(0, Number(e.target.value)));
                                const next = [...feedUsage];
                                next[idx] = { ...f, kilogramsUsed: kg, bagUsed: kgToBags(kg) };
                                setFeedUsage(next);
                              }}
                              className="erp-input mt-1 h-9 w-full px-2.5 text-center text-sm font-semibold tabular-nums"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="erp-card-muted space-y-3 p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Medication &amp; Vaccines</h3>
                    <button
                      type="button"
                      onClick={() => setMedicationUsage([...medicationUsage, { productUniqueId: medLots[0]?.id || '', category: medLots[0]?.category || 'Medication', qtyUsed: 0, unit: 'ml' }])}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Medication
                    </button>
                  </div>

                  {medicationUsage.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">No medication or vaccine entries for this day yet.</p>
                  )}

                  {medicationUsage.map((m, idx) => (
                    <div key={idx} className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700/80 dark:bg-[#131C26]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Medication {idx + 1}
                        </span>
                        <button
                          type="button"
                          aria-label="Remove medication"
                          onClick={() => setMedicationUsage(medicationUsage.filter((_, i) => i !== idx))}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Product lot
                        <select
                          value={m.productUniqueId}
                          onChange={(e) => {
                            const lot = medLots.find((x) => x.id === e.target.value);
                            const next = [...medicationUsage];
                            next[idx] = { ...m, productUniqueId: e.target.value, category: lot?.category || m.category };
                            setMedicationUsage(next);
                          }}
                          className="erp-select mt-1 h-9 w-full px-2.5 text-sm"
                        >
                          <option value={m.productUniqueId}>{m.productUniqueId || 'Select lot'}</option>
                          {medLots.map((lot) => (
                            <option key={lot.id} value={lot.id}>{lot.id} ({lot.bal.toFixed(1)})</option>
                          ))}
                        </select>
                      </label>

                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Quantity
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min={0}
                            value={m.qtyUsed}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const next = [...medicationUsage];
                              next[idx] = { ...m, qtyUsed: Math.max(0, Number(e.target.value)) };
                              setMedicationUsage(next);
                            }}
                            className="erp-input mt-1 h-9 w-full px-2.5 text-center text-sm font-semibold tabular-nums"
                          />
                        </label>
                        <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Unit
                          <input
                            type="text"
                            value={m.unit}
                            onChange={(e) => {
                              const next = [...medicationUsage];
                              next[idx] = { ...m, unit: e.target.value };
                              setMedicationUsage(next);
                            }}
                            className="erp-input mt-1 h-9 w-full px-2.5 text-center text-sm font-semibold"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 4: BODY WEIGHT (#12) */}
            {activeTab === 'bodyweight' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Input Unit:</span>
                    <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-xs font-semibold dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setWeightUnit('kg')}
                        className={`h-8 px-3 transition ${weightUnit === 'kg' ? 'bg-emerald-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-[#131C26] dark:text-slate-300 dark:hover:bg-slate-800'}`}
                      >
                        Kilograms (kg)
                      </button>
                      <button
                        type="button"
                        onClick={() => setWeightUnit('g')}
                        className={`h-8 px-3 transition ${weightUnit === 'g' ? 'bg-emerald-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-[#131C26] dark:text-slate-300 dark:hover:bg-slate-800'}`}
                      >
                        Grams (g)
                      </button>
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Min sample: <strong className="tabular-nums text-slate-700 dark:text-slate-200">{minSampleRequired} birds</strong> (10% up to 100).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={addBodyWeightRow}
                    className="erp-btn-primary h-8 text-xs sm:h-auto"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Weighing Row
                  </button>
                </div>

                {bodyWeightSamples.length === 0 ? (
                  <EmptyState
                    icon={Scale}
                    title="No body weight samples added for today"
                    description="Tap Add Weighing Row if weighing birds."
                  />
                ) : (
                  <>
                    {/* Mobile Body Weight Cards */}
                    <div className="space-y-3 md:hidden">
                      {bodyWeightSamples.map((sample, idx) => {
                        const divisor = weightUnit === 'kg' ? 1000 : 1;
                        return (
                          <section key={sample.sampleId} className="erp-card-muted space-y-2.5 p-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Sample #{idx + 1}</span>
                              <button
                                type="button"
                                aria-label="Remove weighing sample"
                                onClick={() => setBodyWeightSamples(bodyWeightSamples.filter((_, i) => i !== idx))}
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 active:bg-red-50 dark:border-red-500/30 dark:bg-[#131C26] dark:text-red-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            <TouchStepper
                              label="Birds weighed"
                              value={sample.birdsWeighed}
                              onChange={(next) => updateBodyWeightRow(idx, 'birdsWeighed', next)}
                            />

                            <div className="grid grid-cols-2 gap-2.5">
                              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Basket ({weightUnit})
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  step="any"
                                  min={0}
                                  value={sample.basketWeightG / divisor}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateBodyWeightRow(idx, 'basket', Number(e.target.value))}
                                  className="erp-input mt-1 h-9 px-2.5 text-center text-sm font-semibold tabular-nums"
                                />
                              </label>
                              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Total ({weightUnit})
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  step="any"
                                  min={0}
                                  value={sample.totalWeightG / divisor}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateBodyWeightRow(idx, 'total', Number(e.target.value))}
                                  className="erp-input mt-1 h-9 px-2.5 text-center text-sm font-semibold tabular-nums"
                                />
                              </label>
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-center text-[11px]">
                              <div className="rounded-lg bg-white p-2 text-slate-500 dark:bg-[#131C26] dark:text-slate-400">
                                Net bird weight
                                <strong className="block text-sm text-slate-800 tabular-nums dark:text-slate-100">{sample.netWeightG.toLocaleString()} g</strong>
                              </div>
                              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-slate-500 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-slate-400">
                                Average / bird
                                <strong className="block text-sm text-emerald-800 tabular-nums dark:text-emerald-300">{sample.avgWeightG.toLocaleString()} g</strong>
                              </div>
                            </div>
                          </section>
                        );
                      })}

                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center text-[11px] text-slate-600 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-slate-300">
                        <div>
                          Birds / min
                          <strong className={`block text-sm tabular-nums ${bwSummary.totalBirdsWeighed >= minSampleRequired ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                            {bwSummary.totalBirdsWeighed} / {minSampleRequired}
                          </strong>
                        </div>
                        <div>
                          Net weight
                          <strong className="block text-sm text-slate-900 tabular-nums dark:text-slate-100">{bwSummary.totalNetWeightG.toLocaleString()} g</strong>
                        </div>
                        <div>
                          Average
                          <strong className="block text-sm text-emerald-800 tabular-nums dark:text-emerald-300">{bwSummary.avgWeightG ?? 0} g</strong>
                        </div>
                      </div>
                    </div>

                    {/* Desktop Body Weight Table */}
                    <div className="erp-table-wrap hidden md:block">
                      <table className="erp-table">
                        <thead>
                          <tr>
                            <th className="text-right">Birds Weighed</th>
                            <th className="text-right">Basket Wt ({weightUnit})</th>
                            <th className="text-right">Total Wt ({weightUnit})</th>
                            <th className="text-right">Net Bird Wt (g)</th>
                            <th className="text-right">Avg / Bird (g)</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {bodyWeightSamples.map((s, idx) => {
                            const div = weightUnit === 'kg' ? 1000 : 1;
                            return (
                              <tr key={s.sampleId}>
                                <td className="text-right">
                                  <input type="number" min={0} value={s.birdsWeighed} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateBodyWeightRow(idx, 'birdsWeighed', Number(e.target.value))} className="erp-input w-24 px-2 py-1.5 text-right text-sm tabular-nums" />
                                </td>
                                <td className="text-right">
                                  <input type="number" step="any" min={0} value={s.basketWeightG / div} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateBodyWeightRow(idx, 'basket', Number(e.target.value))} className="erp-input w-28 px-2 py-1.5 text-right text-sm tabular-nums" />
                                </td>
                                <td className="text-right">
                                  <input type="number" step="any" min={0} value={s.totalWeightG / div} onFocus={(e) => e.currentTarget.select()} onChange={(e) => updateBodyWeightRow(idx, 'total', Number(e.target.value))} className="erp-input w-28 px-2 py-1.5 text-right text-sm tabular-nums" />
                                </td>
                                <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">{s.netWeightG.toLocaleString()} g</td>
                                <td className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{s.avgWeightG.toLocaleString()} g</td>
                                <td className="text-right">
                                  <button type="button" onClick={() => setBodyWeightSamples(bodyWeightSamples.filter((_, i) => i !== idx))} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"><Trash2 className="h-4 w-4" /></button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="border-t border-emerald-200 bg-emerald-50/70 font-semibold dark:border-emerald-500/25 dark:bg-emerald-500/10">
                          <tr>
                            <td className="px-3.5 py-2.5 text-right tabular-nums">
                              <span className={bwSummary.totalBirdsWeighed >= minSampleRequired ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}>
                                {bwSummary.totalBirdsWeighed} / {minSampleRequired} min
                              </span>
                            </td>
                            <td colSpan={2} className="px-3.5 py-2.5 text-right text-xs text-slate-500 dark:text-slate-400">Overall Average:</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-900 dark:text-slate-100">{bwSummary.totalNetWeightG.toLocaleString()} g</td>
                            <td className="px-3.5 py-2.5 text-right tabular-nums text-emerald-800 dark:text-emerald-300">{bwSummary.avgWeightG ?? 0} g</td>
                            <td></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 5: ENVIRONMENT & LIVE RECONCILIATION (#11) */}
            {activeTab === 'flock' && (
              <div className="space-y-4">
                <div className="flex flex-col justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/90 p-4 dark:border-emerald-500/25 dark:bg-emerald-500/10 sm:flex-row sm:items-center">
                  <div className="max-w-xs flex-1">
                    <label className="mb-1 block text-xs font-semibold text-emerald-900 dark:text-emerald-300">Actual flock count</label>
                    <input
                      type="number"
                      inputMode="numeric"
                      step="1"
                      min={0}
                      value={actualFlockCount}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setActualFlockCount(Math.max(0, Number(e.target.value) || 0))}
                      className="erp-input h-9 font-semibold tabular-nums sm:h-10"
                    />
                    <p className="mt-1 text-[11px] text-emerald-800 dark:text-emerald-300/80">
                      Leave at 0 until a head count is done. Entered count compares against expected flock.
                    </p>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-xs text-emerald-700 tabular-nums dark:text-emerald-300/80">
                      Book after losses/sales: {bookBalanceAfterDailyEvents.toLocaleString()} · Adj: {reconciliationDelta > 0 ? '+' : ''}{reconciliationDelta.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">Current Actual Flock Total (Live)</p>
                    <p className="text-2xl font-bold text-emerald-900 tabular-nums dark:text-emerald-200">{liveActualTotal.toLocaleString()} birds</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                  {[
                    ['Water Intake (L)', waterIntakeLiters, setWaterIntakeLiters],
                    ['Temperature (°C)', temperatureC, setTemperatureC],
                    ['Humidity (%)', humidity, setHumidity],
                    ['Day Length (min)', dayLengthMin, setDayLengthMin],
                  ].map(([label, val, setter]) => (
                    <div key={String(label)}>
                      <label className="erp-label">{String(label)}</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={0}
                        value={Number(val)}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => (setter as (n: number) => void)(Number(e.target.value))}
                        className="erp-input h-9 text-sm font-semibold tabular-nums sm:h-10 sm:font-normal"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Scrollable Mobile Notes Input */}
            <div className="pt-1 md:hidden">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Daily notes / observations
              </label>
              <input
                type="text"
                placeholder="Daily notes / observations..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="erp-input h-9 w-full"
              />
            </div>

            {/* Frozen / Sticky Bottom Save Bar */}
            <div className="sticky bottom-[calc(3.25rem+1px+env(safe-area-inset-bottom))] z-20 -mx-3.5 flex items-center gap-2 rounded-b-[0.875rem] border-t border-slate-200 bg-white/95 px-3.5 py-2 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur dark:border-slate-800 dark:bg-[#121A24]/95 dark:shadow-[0_-4px_16px_rgba(0,0,0,0.35)] sm:-mx-5 sm:px-5 md:bottom-0 md:justify-between md:gap-3 md:py-3">
              <input
                type="text"
                placeholder="Daily notes / observations..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="erp-input hidden h-10 flex-1 md:block"
              />

              <div className="flex w-full items-center gap-2 md:w-auto">
                {editingId && canDelete && !isBatchClosed && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!profile) return;
                      const ok = await confirm({
                        title: 'Delete Daily Record',
                        message: 'Delete this daily production record permanently? Inventory and flock balance summaries will recalculate.',
                        confirmLabel: 'Delete Record',
                        tone: 'danger',
                      });
                      if (!ok) return;
                      await deleteDailyRecord(editingId, profile.email, profile.role);
                      resetForm();
                      await refreshSummariesAndRecent();
                    }}
                    className="erp-btn-danger h-9 shrink-0 px-3 md:h-auto"
                  >
                    <Trash2 className="h-3.5 w-3.5 md:hidden" />
                    <span className="hidden md:inline">Delete</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || isBatchClosed || dateSequenceError}
                  className="erp-btn-primary h-9 flex-1 px-4 text-xs shadow-sm md:h-auto md:flex-none md:px-5 md:py-2 md:text-sm"
                >
                  {saving ? 'Saving...' : editingId || existingForSelection ? 'Save Changes' : 'Save Daily Log'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
