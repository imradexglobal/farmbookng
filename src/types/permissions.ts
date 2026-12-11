export type PermissionKey =
  | 'can_read_production'
  | 'can_create_production'
  | 'can_edit_production'
  | 'can_delete_production'
  | 'can_approve_production'
  | 'can_read_batches'
  | 'can_create_batches'
  | 'can_edit_batches'
  | 'can_delete_batches'
  | 'can_read_daily_report'
  | 'can_read_sales'
  | 'can_create_sales'
  | 'can_edit_sales'
  | 'can_delete_sales'
  | 'can_read_purchases'
  | 'can_create_purchases'
  | 'can_edit_purchases'
  | 'can_delete_purchases'
  | 'can_read_orders'
  | 'can_create_orders'
  | 'can_edit_orders'
  | 'can_delete_orders'
  | 'can_read_customers'
  | 'can_create_customers'
  | 'can_edit_customers'
  | 'can_delete_customers'
  | 'can_read_payments'
  | 'can_create_payments'
  | 'can_edit_payments'
  | 'can_delete_payments'
  | 'can_read_inventory'
  | 'can_create_inventory'
  | 'can_edit_inventory'
  | 'can_delete_inventory'
  | 'can_view_reports'
  | 'can_export_reports'
  | 'can_read_staff'
  | 'can_create_staff'
  | 'can_edit_staff'
  | 'can_delete_staff'
  | 'can_manage_users'
  | 'can_manage_permissions'
  | 'can_manage_database_imports'
  | 'can_view_audit'
  | 'can_read_farm_setup'
  | 'can_create_farm_setup'
  | 'can_edit_farm_setup'
  | 'can_delete_farm_setup'
  | 'can_manage_farm_structure'
  | 'can_manage_staff_designations'
  | 'can_manage_operational_categories'
  | 'can_manage_business_settings'
  | 'can_read_finance'
  | 'can_create_expense'
  | 'can_edit_expense'
  | 'can_delete_expense';

export type PermissionMap = Partial<Record<PermissionKey, boolean>>;

export interface ModulePermissionSpec {
  module: string;
  read?: PermissionKey;
  create?: PermissionKey;
  edit?: PermissionKey;
  delete?: PermissionKey;
  extras?: Array<{ key: PermissionKey; label: string }>;
}


const LEGACY_ORDER_PERMISSION_PAIRS = [
  ['can_read_sales', 'can_read_orders'], ['can_create_sales', 'can_create_orders'], ['can_edit_sales', 'can_edit_orders'], ['can_delete_sales', 'can_delete_orders'],
  ['can_read_purchases', 'can_read_orders'], ['can_create_purchases', 'can_create_orders'], ['can_edit_purchases', 'can_edit_orders'], ['can_delete_purchases', 'can_delete_orders'],
] as const;

export function expandLegacyOrderPermissions(permissions: PermissionMap): PermissionMap {
  const expanded = { ...permissions };
  const hasExplicitSplitPermissions = LEGACY_ORDER_PERMISSION_PAIRS.some(([splitKey]) => expanded[splitKey] !== undefined);
  for (const [splitKey, legacyKey] of LEGACY_ORDER_PERMISSION_PAIRS) {
    if (expanded[splitKey] === undefined) expanded[splitKey] = hasExplicitSplitPermissions ? false : Boolean(expanded[legacyKey]);
  }
  return expanded;
}

export function hasLegacyOrderAccess(permissions: PermissionMap): boolean {
  return ['can_read_sales', 'can_create_sales', 'can_edit_sales', 'can_delete_sales', 'can_read_purchases', 'can_create_purchases', 'can_edit_purchases', 'can_delete_purchases']
    .every((key) => permissions[key as PermissionKey] === undefined);
}

export function compactPermissions(permissions: PermissionMap | undefined | null): PermissionMap {
  if (!permissions) return {};
  const compacted: PermissionMap = {};
  for (const [key, value] of Object.entries(permissions)) {
    if (value === true) {
      compacted[key as PermissionKey] = true;
    }
  }
  return compacted;
}

export const PERMISSION_MODULES: ModulePermissionSpec[] = [
  {
    module: 'Daily Production',
    read: 'can_read_production',
    create: 'can_create_production',
    edit: 'can_edit_production',
    delete: 'can_delete_production',
    extras: [{ key: 'can_approve_production', label: 'Approve' }],
  },
  {
    module: 'Flocks & Batches',
    read: 'can_read_batches',
    create: 'can_create_batches',
    edit: 'can_edit_batches',
    delete: 'can_delete_batches',
  },
  {
    module: 'WhatsApp Daily Report',
    read: 'can_read_daily_report',
  },
  {
    module: 'Sales',
    read: 'can_read_sales',
    create: 'can_create_sales',
    edit: 'can_edit_sales',
    delete: 'can_delete_sales',
  },
  {
    module: 'Purchases',
    read: 'can_read_purchases',
    create: 'can_create_purchases',
    edit: 'can_edit_purchases',
    delete: 'can_delete_purchases',
  },
  {
    module: 'Customers & Payments',
    read: 'can_read_customers',
    create: 'can_create_customers',
    edit: 'can_edit_customers',
    delete: 'can_delete_customers',
    extras: [
      { key: 'can_read_payments', label: 'View Payments' },
      { key: 'can_create_payments', label: 'Record Payment' },
      { key: 'can_edit_payments', label: 'Edit Payment' },
      { key: 'can_delete_payments', label: 'Delete Payment' },
    ],
  },
  {
    module: 'Inventory & Products',
    read: 'can_read_inventory',
    create: 'can_create_inventory',
    edit: 'can_edit_inventory',
    delete: 'can_delete_inventory',
  },
  {
    module: 'Analytics & Exports',
    read: 'can_view_reports',
    extras: [{ key: 'can_export_reports', label: 'Export' }],
  },
  {
    module: 'Finance & Expenses',
    read: 'can_read_finance',
    create: 'can_create_expense',
    edit: 'can_edit_expense',
    delete: 'can_delete_expense',
  },
  {
    module: 'Staff & HR Directory',
    read: 'can_read_staff',
    create: 'can_create_staff',
    edit: 'can_edit_staff',
    delete: 'can_delete_staff',
  },
  {
    module: 'Access & Audit',
    read: 'can_view_audit',
    extras: [
      { key: 'can_manage_users', label: 'Manage Logins' },
      { key: 'can_manage_permissions', label: 'Manage Permissions' },
      { key: 'can_manage_database_imports', label: 'Database Import & Export' },
    ],
  },
  {
    module: 'Farm Setup & Config',
    read: 'can_read_farm_setup',
    create: 'can_create_farm_setup',
    edit: 'can_edit_farm_setup',
    delete: 'can_delete_farm_setup',
    extras: [
      { key: 'can_manage_farm_structure', label: 'Structure' },
      { key: 'can_manage_staff_designations', label: 'Designations' },
      { key: 'can_manage_operational_categories', label: 'Categories' },
      { key: 'can_manage_business_settings', label: 'Business Settings' },
    ],
  },
];

export const ALL_PERMISSIONS_TRUE: PermissionMap = {
  can_read_production: true,
  can_create_production: true,
  can_edit_production: true,
  can_delete_production: true,
  can_approve_production: true,
  can_read_batches: true,
  can_create_batches: true,
  can_edit_batches: true,
  can_delete_batches: true,
  can_read_daily_report: true,
  can_read_sales: true,
  can_create_sales: true,
  can_edit_sales: true,
  can_delete_sales: true,
  can_read_purchases: true,
  can_create_purchases: true,
  can_edit_purchases: true,
  can_delete_purchases: true,
  can_read_orders: true,
  can_create_orders: true,
  can_edit_orders: true,
  can_delete_orders: true,
  can_read_customers: true,
  can_create_customers: true,
  can_edit_customers: true,
  can_delete_customers: true,
  can_read_payments: true,
  can_create_payments: true,
  can_edit_payments: true,
  can_delete_payments: true,
  can_read_inventory: true,
  can_create_inventory: true,
  can_edit_inventory: true,
  can_delete_inventory: true,
  can_view_reports: true,
  can_export_reports: true,
  can_read_staff: true,
  can_create_staff: true,
  can_edit_staff: true,
  can_delete_staff: true,
  can_manage_users: true,
  can_manage_permissions: true,
  can_manage_database_imports: true,
  can_view_audit: true,
  can_read_farm_setup: true,
  can_create_farm_setup: true,
  can_edit_farm_setup: true,
  can_delete_farm_setup: true,
  can_manage_farm_structure: true,
  can_manage_staff_designations: true,
  can_manage_operational_categories: true,
  can_manage_business_settings: true,
  can_read_finance: true,
  can_create_expense: true,
  can_edit_expense: true,
  can_delete_expense: true,
};

export interface PositionTemplate {
  name: string;
  permissions: PermissionMap;
}

export const DEFAULT_POSITION_TEMPLATES: PositionTemplate[] = [
  {
    name: 'Owner',
    permissions: { ...ALL_PERMISSIONS_TRUE },
  },
  {
    name: 'Farm Manager',
    permissions: {
      ...ALL_PERMISSIONS_TRUE,
      can_manage_permissions: false,
    },
  },
  {
    name: 'Supervisor',
    permissions: {
      can_read_production: true,
      can_create_production: true,
      can_edit_production: true,
      can_approve_production: true,
      can_read_batches: true,
      can_read_daily_report: true,
      can_read_inventory: true,
      can_view_reports: true,
      can_read_orders: true,
      can_create_orders: true,
      can_read_sales: true,
      can_create_sales: true,
      can_read_purchases: true,
      can_create_purchases: true,
    },
  },
  {
    name: 'Poultry Attendant',
    permissions: {
      can_read_production: true,
      can_create_production: true,
      can_read_batches: true,
      can_read_daily_report: true,
    },
  },
  {
    name: 'Brooder Attendant',
    permissions: {
      can_read_production: true,
      can_create_production: true,
      can_read_batches: true,
    },
  },
  {
    name: 'Storekeeper',
    permissions: {
      can_read_inventory: true,
      can_create_inventory: true,
      can_edit_inventory: true,
      can_read_orders: true,
      can_create_orders: true,
      can_read_purchases: true,
      can_create_purchases: true,
      can_read_daily_report: true,
    },
  },
  {
    name: 'Accountant',
    permissions: {
      can_read_orders: true,
      can_create_orders: true,
      can_edit_orders: true,
      can_read_sales: true,
      can_create_sales: true,
      can_edit_sales: true,
      can_read_purchases: true,
      can_create_purchases: true,
      can_edit_purchases: true,
      can_read_customers: true,
      can_create_customers: true,
      can_edit_customers: true,
      can_read_payments: true,
      can_create_payments: true,
      can_edit_payments: true,
      can_read_inventory: true,
      can_view_reports: true,
      can_export_reports: true,
      can_read_staff: true,
    },
  },
  {
    name: 'Veterinary Officer',
    permissions: {
      can_read_production: true,
      can_create_production: true,
      can_edit_production: true,
      can_read_batches: true,
      can_read_inventory: true,
      can_view_reports: true,
    },
  },
];

export const DEFAULT_POSITIONS = [
  'Farm Manager',
  'Assistant Farm Manager',
  'Supervisor',
  'Poultry Attendant',
  'Brooder Attendant',
  'Storekeeper',
  'Accountant',
  'Administrative Officer',
  'Veterinary Officer',
];
