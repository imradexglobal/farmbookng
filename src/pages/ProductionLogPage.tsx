import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Egg,
  Plus,
  RotateCcw,
  Scale,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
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

export function ProductionLogPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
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

  const draftKey = profile ? `farmbookng_prod_draft_${profile.uid}` : null;

  // Restore draft on mount (#13)
  useEffect(() => {
    if (!draftKey) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.batchId) setBatchId(d.batchId);
        if (d.recordDate) setRecordDate(d.recordDate);
        if (d.editingId !== undefined) setEditingId(d.editingId);
        if (d.actualFlockCount !== undefined && d.actualFlockCount !== null) setActualFlockCount(Math.max(0, Number(d.actualFlockCount) || 0));
        if (d.waterIntakeLiters !== undefined) setWaterIntakeLiters(d.waterIntakeLiters);
        if (d.temperatureC !== undefined) setTemperatureC(d.temperatureC);
        if (d.humidity !== undefined) setHumidity(d.humidity);
        if (d.dayLengthMin !== undefined) setDayLengthMin(d.dayLengthMin);
        if (d.notes !== undefined) setNotes(d.notes);
        if (Array.isArray(d.collections)) setCollections(d.collections);
        if (Array.isArray(d.mortalityLogs)) setMortalityLogs(d.mortalityLogs);
        if (d.weightUnit) setWeightUnit(d.weightUnit);
        if (Array.isArray(d.bodyWeightSamples)) setBodyWeightSamples(d.bodyWeightSamples);
        if (Array.isArray(d.feedUsage)) setFeedUsage(d.feedUsage);
        if (Array.isArray(d.medicationUsage)) setMedicationUsage(d.medicationUsage);
        setDraftRestored(true);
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

  // Load only the selected batch's history for the flock balance. Loading all
  // daily records plus every order and payment just to calculate one batch was
  // causing thousands of unrelated Firestore reads on page entry.
  useEffect(() => {
    if (!batchId || batchHistoryLoadedFor === batchId) return;
    let cancelled = false;
    getDailyRecordsByBatch(batchId).then((rows) => {
      if (!cancelled) {
        setBatchHistory(rows);
        setBatchHistoryLoadedFor(batchId);
      }
    }).catch((err) => {
      if (!cancelled) setError(userFriendlyError(err, 'load this batch history'));
    });
    return () => { cancelled = true; };
  }, [batchId, batchHistoryLoadedFor]);

  const flockHistory = useMemo(() => {
    if (batchHistoryLoadedFor !== batchId) return records;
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

  // Balance immediately before the selected day, plus the selected day's live entries.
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

  function addCollection() {
    const preset = shiftPresets[collections.length % shiftPresets.length];
    setCollections([
      ...collections,
      {
        collectionId: makeId(),
        label: collections.length < 3 ? preset.label : `Collection ${collections.length + 1}`,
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
    next[idx] = updated;
    setCollections(next);
  }

  function addMortalityEntry() {
    setMortalityLogs([
      ...mortalityLogs,
      {
        entryId: makeId(),
        eventType: 'mortality',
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

  // Selecting a batch/date loads its saved record automatically. A date with
  // no record starts a clean entry, while an in-progress form is left alone
  // until the selection itself changes.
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

    // Strict stock over-usage guard (accounting for any qty already saved in this record)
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
      if (changed && !window.confirm('Today’s feed type or total differs from the previous production date. Do you want to proceed with this feed entry?')) return;
    }

    setSaving(true);
    try {
      const nextDailyId = targetExisting
        ? targetExisting.dailyRecordId
        : Math.max(0, ...records.map((r) => r.dailyRecordId)) + 1;
      const docId = targetExisting ? targetExisting.id : String(nextDailyId);

      // Users without approve permission save as 'pending' (#3)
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Daily Production & Egg Collections</h1>
          <p className="text-sm text-slate-500">Choose a flock and date, enter the day’s production, then save. Drafts are saved on this device.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => navigate(`/production/history${batchId ? `?batchId=${encodeURIComponent(batchId)}` : ''}`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
          >
            History ({selectedBatchRecords.length})
          </button>
          {(draftRestored || editingId) && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
            >
              <RotateCcw className="w-4 h-4" /> {editingId ? 'New Entry' : 'Discard Draft'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium">
          {error}
        </div>
      )}

      {isBatchClosed && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-800 font-medium">
          Batch <strong>{batchId}</strong> is closed. Editing is locked — reopen it in Flocks & Batches to make changes.
        </div>
      )}

      {(canCreate || canEdit) && (
        <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="p-3 sm:p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-2 md:grid-cols-12 gap-2 sm:gap-4 items-end">
            <div className="min-w-0 md:col-span-4">
              <label className="block text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Active batch
              </label>
              <select
                required
                value={batchId}
                onChange={(e) => { setDraftRestored(false); setError(''); setBatchId(e.target.value); }}
                className="w-full min-w-0 truncate px-2 sm:px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-xs sm:text-sm font-medium focus:ring-2 focus:ring-emerald-600 outline-none"
              >
                {activeBatches.map((b) => (
                  <option key={b.batchId} value={b.batchId} title={b.batchId}>
                    {extractPenFromBatchId(b.batchId)}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0 md:col-span-3">
              <label className="block text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Production date
              </label>
              <div className="flex min-w-0 items-stretch gap-1">
                <button type="button" aria-label="Previous day" title="Previous day" onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, -1)); }} className="shrink-0 rounded-lg border border-slate-300 bg-white px-1.5 text-slate-600 hover:bg-emerald-50 hover:text-emerald-800 sm:px-2">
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
                    className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2.5 text-xs font-medium text-transparent caret-transparent outline-none focus:ring-2 focus:ring-emerald-600 sm:px-3 sm:text-sm"
                  />
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2 flex items-center pr-8 text-xs font-medium text-slate-900 sm:left-3 sm:text-sm">
                    {formatDisplayDate(recordDate, dateFormat)}
                  </span>
                </div>
                <button type="button" aria-label="Next day" title="Next day" onClick={() => { setDraftRestored(false); setError(''); setRecordDate((date) => shiftIsoDate(date, 1)); }} className="shrink-0 rounded-lg border border-slate-300 bg-white px-1.5 text-slate-600 hover:bg-emerald-50 hover:text-emerald-800 sm:px-2">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {dateSequenceError && <p role="alert" className="col-span-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 md:col-span-7">Next record date for this flock: <strong>{formatDisplayDate(expectedNextDate, dateFormat)}</strong></p>}

            <div className="col-span-2 grid grid-cols-[minmax(0,1fr)_minmax(8rem,0.8fr)] gap-2 md:col-span-5">
              <div className="flex min-h-[76px] flex-col justify-center gap-1 bg-white px-3 py-2 rounded-xl border border-slate-200">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Day Status:</span>
                  {selectionStatus === 'new' && (
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                      Not Yet Recorded
                    </span>
                  )}
                  {selectionStatus === 'pending' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                      <Clock className="w-3 h-3" /> Pending Approval
                    </span>
                  )}
                  {selectionStatus === 'approved' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                      <CheckCircle2 className="w-3 h-3" /> Approved
                    </span>
                  )}
                </div>
                {previewMetrics && (
                  <p className="text-xs text-slate-600">Flock age: <strong>{previewMetrics.age} weeks</strong></p>
                )}
              </div>
              <div className="flex min-h-[76px] flex-col justify-center rounded-xl bg-emerald-800 px-3 py-2 text-white">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-100">Actual flock</span>
                <span className="text-2xl font-bold leading-tight">{displayedActualFlock.toLocaleString()}</span>
                <span className="text-[10px] text-emerald-100">birds on selected date</span>
              </div>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-3 gap-2 border-b border-amber-100 bg-amber-50/50 px-3 py-3 text-center sm:grid-cols-4 sm:gap-3 sm:px-5 sm:py-3.5 lg:grid-cols-7">
            <div className="rounded-lg border border-amber-100 bg-white p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Collections</p>
              <p className="text-sm font-bold text-slate-900 sm:text-base">{collections.length}</p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Saleable eggs</p>
              <p className="text-xs font-bold text-emerald-800 sm:text-base">
                {formatCrates(consolidated.saleableEggs)} <span className="text-[9px] font-medium sm:text-xs">({consolidated.saleableEggs})</span>
              </p>
            </div>
            <div className="rounded-lg border border-amber-100 bg-white p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Cracked</p>
              <p className="text-sm font-bold text-amber-700 sm:text-base">{consolidated.crackedProduced}</p>
            </div>
            <div className="rounded-lg border border-amber-100 bg-white p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Damaged</p>
              <p className="text-sm font-bold text-red-600 sm:text-base">{consolidated.damagedProduced ?? 0}</p>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50 p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Total rejected</p>
              <p className="text-sm font-bold text-red-700 sm:text-base">{consolidated.rejectedEggs}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-1.5 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Gross collected</p>
              <p className="text-sm font-bold text-slate-900 sm:text-base">{consolidated.grossEggs.toLocaleString()}</p>
            </div>
            <div className="col-span-3 rounded-lg border border-emerald-200 bg-white p-1.5 sm:col-span-1 sm:p-2">
              <p className="text-[9px] leading-tight text-slate-500 sm:text-[11px]">Gross HDP %</p>
              <p className="text-sm font-bold text-emerald-800 sm:text-base">
                {previewMetrics ? `${(previewMetrics.actualHdp * 100).toFixed(1)}%` : '-'}
              </p>
            </div>
          </div>

          {/* Section Tabs */}
          <div role="tablist" aria-label="Production entry sections" className="sticky top-[3.25rem] z-20 flex gap-1 overflow-x-auto border-b border-slate-200 bg-white/95 px-3 shadow-sm backdrop-blur sm:px-5 md:top-0">
            {(
              [
                ['eggs', 'Egg Collections', collections.length],
                ['mortality', 'Flock Events', mortalityLogs.length],
                ['bodyweight', 'Body Weight', bodyWeightSamples.length],
                ['flock', 'Environment', null],
                ['inputs', 'Feed & Medication', feedUsage.length + medicationUsage.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                role="tab"
                aria-selected={activeTab === key}
                className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs sm:text-sm font-semibold transition ${
                  activeTab === key ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <span>{label}</span>
                {count !== null && <span className={`min-w-5 rounded-full px-1.5 py-0.5 text-[10px] leading-none ${activeTab === key ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>{count}</span>}
              </button>
            ))}
          </div>

          <div className="p-5 space-y-4">
            {/* TAB 1: EGG COLLECTIONS */}
            {activeTab === 'eggs' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    1 crate = 30 saleable eggs. Gross Collected = Saleable + Cracked + Damaged.
                  </p>
                  <button
                    type="button"
                    onClick={addCollection}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                  >
                    <Plus className="w-4 h-4" /> Add Egg Collection
                  </button>
                </div>

                {collections.length === 0 ? (
                  <div className="p-8 text-center border-2 border-dashed border-slate-200 rounded-xl text-slate-500 text-sm">
                    <Egg className="w-8 h-8 mx-auto mb-2 text-amber-400" />
                    No egg collections added yet. Click <strong>Add Egg Collection</strong>.
                  </div>
                ) : (
                  <>
                  <div className="space-y-3 md:hidden">
                    {collections.map((c, idx) => {
                      const rowGross = c.cratesProduced * 30 + c.piecesProduced + c.crackedProduced + c.damagedProduced;
                      const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100';
                      return (
                        <section key={c.collectionId} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <label className="min-w-0 flex-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Collection
                              <input type="text" required value={c.label} onChange={(e) => updateCollection(idx, { label: e.target.value })} className={inputClass} placeholder="e.g. Morning" />
                            </label>
                            <label className="w-32 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Time
                              <input type="time" value={c.collectionTime} onChange={(e) => updateCollection(idx, { collectionTime: e.target.value })} className={inputClass} />
                            </label>
                            <button type="button" aria-label={`Remove ${c.label || `collection ${idx + 1}`}`} onClick={() => setCollections(collections.filter((_, i) => i !== idx))} className="mt-4 rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {([
                              ['Crates', 'cratesProduced', c.cratesProduced, 0, undefined],
                              ['Pieces', 'piecesProduced', c.piecesProduced, 0, 29],
                              ['Cracked', 'crackedProduced', c.crackedProduced, 0, undefined],
                              ['Damaged', 'damagedProduced', c.damagedProduced, 0, undefined],
                              ['Weight (g)', 'eggWeight', c.eggWeight ?? '', 0, undefined],
                            ] as const).map(([label, field, value, min, max]) => (
                              <label key={field} className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}
                                <input type="number" min={min} max={max} step={field === 'eggWeight' ? 'any' : '1'} value={value} onChange={(e) => updateCollection(idx, { [field]: e.target.value === '' && field === 'eggWeight' ? null : Number(e.target.value) } as Partial<EggCollection>)} className={`${inputClass} px-1.5 text-center`} />
                              </label>
                            ))}
                            <div className="flex flex-col justify-center rounded-lg bg-emerald-50 px-2 py-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Gross eggs</span>
                              <strong className="text-lg text-emerald-900">{rowGross.toLocaleString()}</strong>
                            </div>
                          </div>
                        </section>
                      );
                    })}
                    <section className="grid grid-cols-2 gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <div className="col-span-2 flex items-baseline justify-between border-b border-emerald-200 pb-2">
                        <strong className="text-sm text-emerald-900">Consolidated total</strong>
                        <span className="text-xs text-emerald-700">{consolidated.cratesProduced} crates · {consolidated.piecesProduced} pieces</span>
                      </div>
                      <div className="rounded-lg bg-white/80 p-2"><span className="block text-[10px] text-slate-500">Saleable eggs</span><strong className="text-sm text-emerald-800">{formatCrates(consolidated.saleableEggs)} ({consolidated.saleableEggs})</strong></div>
                      <div className="rounded-lg bg-white/80 p-2"><span className="block text-[10px] text-slate-500">Gross collected</span><strong className="text-sm text-slate-900">{consolidated.grossEggs.toLocaleString()}</strong></div>
                      <div className="rounded-lg bg-white/80 p-2"><span className="block text-[10px] text-slate-500">Cracked / damaged</span><strong className="text-sm text-amber-800">{consolidated.crackedProduced} / {consolidated.damagedProduced ?? 0}</strong></div>
                      <div className="rounded-lg bg-white/80 p-2"><span className="block text-[10px] text-slate-500">Total rejected</span><strong className="text-sm text-red-700">{consolidated.rejectedEggs}</strong></div>
                      <div className="rounded-lg bg-white/80 p-2"><span className="block text-[10px] text-slate-500">Egg weight</span><strong className="text-sm text-slate-900">{consolidated.eggWeight ?? '—'} g</strong></div>
                    </section>
                  </div>
                  <div className="hidden overflow-x-auto border border-slate-200 rounded-xl md:block">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                        <tr>
                          <th className="px-3 py-2.5 text-left">Collection</th>
                          <th className="px-3 py-2.5 text-left">Time</th>
                          <th className="px-3 py-2.5 text-right">Crates</th>
                          <th className="px-3 py-2.5 text-right">Pieces (0-29)</th>
                          <th className="px-3 py-2.5 text-right">Cracked</th>
                          <th className="px-3 py-2.5 text-right">Damaged</th>
                          <th className="px-3 py-2.5 text-right">Egg Wt (g)</th>
                          <th className="px-3 py-2.5 text-right">Gross</th>
                          <th className="px-3 py-2.5"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {collections.map((c, idx) => {
                          const rowGross = c.cratesProduced * 30 + c.piecesProduced + c.crackedProduced + c.damagedProduced;
                          return (
                            <tr key={c.collectionId}>
                              <td className="px-3 py-2"><input type="text" required value={c.label} onChange={(e) => updateCollection(idx, { label: e.target.value })} className="w-28 px-2 py-1.5 border rounded-md text-sm" /></td>
                              <td className="px-3 py-2"><input type="time" value={c.collectionTime} onChange={(e) => updateCollection(idx, { collectionTime: e.target.value })} className="px-2 py-1.5 border rounded-md text-sm" /></td>
                              <td className="px-3 py-2 text-right"><input type="number" min={0} value={c.cratesProduced} onChange={(e) => updateCollection(idx, { cratesProduced: Number(e.target.value) })} className="w-20 px-2 py-1.5 border rounded-md text-right text-sm" /></td>
                              <td className="px-3 py-2 text-right"><input type="number" min={0} max={29} value={c.piecesProduced} onChange={(e) => updateCollection(idx, { piecesProduced: Number(e.target.value) })} className="w-20 px-2 py-1.5 border rounded-md text-right text-sm" /></td>
                              <td className="px-3 py-2 text-right"><input type="number" min={0} value={c.crackedProduced} onChange={(e) => updateCollection(idx, { crackedProduced: Number(e.target.value) })} className="w-20 px-2 py-1.5 border border-amber-300 bg-amber-50/30 rounded-md text-right text-sm" /></td>
                              <td className="px-3 py-2 text-right"><input type="number" min={0} value={c.damagedProduced} onChange={(e) => updateCollection(idx, { damagedProduced: Number(e.target.value) })} className="w-20 px-2 py-1.5 border border-red-300 bg-red-50/30 rounded-md text-right text-sm" /></td>
                              <td className="px-3 py-2 text-right"><input type="number" step="any" min={0} value={c.eggWeight ?? ''} onChange={(e) => updateCollection(idx, { eggWeight: e.target.value === '' ? null : Number(e.target.value) })} className="w-20 px-2 py-1.5 border rounded-md text-right text-sm" /></td>
                              <td className="px-3 py-2 text-right font-semibold">{rowGross}</td>
                              <td className="px-3 py-2 text-right">
                                <button type="button" onClick={() => setCollections(collections.filter((_, i) => i !== idx))} className="p-1 text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" /></button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-emerald-50/70 font-semibold border-t">
                        <tr>
                          <td colSpan={2} className="px-3 py-2.5">Consolidated Total</td>
                          <td className="px-3 py-2.5 text-right">{consolidated.cratesProduced}</td>
                          <td className="px-3 py-2.5 text-right">{consolidated.piecesProduced}</td>
                          <td className="px-3 py-2.5 text-right text-amber-700">{consolidated.crackedProduced}</td>
                          <td className="px-3 py-2.5 text-right text-red-700">{consolidated.damagedProduced ?? 0}</td>
                          <td className="px-3 py-2.5 text-right">{consolidated.eggWeight ?? '-'}</td>
                          <td className="px-3 py-2.5 text-right">{consolidated.grossEggs}</td>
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    All 4 event types (Mortality, Culled, Lab, Sold) deduct from flock balance with separate reasons and periods.
                  </p>
                  <button
                    type="button"
                    onClick={addMortalityEntry}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg"
                  >
                    <Plus className="w-4 h-4" /> Add Flock Loss / Sold
                  </button>
                </div>

                {mortalityLogs.length === 0 ? (
                  <div className="p-8 text-center border-2 border-dashed border-slate-200 rounded-xl text-slate-500 text-sm">
                    No mortality, culled, lab, or sold entries recorded.
                  </div>
                ) : (
                  <>
                  <div className="space-y-3 md:hidden">
                    {mortalityLogs.map((m, idx) => (
                      <section key={m.entryId} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-700">Flock event {idx + 1}</span>
                          <button type="button" aria-label="Remove flock event" onClick={() => setMortalityLogs(mortalityLogs.filter((_, i) => i !== idx))} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <label className="text-[10px] font-semibold text-slate-500">Type
                            <select value={m.eventType} onChange={(e) => updateMortalityEntry(idx, { eventType: e.target.value as MortalityLogEntry['eventType'] })} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs">
                              <option value="mortality">Mortality</option><option value="culled">Culled</option><option value="lab">Lab</option><option value="sold">Sold</option>
                            </select>
                          </label>
                          <label className="text-[10px] font-semibold text-slate-500">Count
                            <input type="number" min={0} value={m.count} onChange={(e) => updateMortalityEntry(idx, { count: Number(e.target.value) })} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 px-1.5 py-2 text-center text-sm" />
                          </label>
                          <label className="text-[10px] font-semibold text-slate-500">Period
                            <select value={m.period} onChange={(e) => updateMortalityEntry(idx, { period: e.target.value })} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs">
                              {periodOptions.map((p) => (<option key={p} value={p}>{p}</option>))}
                            </select>
                          </label>
                          <label className="col-span-2 text-[10px] font-semibold text-slate-500">Reason
                            <select value={m.reason} onChange={(e) => updateMortalityEntry(idx, { reason: e.target.value })} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs">
                              {reasonOptions.map((r) => (<option key={r} value={r}>{r}</option>))}
                            </select>
                          </label>
                          <label className="col-span-3 text-[10px] font-semibold text-slate-500">Comment / note
                            <input type="text" placeholder="Optional note" value={m.note} onChange={(e) => updateMortalityEntry(idx, { note: e.target.value })} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                          </label>
                        </div>
                      </section>
                    ))}
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-red-50 p-3 text-center text-xs">
                      <div>Mortality <strong className="block text-red-700">{mortalitySummary.totalMortality}</strong></div>
                      <div>Culled <strong className="block text-amber-700">{mortalitySummary.totalCulled}</strong></div>
                      <div>Lab <strong className="block text-purple-700">{mortalitySummary.totalLab}</strong></div>
                      <div>Sold <strong className="block text-blue-700">{mortalitySummary.totalSold}</strong></div>
                      <div className="col-span-2">Total deducted <strong className="block text-slate-900">{mortalitySummary.totalLosses}</strong></div>
                    </div>
                  </div>
                  <div className="hidden overflow-x-auto border border-slate-200 rounded-xl md:block">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                        <tr>
                          <th className="px-3 py-2.5 text-left">Type</th>
                          <th className="px-3 py-2.5 text-right">Count</th>
                          <th className="px-3 py-2.5 text-left">Period</th>
                          <th className="px-3 py-2.5 text-left">Reason</th>
                          <th className="px-3 py-2.5 text-left">Comment / Note</th>
                          <th className="px-3 py-2.5"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {mortalityLogs.map((m, idx) => (
                          <tr key={m.entryId}>
                            <td className="px-3 py-2">
                              <select value={m.eventType} onChange={(e) => updateMortalityEntry(idx, { eventType: e.target.value as MortalityLogEntry['eventType'] })} className="px-2.5 py-1.5 border rounded-md text-sm bg-white">
                                <option value="mortality">Mortality</option>
                                <option value="culled">Culled</option>
                                <option value="lab">Lab</option>
                                <option value="sold">Sold</option>
                              </select>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input type="number" min={0} value={m.count} onChange={(e) => updateMortalityEntry(idx, { count: Number(e.target.value) })} className="w-20 px-2 py-1.5 border rounded-md text-right text-sm" />
                            </td>
                            <td className="px-3 py-2">
                              <select value={m.period} onChange={(e) => updateMortalityEntry(idx, { period: e.target.value })} className="px-2.5 py-1.5 border rounded-md text-sm bg-white">
                                {periodOptions.map((p) => (<option key={p} value={p}>{p}</option>))}
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <select value={m.reason} onChange={(e) => updateMortalityEntry(idx, { reason: e.target.value })} className="px-2.5 py-1.5 border rounded-md text-sm bg-white">
                                {reasonOptions.map((r) => (<option key={r} value={r}>{r}</option>))}
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <input type="text" placeholder="Note..." value={m.note} onChange={(e) => updateMortalityEntry(idx, { note: e.target.value })} className="w-full min-w-[160px] px-2.5 py-1.5 border rounded-md text-sm" />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button type="button" onClick={() => setMortalityLogs(mortalityLogs.filter((_, i) => i !== idx))} className="p-1 text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-red-50/70 font-semibold border-t">
                        <tr>
                          <td colSpan={6} className="px-3 py-2.5 text-xs">
                            Mortality: <strong className="text-red-700">{mortalitySummary.totalMortality}</strong>
                            <span className="mx-2 text-slate-300">|</span>
                            Culled: <strong className="text-amber-700">{mortalitySummary.totalCulled}</strong>
                            <span className="mx-2 text-slate-300">|</span>
                            Lab: <strong className="text-purple-700">{mortalitySummary.totalLab}</strong>
                            <span className="mx-2 text-slate-300">|</span>
                            Sold: <strong className="text-blue-700">{mortalitySummary.totalSold}</strong>
                            <span className="mx-2 text-slate-300">|</span>
                            Total Deducted: <strong>{mortalitySummary.totalLosses}</strong>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 3: BODY WEIGHT (#12) */}
            {activeTab === 'bodyweight' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs font-semibold text-slate-600">Input Unit:</span>
                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setWeightUnit('kg')}
                        className={`px-3 py-1.5 ${weightUnit === 'kg' ? 'bg-emerald-700 text-white' : 'bg-white text-slate-600'}`}
                      >
                        Kilograms (kg)
                      </button>
                      <button
                        type="button"
                        onClick={() => setWeightUnit('g')}
                        className={`px-3 py-1.5 ${weightUnit === 'g' ? 'bg-emerald-700 text-white' : 'bg-white text-slate-600'}`}
                      >
                        Grams (g)
                      </button>
                    </div>
                    <span className="text-xs text-slate-500">
                      Stored in <strong>grams (g)</strong>. Min sample required: <strong>{minSampleRequired} birds</strong> (10% up to 100).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={addBodyWeightRow}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                  >
                    <Plus className="w-4 h-4" /> Add Weighing Row
                  </button>
                </div>

                {bodyWeightSamples.length === 0 ? (
                  <div className="p-8 text-center border-2 border-dashed border-slate-200 rounded-xl text-slate-500 text-sm">
                    <Scale className="w-8 h-8 mx-auto mb-2 text-slate-400" />
                    No body weight samples added for today. Click <strong>Add Weighing Row</strong> if weighing birds.
                  </div>
                ) : (
                  <>
                  <div className="space-y-3 md:hidden">
                    {bodyWeightSamples.map((sample, idx) => {
                      const divisor = weightUnit === 'kg' ? 1000 : 1;
                      const inputClass = 'mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-center text-sm';
                      return (
                        <section key={sample.sampleId} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-700">Sample {idx + 1}</span>
                            <button type="button" aria-label="Remove weighing sample" onClick={() => setBodyWeightSamples(bodyWeightSamples.filter((_, i) => i !== idx))} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <label className="text-[10px] font-semibold text-slate-500">Birds
                              <input type="number" min={0} value={sample.birdsWeighed} onChange={(e) => updateBodyWeightRow(idx, 'birdsWeighed', Number(e.target.value))} className={inputClass} />
                            </label>
                            <label className="text-[10px] font-semibold text-slate-500">Basket ({weightUnit})
                              <input type="number" step="any" min={0} value={sample.basketWeightG / divisor} onChange={(e) => updateBodyWeightRow(idx, 'basket', Number(e.target.value))} className={inputClass} />
                            </label>
                            <label className="text-[10px] font-semibold text-slate-500">Total ({weightUnit})
                              <input type="number" step="any" min={0} value={sample.totalWeightG / divisor} onChange={(e) => updateBodyWeightRow(idx, 'total', Number(e.target.value))} className={inputClass} />
                            </label>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-2 text-center text-[10px]">
                            <div className="rounded-lg bg-slate-50 p-2 text-slate-500">Net bird weight<strong className="block text-xs text-slate-800">{sample.netWeightG.toLocaleString()} g</strong></div>
                            <div className="rounded-lg bg-emerald-50 p-2 text-slate-500">Average / bird<strong className="block text-xs text-emerald-800">{sample.avgWeightG.toLocaleString()} g</strong></div>
                          </div>
                        </section>
                      );
                    })}
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-emerald-50 p-3 text-center text-[10px]">
                      <div>Birds / minimum<strong className={`block text-sm ${bwSummary.totalBirdsWeighed >= minSampleRequired ? 'text-emerald-800' : 'text-amber-700'}`}>{bwSummary.totalBirdsWeighed} / {minSampleRequired}</strong></div>
                      <div>Net weight<strong className="block text-sm text-slate-900">{bwSummary.totalNetWeightG.toLocaleString()} g</strong></div>
                      <div>Average<strong className="block text-sm text-emerald-800">{bwSummary.avgWeightG ?? 0} g</strong></div>
                    </div>
                  </div>
                  <div className="hidden overflow-x-auto border border-slate-200 rounded-xl md:block">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                        <tr>
                          <th className="px-3 py-2.5 text-right">Birds Weighed</th>
                          <th className="px-3 py-2.5 text-right">Basket Wt ({weightUnit})</th>
                          <th className="px-3 py-2.5 text-right">Total Wt ({weightUnit})</th>
                          <th className="px-3 py-2.5 text-right">Net Bird Wt (g)</th>
                          <th className="px-3 py-2.5 text-right">Avg / Bird (g)</th>
                          <th className="px-3 py-2.5"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bodyWeightSamples.map((s, idx) => {
                          const div = weightUnit === 'kg' ? 1000 : 1;
                          return (
                            <tr key={s.sampleId}>
                              <td className="px-3 py-2 text-right">
                                <input type="number" min={0} value={s.birdsWeighed} onChange={(e) => updateBodyWeightRow(idx, 'birdsWeighed', Number(e.target.value))} className="w-24 px-2 py-1.5 border rounded-md text-right text-sm" />
                              </td>
                              <td className="px-3 py-2 text-right">
                                <input type="number" step="any" min={0} value={s.basketWeightG / div} onChange={(e) => updateBodyWeightRow(idx, 'basket', Number(e.target.value))} className="w-28 px-2 py-1.5 border rounded-md text-right text-sm" />
                              </td>
                              <td className="px-3 py-2 text-right">
                                <input type="number" step="any" min={0} value={s.totalWeightG / div} onChange={(e) => updateBodyWeightRow(idx, 'total', Number(e.target.value))} className="w-28 px-2 py-1.5 border rounded-md text-right text-sm" />
                              </td>
                              <td className="px-3 py-2 text-right text-slate-600">{s.netWeightG.toLocaleString()} g</td>
                              <td className="px-3 py-2 text-right font-semibold text-emerald-700">{s.avgWeightG.toLocaleString()} g</td>
                              <td className="px-3 py-2 text-right">
                                <button type="button" onClick={() => setBodyWeightSamples(bodyWeightSamples.filter((_, i) => i !== idx))} className="p-1 text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" /></button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-emerald-50/70 font-semibold border-t">
                        <tr>
                          <td className="px-3 py-2.5 text-right">
                            <span className={bwSummary.totalBirdsWeighed >= minSampleRequired ? 'text-emerald-700' : 'text-red-600'}>
                              {bwSummary.totalBirdsWeighed} / {minSampleRequired} min
                            </span>
                          </td>
                          <td colSpan={2} className="px-3 py-2.5 text-right text-xs text-slate-500">Overall Average:</td>
                          <td className="px-3 py-2.5 text-right">{bwSummary.totalNetWeightG.toLocaleString()} g</td>
                          <td className="px-3 py-2.5 text-right text-emerald-800">{bwSummary.avgWeightG ?? 0} g</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 4: ENVIRONMENT & LIVE RECONCILIATION (#11) */}
            {activeTab === 'flock' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex-1 max-w-xs">
                      <label className="block text-xs font-semibold text-emerald-900 mb-1">Actual flock count</label>
                    <input
                      type="number"
                      step="1"
                        min={0}
                        value={actualFlockCount}
                        onChange={(e) => setActualFlockCount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-lg text-sm font-semibold"
                    />
                      <p className="mt-1 text-[10px] text-emerald-800">Leave at 0 until a head count is done. An entered count is compared with the expected flock after today’s losses and sales.</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-emerald-700">Book after today’s losses/sales: {bookBalanceAfterDailyEvents.toLocaleString()} · Adjustment: {reconciliationDelta > 0 ? '+' : ''}{reconciliationDelta.toLocaleString()}</p>
                    <p className="text-xs text-emerald-700 font-medium">Current Actual Flock Total (Live)</p>
                    <p className="text-2xl font-bold text-emerald-900">{liveActualTotal.toLocaleString()} birds</p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-4">
                  {[
                    ['Water Intake (L)', waterIntakeLiters, setWaterIntakeLiters],
                    ['Temperature (°C)', temperatureC, setTemperatureC],
                    ['Humidity (%)', humidity, setHumidity],
                    ['Day Length (min)', dayLengthMin, setDayLengthMin],
                  ].map(([label, val, setter]) => (
                    <div key={String(label)}>
                      <label className="block text-xs font-medium text-slate-600 mb-1">{String(label)}</label>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        value={Number(val)}
                        onChange={(e) => (setter as (n: number) => void)(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 5: FEED & MEDICATION */}
            {activeTab === 'inputs' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-800">Feed Usage (1 bag = 25 kg)</h3>
                    <button type="button" onClick={addFeedUsage} className="inline-flex items-center gap-1 text-xs text-emerald-700 font-semibold hover:underline"><Plus className="w-3.5 h-3.5" /> {feedUsage.length === 0 && previousBatchRecord?.feedUsage?.length ? 'Prefill Feed' : 'Add Feed'}</button>
                  </div>
                  {feedUsage.map((f, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2">
                      <div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Feed entry {idx + 1}</span><button type="button" aria-label="Remove feed entry" onClick={() => setFeedUsage(feedUsage.filter((_, i) => i !== idx))} className="rounded p-1 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></div>
                      <div className="grid grid-cols-3 items-end gap-2">
                        <label className="min-w-0 text-[10px] font-semibold text-slate-500">Feed lot
                          <select value={f.productUniqueId} onChange={(e) => { const next = [...feedUsage]; next[idx] = { ...f, productUniqueId: e.target.value }; setFeedUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border bg-white px-1 py-2 text-[10px]">
                            {!feedLots.some((lot) => lot.id === f.productUniqueId) && <option value={f.productUniqueId}>{f.productUniqueId || 'Select lot'}</option>}
                            {feedLots.map((lot) => (<option key={lot.id} value={lot.id}>{lot.id} ({lot.bal.toFixed(1)} bags)</option>))}
                          </select>
                        </label>
                        <label className="text-[10px] font-semibold text-slate-500">Bags
                          <input type="number" step="0.01" min={0} max={availableFeedForEntry(idx, f.productUniqueId)} value={f.bagUsed} onChange={(e) => { const max = availableFeedForEntry(idx, f.productUniqueId); const bags = Math.min(max, Math.max(0, Number(e.target.value))); const next = [...feedUsage]; next[idx] = { ...f, bagUsed: bags, kilogramsUsed: bagsToKg(bags) }; setFeedUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border px-1 py-2 text-center text-xs" />
                        </label>
                        <label className="text-[10px] font-semibold text-slate-500">Kg
                          <input type="number" step="0.01" min={0} max={bagsToKg(availableFeedForEntry(idx, f.productUniqueId))} value={f.kilogramsUsed} onChange={(e) => { const maxKg = bagsToKg(availableFeedForEntry(idx, f.productUniqueId)); const kg = Math.min(maxKg, Math.max(0, Number(e.target.value))); const next = [...feedUsage]; next[idx] = { ...f, kilogramsUsed: kg, bagUsed: kgToBags(kg) }; setFeedUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border px-1 py-2 text-center text-xs" />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-800">Medication & Vaccines</h3>
                    <button type="button" onClick={() => setMedicationUsage([...medicationUsage, { productUniqueId: medLots[0]?.id || '', category: medLots[0]?.category || 'Medication', qtyUsed: 0, unit: 'ml' }])} className="inline-flex items-center gap-1 text-xs text-emerald-700 font-semibold hover:underline">
                      <Plus className="w-3.5 h-3.5" /> Add Medication
                    </button>
                  </div>
                  {medicationUsage.map((m, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2">
                      <div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Medication {idx + 1}</span><button type="button" aria-label="Remove medication" onClick={() => setMedicationUsage(medicationUsage.filter((_, i) => i !== idx))} className="rounded p-1 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></div>
                      <div className="grid grid-cols-3 items-end gap-2">
                        <label className="min-w-0 text-[10px] font-semibold text-slate-500">Product lot
                          <select value={m.productUniqueId} onChange={(e) => { const lot = medLots.find((x) => x.id === e.target.value); const next = [...medicationUsage]; next[idx] = { ...m, productUniqueId: e.target.value, category: lot?.category || m.category }; setMedicationUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border bg-white px-1 py-2 text-[10px]">
                            <option value={m.productUniqueId}>{m.productUniqueId || 'Select lot'}</option>
                            {medLots.map((lot) => (<option key={lot.id} value={lot.id}>{lot.id} ({lot.bal.toFixed(1)})</option>))}
                          </select>
                        </label>
                        <label className="text-[10px] font-semibold text-slate-500">Quantity
                          <input type="number" step="0.01" min={0} value={m.qtyUsed} onChange={(e) => { const next = [...medicationUsage]; next[idx] = { ...m, qtyUsed: Math.max(0, Number(e.target.value)) }; setMedicationUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border px-1 py-2 text-center text-xs" />
                        </label>
                        <label className="text-[10px] font-semibold text-slate-500">Unit
                          <input type="text" value={m.unit} onChange={(e) => { const next = [...medicationUsage]; next[idx] = { ...m, unit: e.target.value }; setMedicationUsage(next); }} className="mt-1 w-full min-w-0 rounded-md border px-1 py-2 text-center text-xs" />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="sticky bottom-16 z-20 -mx-5 flex flex-col items-stretch justify-between gap-3 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur sm:-mx-6 sm:flex-row sm:items-center sm:px-6 md:bottom-0">
              <input
                type="text"
                placeholder="Daily notes / observations..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
              <div className="flex gap-2">
                {editingId && canDelete && !isBatchClosed && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (profile && confirm('Delete this daily record?')) {
                        await deleteDailyRecord(editingId, profile.email, profile.role);
                        resetForm();
                        await refreshSummariesAndRecent();
                      }
                    }}
                    className="px-4 py-2.5 bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 font-semibold rounded-lg text-sm"
                  >
                    Delete
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || isBatchClosed || dateSequenceError}
                  className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold rounded-lg text-sm shadow-sm"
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
