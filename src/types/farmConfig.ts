export type FarmUnitType =
  | 'farm'
  | 'department'
  | 'section'
  | 'house'
  | 'pen'
  | 'brooder'
  | 'fish_pond'
  | 'store'
  | 'other';

export interface FarmUnit {
  id: string;
  code: string;
  name: string;
  legacyNames?: string[];
  unitType: FarmUnitType;
  parentId: string | null;
  capacity?: number;
  description?: string;
  displayOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConfigItem {
  id: string;
  code: string;
  name: string;
  description?: string;
  category?: string;
  parentId?: string | null;
  displayOrder: number;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface FarmInfo {
  farmName: string;
  farmCode: string;
  /** Legacy address/phone retained for existing farm configuration records. */
  address: string;
  phone: string;
  headquartersAddress?: string;
  subAddress?: string;
  mobile?: string;
  motto?: string;
  email: string;
  logoBase64?: string;
  operationalStatus: 'Active' | 'Seasonal' | 'Maintenance';
  updatedAt?: string;
}

export interface GeneralSettings {
  dateFormat: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'dd mmm, yyyy' | 'dd mmm, yy';
  currencySymbol: string;
  documentTheme?: 'classic' | 'modern' | 'minimal';
  documentPrimaryColor?: string;
  documentAccentColor?: string;
  eggsPerCrate: number; // system constant = 30
  kgPerFeedBag: number; // system constant = 25
  lowStockAlertThreshold: number;
  enableOfflineSyncBadge: boolean;
  updatedAt?: string;
}

export type ConfigSectionKey =
  | 'departments'
  | 'employmentTypes'
  | 'employmentStatuses'
  | 'animalTypes'
  | 'batchCategories'
  | 'eggClassifications'
  | 'collectionShifts'
  | 'feedCategories'
  | 'measurementUnits'
  | 'healthCategories'
  | 'treatmentTypes'
  | 'mortalityReasons'
  | 'mortalityPeriods'
  | 'paymentMethods'
  | 'expenseCategories'
  | 'incomeCategories';

export interface FarmConfigBundle {
  info: FarmInfo;
  settings: GeneralSettings;
  structure: FarmUnit[];
  sections: Record<ConfigSectionKey, ConfigItem[]>;
}
