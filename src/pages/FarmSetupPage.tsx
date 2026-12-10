import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  DollarSign,
  Egg,
  HeartPulse,
  Layers,
  Package,
  Plus,
  Search,
  Settings,
  Sliders,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import {
  DEFAULT_FARM_INFO,
  DEFAULT_GENERAL_SETTINGS,
  saveConfigSection,
  saveFarmInfo,
  saveFarmStructure,
  saveGeneralSettings,
} from '../services/farmConfigService';
import { deleteTargetProduction, saveCustomPositions, saveTargetProduction } from '../services/firestoreService';
import type {
  ConfigItem,
  ConfigSectionKey,
  FarmInfo,
  FarmUnit,
  FarmUnitType,
  GeneralSettings,
} from '../types/farmConfig';
import type { TargetProduction } from '../types/farm';
import { DEFAULT_POSITIONS } from '../types/permissions';
import { compressPassportPhoto } from '../utils/imageCompress';
import { calculateAgeWeeks } from '../utils/farmCalculations';

type SetupSectionId =
  | 'info'
  | 'structure'
  | 'hr'
  | 'livestock'
  | 'production'
  | 'feed'
  | 'health'
  | 'finance'
  | 'targets'
  | 'general';

const SIDEBAR_SECTIONS: Array<{
  id: SetupSectionId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'info', label: 'A. Farm Information', desc: 'Identity, logo & status', icon: Building2 },
  { id: 'structure', label: 'B. Farm Structure', desc: 'Farms, depts, sections & pens', icon: Layers },
  { id: 'hr', label: 'C. Staff & HR Setup', desc: 'Positions, depts & statuses', icon: Users },
  { id: 'livestock', label: 'D. Livestock Setup', desc: 'Animal types & batch categories', icon: Sliders },
  { id: 'production', label: 'E. Production Setup', desc: 'Egg classes & collection shifts', icon: Egg },
  { id: 'feed', label: 'F. Feed & Inventory', desc: 'Feed types & measurement units', icon: Package },
  { id: 'health', label: 'G. Health & Veterinary', desc: 'Med categories & treatments', icon: HeartPulse },
  { id: 'finance', label: 'H. Financial Setup', desc: 'Payment methods & categories', icon: DollarSign },
  { id: 'targets', label: 'I. Production Targets', desc: 'Age-based flock targets', icon: Egg },
  { id: 'general', label: 'J. General Settings', desc: 'Thresholds & preferences', icon: Settings },
];

export function FarmSetupPage() {
  const { profile, hasPerm } = useAuth();
  const { farmConfig, batches, lookups, targets, recentRecords, refreshSummariesAndRecent } = useFarmData();

  const canCreateSetup = hasPerm('can_create_farm_setup');
  const canEditSetup = hasPerm('can_edit_farm_setup');
  const canManageStructure = hasPerm('can_manage_farm_structure');
  const canManageDesignations = hasPerm('can_manage_staff_designations');
  const canManageCategories = hasPerm('can_manage_operational_categories');
  const canManageSettings = hasPerm('can_manage_business_settings') && canEditSetup;
  const canDeleteSetup = hasPerm('can_delete_farm_setup');
  const canCreateTargets = canCreateSetup;
  const canEditTargets = hasPerm('can_edit_farm_setup');

  const [activeSection, setActiveSection] = useState<SetupSectionId>('structure');
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Local editable state
  const [info, setInfo] = useState<FarmInfo>(DEFAULT_FARM_INFO);
  const [settings, setSettings] = useState<GeneralSettings>(DEFAULT_GENERAL_SETTINGS);
  const [units, setUnits] = useState<FarmUnit[]>([]);
  const [activeCatKey, setActiveCatKey] = useState<ConfigSectionKey>('departments');

  // New/Edit Unit Modal state
  const [unitForm, setUnitForm] = useState<FarmUnit | null>(null);
  // New/Edit Category Item state
  const [catItemForm, setCatItemForm] = useState<ConfigItem | null>(null);
  const [targetForm, setTargetForm] = useState<TargetProduction | null>(null);
  // Positions
  const [newPosition, setNewPosition] = useState('');

  useEffect(() => {
    if (farmConfig) {
      setInfo({
        ...DEFAULT_FARM_INFO,
        ...farmConfig.info,
        headquartersAddress: farmConfig.info.headquartersAddress || farmConfig.info.address || '',
        mobile: farmConfig.info.mobile || farmConfig.info.phone || '',
      });
      setSettings(farmConfig.settings);
      setUnits(farmConfig.structure);
    }
  }, [farmConfig]);

  useEffect(() => {
    if (activeSection === 'hr') setActiveCatKey('departments');
    else if (activeSection === 'livestock') setActiveCatKey('animalTypes');
    else if (activeSection === 'production') setActiveCatKey('collectionShifts');
    else if (activeSection === 'feed') setActiveCatKey('feedCategories');
    else if (activeSection === 'health') setActiveCatKey('healthCategories');
    else if (activeSection === 'finance') setActiveCatKey('paymentMethods');
    setCatItemForm(null);
    setUnitForm(null);
    setSearch('');
  }, [activeSection]);

  const positionsList = useMemo(() => {
    const custom = (lookups.customPositions as unknown as string[] | undefined) ?? [];
    const fromLookup = (lookups.positions ?? []).map((p) => p.name);
    return Array.from(new Set([...DEFAULT_POSITIONS, ...fromLookup, ...custom])).sort();
  }, [lookups]);

  const currentSectionItems = useMemo(() => {
    const list = farmConfig?.sections[activeCatKey] ?? [];
    return [...list]
      .filter((it) => it.name.toLowerCase().includes(search.toLowerCase()) || it.code.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [farmConfig, activeCatKey, search]);

  const filteredUnits = useMemo(() => {
    return [...units]
      .filter((u) => u.name.toLowerCase().includes(search.toLowerCase()) || u.code.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [units, search]);

  function unitUsageCount(unit: FarmUnit): number {
    return batches.filter(
      (b) => b.unitId === unit.id || b.buildingName === unit.name || (unit.legacyNames || []).includes(b.buildingName)
    ).length;
  }

  async function handleSaveUnit(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !unitForm) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const now = new Date().toISOString();
      const exists = units.find((u) => u.id === unitForm.id);
      if (!canManageStructure || (exists ? !canEditSetup : !canCreateSetup)) {
        setErr('You do not have permission to update this farm structure.');
        setBusy(false);
        return;
      }
      let updatedUnit = { ...unitForm, updatedAt: now };
      if (exists && exists.name !== unitForm.name) {
        const legacy = new Set([...(exists.legacyNames || []), exists.name]);
        updatedUnit.legacyNames = Array.from(legacy);
      }
      const next = exists
        ? units.map((u) => (u.id === updatedUnit.id ? updatedUnit : u))
        : [...units, { ...updatedUnit, createdAt: now }];

      await saveFarmStructure(
        next,
        profile.email,
        profile.role,
        `${exists ? 'Updated' : 'Created'} unit "${updatedUnit.name}" (${updatedUnit.unitType})`
      );
      setUnitForm(null);
      setMsg(`Saved operational unit "${updatedUnit.name}".`);
      await refreshSummariesAndRecent();
    } catch (error) {
      setErr(userFriendlyError(error, 'save unit'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleUnitActive(unit: FarmUnit) {
    if (!profile || !canManageStructure || !canEditSetup) return;
    const next = units.map((u) =>
      u.id === unit.id ? { ...u, active: !u.active, updatedAt: new Date().toISOString() } : u
    );
    await saveFarmStructure(
      next,
      profile.email,
      profile.role,
      `${unit.active ? 'Deactivated' : 'Activated'} unit "${unit.name}"`
    );
    setMsg(`${unit.name} is now ${unit.active ? 'Inactive' : 'Active'}.`);
    await refreshSummariesAndRecent();
  }

  async function handleSaveCatItem(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !catItemForm || !farmConfig) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const list = farmConfig.sections[activeCatKey] ?? [];
      const exists = list.some((i) => i.id === catItemForm.id);
      if (!canManageCategories || (exists ? !canEditSetup : !canCreateSetup)) { setErr('You do not have permission to update this operational category.'); setBusy(false); return; }
      const now = new Date().toISOString();
      const item = { ...catItemForm, updatedAt: now, createdAt: catItemForm.createdAt || now };
      const next = exists ? list.map((i) => (i.id === item.id ? item : i)) : [...list, item];
      await saveConfigSection(activeCatKey, next, profile.email, profile.role);
      setCatItemForm(null);
      setMsg(`Saved "${item.name}" in ${activeCatKey}.`);
      await refreshSummariesAndRecent();
    } catch (error) {
      setErr(userFriendlyError(error, 'save item'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleCatItemActive(item: ConfigItem) {
    if (!profile || !farmConfig) return;
    if (!canManageCategories || !canEditSetup) return;
    const list = farmConfig.sections[activeCatKey] ?? [];
    const next = list.map((i) => (i.id === item.id ? { ...i, active: !i.active, updatedAt: new Date().toISOString() } : i));
    await saveConfigSection(activeCatKey, next, profile.email, profile.role);
    await refreshSummariesAndRecent();
  }

  function openNewTarget() {
    const nextId = Math.max(0, ...targets.map((target) => Number(target.id) || 0)) + 1;
    const nextWeek = Math.max(0, ...targets.map((target) => target.week)) + 1;
    setTargetForm({ id: String(nextId), week: nextWeek, hdp: 0, cdp: 0, feedIntakeMin: 0, feedIntakeMax: 0, bodyWeightMin: 0, bodyWeightMax: 0, eggWeight: 0, fccrEgg: 0, fcrWeight: 0, mortalityTarget: 0 });
  }

  async function handleSaveTarget(event: React.FormEvent) {
    event.preventDefault();
    if (!profile || !targetForm) return;
    const isNewTarget = !targets.some((target) => target.id === targetForm.id);
    if (isNewTarget ? !canCreateTargets : !canEditTargets) return setErr('You do not have permission to save this production target.');
    if (targets.some((target) => target.week === targetForm.week && target.id !== targetForm.id)) {
      setErr(`A production target already exists for week ${targetForm.week}.`);
      return;
    }
    if (!Number.isInteger(targetForm.week) || targetForm.week < 1) return setErr('Target week must be a positive whole number.');
    const values = [targetForm.hdp, targetForm.cdp, targetForm.feedIntakeMin, targetForm.feedIntakeMax, targetForm.bodyWeightMin, targetForm.bodyWeightMax, targetForm.eggWeight, targetForm.fccrEgg, targetForm.fcrWeight, targetForm.mortalityTarget];
    if (values.some((value) => !Number.isFinite(value) || value < 0)) return setErr('Target values must be zero or greater.');
    if (targetForm.feedIntakeMax < targetForm.feedIntakeMin || targetForm.bodyWeightMax < targetForm.bodyWeightMin) return setErr('Maximum targets cannot be lower than minimum targets.');
    setBusy(true);
    setErr('');
    try {
      await saveTargetProduction(targetForm, profile.email, profile.role, isNewTarget);
      setTargetForm(null);
      setMsg(`Saved production targets for week ${targetForm.week}.`);
      await refreshSummariesAndRecent();
    } catch (error) {
      setErr(userFriendlyError(error, 'save production targets'));
    } finally {
      setBusy(false);
    }
  }

  function targetWeekInUse(target: TargetProduction) {
    return recentRecords.some((record) => {
      const batch = batches.find((item) => item.batchId === record.batchId);
      return batch && calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, record.recordDate) === target.week;
    });
  }

  async function handleDeleteTarget(target: TargetProduction) {
    if (!profile || !canDeleteSetup) return;
    if (targetWeekInUse(target)) {
      setErr(`Week ${target.week} is used by existing production records. Edit the target instead of deleting it.`);
      return;
    }
    if (!window.confirm(`Delete the unused target for week ${target.week}?`)) return;
    setBusy(true);
    setErr('');
    try {
      await deleteTargetProduction(target, profile.email, profile.role);
      setMsg(`Deleted production target for week ${target.week}.`);
      await refreshSummariesAndRecent();
    } catch (error) {
      setErr(userFriendlyError(error, 'delete production target'));
    } finally {
      setBusy(false);
    }
  }

  const subTabsBySection: Partial<Record<SetupSectionId, Array<{ key: ConfigSectionKey; label: string }>>> = {
    hr: [
      { key: 'departments', label: 'Departments' },
      { key: 'employmentTypes', label: 'Employment Types' },
      { key: 'employmentStatuses', label: 'Employment Statuses' },
    ],
    livestock: [
      { key: 'animalTypes', label: 'Animal Types' },
      { key: 'batchCategories', label: 'Batch Categories' },
    ],
    production: [
      { key: 'collectionShifts', label: 'Collection Shifts' },
      { key: 'eggClassifications', label: 'Egg Classifications' },
    ],
    feed: [
      { key: 'feedCategories', label: 'Feed Categories' },
      { key: 'measurementUnits', label: 'Measurement Units' },
    ],
    health: [
      { key: 'healthCategories', label: 'Medication & Vaccine Categories' },
      { key: 'treatmentTypes', label: 'Treatment Types' },
      { key: 'mortalityReasons', label: 'Mortality & Cull Reasons' },
      { key: 'mortalityPeriods', label: 'Mortality Periods' },
    ],
    finance: [
      { key: 'paymentMethods', label: 'Payment Methods' },
      { key: 'expenseCategories', label: 'Expense Categories' },
      { key: 'incomeCategories', label: 'Income Categories' },
    ],
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Farm Setup & Configuration</h1>
        <p className="text-sm text-slate-500">
          Centralized configuration for operational units, dropdowns, categories, and business settings
        </p>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {msg}
        </div>
      )}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{err}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Navigation */}
        <div className="lg:col-span-3 bg-white rounded-2xl border border-slate-200 shadow-sm p-2 space-y-1 h-fit">
          {SIDEBAR_SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = activeSection === s.id;
            return (
              <button
                key={s.id}
                onClick={() => setActiveSection(s.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-2.5 transition ${
                  active ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-emerald-700' : 'text-slate-400'}`} />
                <div>
                  <p className="text-sm font-semibold leading-tight">{s.label}</p>
                  <p className="text-[11px] text-slate-500">{s.desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Content */}
        <div className="lg:col-span-9 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          {/* A. FARM INFORMATION */}
          {activeSection === 'info' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!profile || !canManageSettings) return;
                setBusy(true);
                try {
                  await saveFarmInfo(info, profile.email, profile.role);
                  await refreshSummariesAndRecent();
                  setMsg('Farm Information saved.');
                } finally {
                  setBusy(false);
                }
              }}
              className="space-y-4"
            >
              <h2 className="text-lg font-bold text-slate-900">Farm Information</h2>
              <div className="flex items-center gap-4">
                <div className="w-20 h-20 rounded-xl bg-slate-100 border flex items-center justify-center overflow-hidden">
                  {info.logoBase64 ? (
                    <img src={info.logoBase64} alt="Farm logo preview" className="w-full h-full object-contain p-1" />
                  ) : (
                    <Camera className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                {canManageSettings && <div className="flex flex-wrap gap-2"> <label className="cursor-pointer px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-semibold">
                    Upload Logo (&lt;200 KB)
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const b64 = await compressPassportPhoto(f);
                        setInfo({ ...info, logoBase64: b64 });
                      }}
                    />
                  </label>{info.logoBase64 && <button type="button" onClick={() => setInfo({ ...info, logoBase64: '' })} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">Remove logo</button>}</div>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Farm Name</label>
                  <input value={info.farmName} onChange={(e) => setInfo({ ...info, farmName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Farm Code / ID</label>
                  <input value={info.farmCode} onChange={(e) => setInfo({ ...info, farmCode: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Mobile</label>
                  <input type="tel" value={info.mobile || ''} onChange={(e) => setInfo({ ...info, mobile: e.target.value, phone: e.target.value })} placeholder="+234…" className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
                  <input type="email" value={info.email} onChange={(e) => setInfo({ ...info, email: e.target.value })} placeholder="accounts@example.com" className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Headquarters Address</label>
                  <textarea rows={2} value={info.headquartersAddress || ''} onChange={(e) => setInfo({ ...info, headquartersAddress: e.target.value, address: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Sub-address / Branch Address</label>
                  <textarea rows={2} value={info.subAddress || ''} onChange={(e) => setInfo({ ...info, subAddress: e.target.value })} placeholder="Optional branch, farm gate, or delivery address" className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Motto</label>
                  <input value={info.motto || ''} onChange={(e) => setInfo({ ...info, motto: e.target.value })} placeholder="Optional farm motto" className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Operational Status</label>
                  <select value={info.operationalStatus} onChange={(e) => setInfo({ ...info, operationalStatus: e.target.value as FarmInfo['operationalStatus'] })} className="w-full px-3 py-2 border rounded-lg text-sm">
                    <option value="Active">Active</option>
                    <option value="Seasonal">Seasonal</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                </div>
              </div>
              {canManageSettings && (
                <button type="submit" disabled={busy} className="px-5 py-2 bg-emerald-700 text-white rounded-lg text-sm font-semibold">
                  {busy ? 'Saving...' : 'Save Farm Info'}
                </button>
              )}
            </form>
          )}

          {/* B. FARM STRUCTURE */}
          {activeSection === 'structure' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Farm Structure & Operational Units</h2>
                  <p className="text-xs text-slate-500">
                    Hierarchical units (Farms → Departments → Sections → Pens/Brooders/Fish Ponds/Stores). Used for staff assignments & dropdowns.
                  </p>
                </div>
                {canManageStructure && canCreateSetup && (
                  <button
                    onClick={() =>
                      setUnitForm({
                        id: `unit_${Date.now()}`,
                        code: `UNIT-${units.length + 1}`,
                        name: '',
                        unitType: 'pen',
                        parentId: units.find((u) => u.unitType === 'section')?.id || null,
                        capacity: 0,
                        displayOrder: units.length + 1,
                        active: true,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 text-white rounded-lg text-xs font-semibold"
                  >
                    <Plus className="w-4 h-4" /> Add Operational Unit
                  </button>
                )}
              </div>

              {unitForm && (
                <form onSubmit={handleSaveUnit} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Unit Name *</label>
                      <input required value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} placeholder="e.g. Pen 6" className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Unique Code *</label>
                      <input required value={unitForm.code} onChange={(e) => setUnitForm({ ...unitForm, code: e.target.value })} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Unit Type</label>
                      <select value={unitForm.unitType} onChange={(e) => setUnitForm({ ...unitForm, unitType: e.target.value as FarmUnitType })} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm">
                        <option value="farm">Farm</option>
                        <option value="department">Department</option>
                        <option value="section">Section</option>
                        <option value="house">Poultry House</option>
                        <option value="pen">Pen</option>
                        <option value="brooder">Brooder Unit</option>
                        <option value="fish_pond">Fish Pond</option>
                        <option value="store">Store / Warehouse</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Parent Unit</label>
                      <select value={unitForm.parentId || ''} onChange={(e) => setUnitForm({ ...unitForm, parentId: e.target.value || null })} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm">
                        <option value="">None (Top Level)</option>
                        {units.filter((u) => u.id !== unitForm.id).map((u) => (
                          <option key={u.id} value={u.id}>{u.name} ({u.unitType})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Capacity</label>
                      <input type="number" min={0} value={unitForm.capacity ?? 0} onChange={(e) => setUnitForm({ ...unitForm, capacity: Number(e.target.value) })} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Display Order</label>
                      <input type="number" value={unitForm.displayOrder} onChange={(e) => setUnitForm({ ...unitForm, displayOrder: Number(e.target.value) })} className="w-full px-3 py-1.5 bg-white border rounded-lg text-sm" />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setUnitForm(null)} className="px-3 py-1.5 border rounded-lg text-xs">Cancel</button>
                    <button type="submit" disabled={busy} className="px-4 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-semibold">Save Unit</button>
                  </div>
                </form>
              )}

              <div className="relative max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search units..." className="w-full pl-9 pr-3 py-1.5 border rounded-lg text-sm" />
              </div>

              <div className="overflow-x-auto border rounded-xl">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                    <tr>
                      <th className="px-3 py-2.5">Code</th>
                      <th className="px-3 py-2.5">Name</th>
                      <th className="px-3 py-2.5">Type</th>
                      <th className="px-3 py-2.5">Parent</th>
                      <th className="px-3 py-2.5 text-right">Batches</th>
                      <th className="px-3 py-2.5">Status</th>
                      {(canManageStructure && (canEditSetup || canDeleteSetup)) && <th className="px-3 py-2.5">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUnits.map((u) => {
                      const parentName = units.find((p) => p.id === u.parentId)?.name || '—';
                      const refs = unitUsageCount(u);
                      return (
                        <tr key={u.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 text-xs font-mono text-slate-500">{u.code}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900">{u.name}</td>
                          <td className="px-3 py-2 capitalize text-xs">{u.unitType.replace('_', ' ')}</td>
                          <td className="px-3 py-2 text-xs text-slate-500">{parentName}</td>
                          <td className="px-3 py-2 text-right text-xs">{refs}</td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${u.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                              {u.active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          {canManageStructure && (canEditSetup || canDeleteSetup) && (
                            <td className="px-3 py-2 space-x-2 text-xs">
                              {canEditSetup && <button onClick={() => setUnitForm(u)} className="text-emerald-700 hover:underline font-medium">Edit</button>}
                              {canEditSetup && <button onClick={() => toggleUnitActive(u)} className="text-slate-600 hover:underline">
                                {u.active ? 'Deactivate' : 'Activate'}
                              </button>}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'targets' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900">Age-based Production Targets</h2><p className="text-xs text-slate-500">Edit target assumptions used by flock production and feed reports. Targets for weeks already present in production history cannot be deleted.</p></div>{canCreateTargets && <button type="button" onClick={openNewTarget} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"><Plus className="h-4 w-4" /> Add Week Target</button>}</div>
              {targetForm && (
                <form onSubmit={handleSaveTarget} className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                  <div className="flex items-center justify-between"><h3 className="font-semibold text-slate-800">{targets.some((target) => target.id === targetForm.id) ? `Edit Week ${targetForm.week}` : 'New Weekly Target'}</h3><button type="button" onClick={() => setTargetForm(null)} className="text-xs font-medium text-slate-600 hover:underline">Cancel</button></div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="grid gap-1 text-xs font-medium text-slate-600">Age week<input required min={1} step={1} type="number" value={targetForm.week} onChange={(event) => setTargetForm({ ...targetForm, week: Number(event.target.value) })} className="rounded-lg border bg-white px-2.5 py-2 text-sm" /></label>
                    <label className="grid gap-1 text-xs font-medium text-slate-600">HDP target (%)<input min={0} step="any" type="number" value={targetForm.hdp * 100} onChange={(event) => setTargetForm({ ...targetForm, hdp: Number(event.target.value) / 100 })} className="rounded-lg border bg-white px-2.5 py-2 text-sm" /></label>
                    <label className="grid gap-1 text-xs font-medium text-slate-600">CDP target<input min={0} step={0.01} type="number" value={targetForm.cdp} onChange={(event) => setTargetForm({ ...targetForm, cdp: Number(event.target.value) })} className="rounded-lg border bg-white px-2.5 py-2 text-sm" /></label>
                    <label className="grid gap-1 text-xs font-medium text-slate-600">Cumulative mortality target from hatch (%)<input min={0} step={0.01} type="number" value={targetForm.mortalityTarget * 100} onChange={(event) => setTargetForm({ ...targetForm, mortalityTarget: Number(event.target.value) / 100 })} className="rounded-lg border bg-white px-2.5 py-2 text-sm" /></label>
                    {([
                      ['feedIntakeMin', 'Feed min (g/bird/day)'], ['feedIntakeMax', 'Feed max (g/bird/day)'],
                      ['bodyWeightMin', 'Body weight min (g)'], ['bodyWeightMax', 'Body weight max (g)'],
                      ['eggWeight', 'Egg weight (g)'], ['fccrEgg', 'Feed per egg (g)'], ['fcrWeight', 'FCR weight'],
                    ] as const).map(([key, label]) => <label key={key} className="grid gap-1 text-xs font-medium text-slate-600">{label}<input min={0} step="0.01" type="number" value={targetForm[key]} onChange={(event) => setTargetForm({ ...targetForm, [key]: Number(event.target.value) })} className="rounded-lg border bg-white px-2.5 py-2 text-sm" /></label>)}
                  </div>
                  <button type="submit" disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save target'}</button>
                </form>
              )}
              <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="px-3 py-2.5">Week</th><th className="px-3 py-2.5">HDP / CDP</th><th className="px-3 py-2.5">Feed g/b/d</th><th className="px-3 py-2.5">Body wt g</th><th className="px-3 py-2.5">Egg wt g</th><th className="px-3 py-2.5">FCR / feed per egg</th><th className="px-3 py-2.5">Mortality</th><th className="px-3 py-2.5">Actions</th></tr></thead><tbody className="divide-y divide-slate-100">{targets.map((target) => {
                const inUse = targetWeekInUse(target);
                return <tr key={target.id} className="hover:bg-slate-50"><td className="px-3 py-2.5 font-semibold">Week {target.week}</td><td className="px-3 py-2.5">{(target.hdp * 100).toFixed(1)}% / {target.cdp}</td><td className="px-3 py-2.5">{target.feedIntakeMin}–{target.feedIntakeMax}</td><td className="px-3 py-2.5">{target.bodyWeightMin}–{target.bodyWeightMax}</td><td className="px-3 py-2.5">{target.eggWeight}</td><td className="px-3 py-2.5">{target.fcrWeight} / {target.fccrEgg}</td><td className="px-3 py-2.5">{(target.mortalityTarget * 100).toFixed(2)}%</td><td className="space-x-3 whitespace-nowrap px-3 py-2.5">{canEditTargets && <button type="button" onClick={() => { setErr(''); setTargetForm({ ...target }); }} className="font-medium text-emerald-700 hover:underline">Edit</button>}{canDeleteSetup && <button type="button" disabled={busy || inUse} title={inUse ? 'Existing production records use this target week' : 'Delete unused target'} onClick={() => void handleDeleteTarget(target)} className="font-medium text-red-700 hover:underline disabled:cursor-not-allowed disabled:text-slate-400">Delete</button>}</td></tr>;
              })}{targets.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">No weekly targets found. Add the first age-based production target.</td></tr>}</tbody></table></div>
            </div>
          )}

          {/* C–H. CONFIGURABLE CATEGORIES & HR DESIGNATIONS */}
          {subTabsBySection[activeSection] && (
            <div className="space-y-4">
              {activeSection === 'hr' && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-800">Staff Positions / Designations ({positionsList.length})</h3>
                    {canManageDesignations && (
                      <div className="flex gap-2">
                        <input
                          value={newPosition}
                          onChange={(e) => setNewPosition(e.target.value)}
                          placeholder="New position title..."
                          className="px-2.5 py-1 bg-white border rounded-lg text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            if (!profile || !newPosition.trim()) return;
                            const next = Array.from(new Set([...positionsList, newPosition.trim()]));
                            await saveCustomPositions(next, profile.email, profile.role);
                            setNewPosition('');
                            await refreshSummariesAndRecent();
                            setMsg(`Added position "${newPosition.trim()}".`);
                          }}
                          className="px-3 py-1 bg-emerald-700 text-white rounded-lg text-xs font-semibold"
                        >
                          + Add Position
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {positionsList.map((p) => (
                      <span key={p} className="px-2.5 py-1 bg-white border border-slate-200 rounded-full text-xs text-slate-700">
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <div className="flex flex-wrap gap-2">
                  {subTabsBySection[activeSection]!.map((st) => (
                    <button
                      key={st.key}
                      onClick={() => setActiveCatKey(st.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        activeCatKey === st.key ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                {canManageCategories && canCreateSetup && (
                  <button
                    onClick={() =>
                      setCatItemForm({
                        id: `${activeCatKey}_${Date.now()}`,
                        code: `CFG-${currentSectionItems.length + 1}`,
                        name: '',
                        description: '',
                        displayOrder: currentSectionItems.length + 1,
                        active: true,
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item
                  </button>
                )}
              </div>

              {catItemForm && (
                <form onSubmit={handleSaveCatItem} className="p-4 bg-slate-50 border rounded-xl grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Name *</label>
                    <input required value={catItemForm.name} onChange={(e) => setCatItemForm({ ...catItemForm, name: e.target.value })} className="w-full px-2.5 py-1.5 bg-white border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Code</label>
                    <input value={catItemForm.code} onChange={(e) => setCatItemForm({ ...catItemForm, code: e.target.value })} className="w-full px-2.5 py-1.5 bg-white border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Order</label>
                    <input type="number" value={catItemForm.displayOrder} onChange={(e) => setCatItemForm({ ...catItemForm, displayOrder: Number(e.target.value) })} className="w-full px-2.5 py-1.5 bg-white border rounded-lg text-sm" />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setCatItemForm(null)} className="px-3 py-1.5 border rounded-lg text-xs">Cancel</button>
                    <button type="submit" disabled={busy} className="px-4 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-semibold">Save</button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto border rounded-xl">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                    <tr>
                      <th className="px-3 py-2.5">Code</th>
                      <th className="px-3 py-2.5">Name</th>
                      <th className="px-3 py-2.5 text-right">Order</th>
                      <th className="px-3 py-2.5">Status</th>
                      {(canManageCategories && (canEditSetup || canDeleteSetup)) && <th className="px-3 py-2.5">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {currentSectionItems.map((it) => (
                      <tr key={it.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 text-xs font-mono text-slate-500">{it.code}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{it.name}</td>
                        <td className="px-3 py-2 text-right text-xs">{it.displayOrder}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${it.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                            {it.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {canManageCategories && (canEditSetup || canDeleteSetup) && (
                          <td className="px-3 py-2 space-x-2 text-xs">
                            {canEditSetup && <button onClick={() => setCatItemForm(it)} className="text-emerald-700 hover:underline font-medium">Edit</button>}
                            {canEditSetup && <button onClick={() => toggleCatItemActive(it)} className="text-slate-600 hover:underline">
                              {it.active ? 'Deactivate' : 'Activate'}
                            </button>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* I. GENERAL SETTINGS */}
          {activeSection === 'general' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!profile || !canManageSettings) return;
                setBusy(true);
                try {
                  await saveGeneralSettings(settings, profile.email, profile.role);
                  await refreshSummariesAndRecent();
                  setMsg('General application settings saved.');
                } finally {
                  setBusy(false);
                }
              }}
              className="space-y-4"
            >
              <h2 className="text-lg font-bold text-slate-900">General Application Settings</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Date Format</label>
                  <select value={settings.dateFormat} onChange={(e) => setSettings({ ...settings, dateFormat: e.target.value as GeneralSettings['dateFormat'] })} className="w-full px-3 py-2 border rounded-lg text-sm">
                    <option value="YYYY-MM-DD">YYYY-MM-DD (2026-12-02)</option>
                    <option value="DD/MM/YYYY">DD/MM/YYYY (02/12/2026)</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY (12/02/2026)</option>
                    <option value="dd mmm, yyyy">dd mmm, yyyy (02 Dec, 2026)</option>
                    <option value="dd mmm, yy">dd mmm, yy (02 Dec, 26)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Low-Stock Alert Threshold (bags/units)</label>
                  <input type="number" min={0} value={settings.lowStockAlertThreshold} onChange={(e) => setSettings({ ...settings, lowStockAlertThreshold: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Eggs per Crate (System Constant)</label>
                  <input disabled value={settings.eggsPerCrate} className="w-full px-3 py-2 bg-slate-100 border rounded-lg text-sm text-slate-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Kg per Feed Bag (System Constant)</label>
                  <input disabled value={settings.kgPerFeedBag} className="w-full px-3 py-2 bg-slate-100 border rounded-lg text-sm text-slate-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Generated Document Theme</label>
                  <select value={settings.documentTheme ?? 'classic'} onChange={(e) => setSettings({ ...settings, documentTheme: e.target.value as GeneralSettings['documentTheme'] })} className="w-full px-3 py-2 border rounded-lg text-sm">
                    <option value="classic">Classic</option>
                    <option value="modern">Modern</option>
                    <option value="minimal">Minimal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Document Primary Colour</label>
                  <div className="flex gap-2"><input type="color" value={settings.documentPrimaryColor ?? '#166549'} onChange={(e) => setSettings({ ...settings, documentPrimaryColor: e.target.value })} className="h-10 w-14 rounded border p-1" /><input value={settings.documentPrimaryColor ?? '#166549'} onChange={(e) => setSettings({ ...settings, documentPrimaryColor: e.target.value })} className="min-w-0 flex-1 px-3 py-2 border rounded-lg text-sm" /></div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Document Accent Colour</label>
                  <div className="flex gap-2"><input type="color" value={settings.documentAccentColor ?? '#f0fdf4'} onChange={(e) => setSettings({ ...settings, documentAccentColor: e.target.value })} className="h-10 w-14 rounded border p-1" /><input value={settings.documentAccentColor ?? '#f0fdf4'} onChange={(e) => setSettings({ ...settings, documentAccentColor: e.target.value })} className="min-w-0 flex-1 px-3 py-2 border rounded-lg text-sm" /></div>
                </div>
              </div>
              {canManageSettings && (
                <button type="submit" disabled={busy} className="px-5 py-2 bg-emerald-700 text-white rounded-lg text-sm font-semibold">
                  {busy ? 'Saving...' : 'Save General Settings'}
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
