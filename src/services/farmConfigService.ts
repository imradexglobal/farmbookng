import { setDoc } from 'firebase/firestore';
import type { LookupItem, UserRole } from '../types/farm';
import type {
  ConfigItem,
  ConfigSectionKey,
  FarmConfigBundle,
  FarmInfo,
  FarmUnit,
  GeneralSettings,
} from '../types/farmConfig';
import { getDocumentCacheFirst, logAudit } from './firestoreService';
import { farmDocRef, requireActiveTenantId, tenantDoc, withTenantId } from './tenantPaths';

export const DEFAULT_FARM_INFO: FarmInfo = {
  farmName: 'Farm Book Ng',
  farmCode: 'FBN-01',
  address: '',
  phone: '',
  headquartersAddress: '',
  subAddress: '',
  mobile: '',
  motto: '',
  email: '',
  operationalStatus: 'Active',
};

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  dateFormat: 'YYYY-MM-DD',
  currencySymbol: '₦',
  documentTheme: 'classic',
  documentPrimaryColor: '#166549',
  documentAccentColor: '#f0fdf4',
  eggsPerCrate: 30,
  kgPerFeedBag: 25,
  lowStockAlertThreshold: 10,
  enableOfflineSyncBadge: true,
};

export function makeDefaultSections(lookups: Record<string, LookupItem[]>): Record<ConfigSectionKey, ConfigItem[]> {
  const now = new Date().toISOString();
  const toItems = (names: string[], prefix: string): ConfigItem[] =>
    names.map((name, i) => ({
      id: `${prefix}_${i + 1}`,
      code: `${prefix.toUpperCase()}-${String(i + 1).padStart(2, '0')}`,
      name,
      displayOrder: i + 1,
      active: true,
      createdAt: now,
      updatedAt: now,
    }));

  const prodCats = (lookups.productCategories || []).map((c) => c.name);

  return {
    departments: toItems(['Poultry Operations', 'Feed Mill & Store', 'Veterinary & Health', 'Administration & Finance'], 'dept'),
    employmentTypes: toItems(
      (lookups.contracts || []).map((c) => c.name).length > 0
        ? (lookups.contracts || []).map((c) => c.name)
        : ['Full-Time', 'Contract', 'Casual'],
      'emptype'
    ),
    employmentStatuses: toItems(
      (lookups.staffStatuses || []).map((s) => s.name).length > 0
        ? (lookups.staffStatuses || []).map((s) => s.name)
        : ['Active', 'Probation', 'Suspended', 'Terminated'],
      'empstat'
    ),
    animalTypes: toItems(['Layer', 'Broiler', 'Pullet', 'Fishery'], 'animal'),
    batchCategories: toItems(['Commercial Layer', 'Point of Lay', 'Day Old Chicks', 'Grower'], 'bcat'),
    eggClassifications: toItems(['Saleable (Crates/Pieces)', 'Cracked', 'Damaged', 'Pullet / Small'], 'eggcls'),
    collectionShifts: [
      { id: 'shift_1', code: '01', name: 'Morning', category: '10:00', displayOrder: 1, active: true, createdAt: now, updatedAt: now },
      { id: 'shift_2', code: '02', name: 'Afternoon', category: '14:00', displayOrder: 2, active: true, createdAt: now, updatedAt: now },
      { id: 'shift_3', code: '03', name: 'Evening', category: '17:00', displayOrder: 3, active: true, createdAt: now, updatedAt: now },
    ],
    feedCategories: toItems(['Chick Mash', 'Grower Mash', 'Pre-Layer Mash', 'Layer Mash'], 'feedcat'),
    measurementUnits: toItems(['bags', 'kg', 'crates', 'pieces', 'ml', 'liters', 'sachets', 'doses'], 'unit'),
    healthCategories: toItems(
      prodCats.length > 0 ? prodCats : ['Medication', 'Vaccines', 'Antibiotics', 'Vitamins & Electrolytes', 'Disinfectants'],
      'medcat'
    ),
    treatmentTypes: toItems(['Drinking Water', 'Injection', 'Spray', 'Feed Mix'], 'treat'),
    mortalityReasons: toItems(
      [
        'Unknown',
        'Heat Stress',
        'Prolapse / Cannibalism',
        'Respiratory / Newcastle',
        'Coccidiosis / Enteritis',
        'Predator / Injury',
        'Weak / Runts',
        'Feed / Water Issue',
        'Old Age / Spent',
      ],
      'mreason'
    ),
    mortalityPeriods: toItems(['Morning', 'Afternoon', 'Night'], 'mperiod'),
    paymentMethods: toItems(['Bank', 'Cash', 'POS / Transfer'], 'pay'),
    expenseCategories: toItems(['Feed Purchase', 'Medication & Vaccines', 'Utilities & Fuel', 'Repairs & Maintenance', 'Payroll'], 'exp'),
    incomeCategories: toItems(['Egg Sales', 'Spent Layers', 'Manure / Litter', 'Other Farm Income'], 'inc'),
  };
}

export function makeDefaultStructure(lookups: Record<string, LookupItem[]>): FarmUnit[] {
  const now = new Date().toISOString();
  const units: FarmUnit[] = [
    {
      id: 'unit_main_farm',
      code: 'FARM-01',
      name: 'Main Farm',
      unitType: 'farm',
      parentId: null,
      displayOrder: 1,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit_poultry_dept',
      code: 'DEPT-POULTRY',
      name: 'Poultry',
      unitType: 'department',
      parentId: 'unit_main_farm',
      displayOrder: 2,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit_layer_section',
      code: 'SEC-LAYER',
      name: 'Layer Section',
      unitType: 'section',
      parentId: 'unit_poultry_dept',
      displayOrder: 3,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'unit_main_store',
      code: 'STORE-01',
      name: 'Main Store',
      unitType: 'store',
      parentId: 'unit_main_farm',
      displayOrder: 4,
      active: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const buildings = lookups.buildings || [];
  if (buildings.length > 0) {
    buildings.forEach((b, i) => {
      units.push({
        id: `unit_bldg_${b.id}`,
        code: `PEN-${String(i + 1).padStart(2, '0')}`,
        name: b.name,
        unitType: b.name.toLowerCase().includes('brooder') ? 'brooder' : 'pen',
        parentId: 'unit_layer_section',
        capacity: typeof b.capacity === 'number' ? b.capacity : 0,
        displayOrder: 10 + i,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    });
  } else {
    ['Pen 1', 'Pen 2', 'Pen 3', 'Pen 4'].forEach((name, i) => {
      units.push({
        id: `unit_pen_${i + 1}`,
        code: `PEN-0${i + 1}`,
        name,
        unitType: 'pen',
        parentId: 'unit_layer_section',
        displayOrder: 10 + i,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
  return units;
}

export async function getFarmConfigBundle(lookups: Record<string, LookupItem[]>, explicitTenantId?: string): Promise<FarmConfigBundle> {
  const [infoSnap, settingsSnap, structSnap, secSnap] = await Promise.all([
    getDocumentCacheFirst<FarmInfo>(tenantDoc('farmConfig', 'info', explicitTenantId)),
    getDocumentCacheFirst<GeneralSettings>(tenantDoc('farmConfig', 'settings', explicitTenantId)),
    getDocumentCacheFirst<{ items?: FarmUnit[] }>(tenantDoc('farmConfig', 'structure', explicitTenantId)),
    getDocumentCacheFirst<Partial<Record<ConfigSectionKey, ConfigItem[]>>>(tenantDoc('farmConfig', 'sections', explicitTenantId)),
  ]);

  const defaultsSections = makeDefaultSections(lookups);
  const loadedSections = secSnap ?? {};
  const mergedSections = { ...defaultsSections, ...loadedSections } as Record<ConfigSectionKey, ConfigItem[]>;

  return {
    info: infoSnap ?? DEFAULT_FARM_INFO,
    settings: { ...DEFAULT_GENERAL_SETTINGS, ...(settingsSnap ?? {}) },
    structure: structSnap?.items ?? makeDefaultStructure(lookups),
    sections: mergedSections,
  };
}

export async function saveFarmInfo(info: FarmInfo, adminEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const updatedAt = new Date().toISOString();
  await setDoc(
    tenantDoc('farmConfig', 'info', tenantId),
    withTenantId({ ...info, updatedAt }, tenantId),
    { merge: true }
  );
  if (info.farmName?.trim()) {
    await setDoc(
      farmDocRef(tenantId),
      {
        tenantId,
        farmName: info.farmName.trim(),
        farmCode: (info.farmCode || '').trim(),
        updatedAt,
      },
      { merge: true }
    ).catch(() => {
      // Non-admin users with can_edit_farm_setup may update farmConfig/info without root farm metadata write access.
    });
  }
  await logAudit(adminEmail, role, 'update', 'farmConfig', 'info', `Updated Farm Info (${info.farmName})`);
}

export async function saveGeneralSettings(settings: GeneralSettings, adminEmail: string, role: UserRole) {
  await setDoc(
    tenantDoc('farmConfig', 'settings'),
    withTenantId({ ...settings, updatedAt: new Date().toISOString() }),
    { merge: true }
  );
  await logAudit(adminEmail, role, 'update', 'farmConfig', 'settings', 'Updated General Farm Settings');
}

export async function saveFarmStructure(items: FarmUnit[], adminEmail: string, role: UserRole, summaryNote: string) {
  await setDoc(
    tenantDoc('farmConfig', 'structure'),
    withTenantId({ items, updatedAt: new Date().toISOString() }),
    { merge: true }
  );
  await logAudit(adminEmail, role, 'update', 'farmConfig', 'structure', summaryNote);
}

export async function saveConfigSection(
  sectionKey: ConfigSectionKey,
  items: ConfigItem[],
  adminEmail: string,
  role: UserRole
) {
  await setDoc(
    tenantDoc('farmConfig', 'sections'),
    withTenantId({ [sectionKey]: items }),
    { merge: true }
  );
  await logAudit(adminEmail, role, 'update', 'farmConfig', `sections.${sectionKey}`, `Updated ${sectionKey} (${items.length} items)`);
}
