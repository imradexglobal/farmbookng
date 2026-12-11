import type { PermissionMap } from './permissions';

export type UserRole = 'owner' | 'admin' | 'manager' | 'staff' | 'accountant';

export interface TenantFarm {
  tenantId: string;
  farmName: string;
  farmCode: string;
  ownerUid: string;
  status: 'active' | 'suspended';
  schemaVersion: number;
  createdAt: string;
  updatedAt?: string;
}

export interface FarmMembership {
  uid: string;
  tenantId: string;
  email: string;
  username?: string;
  staffId?: number | null;
  staffProfileId?: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  inviteStatus?: 'pending' | 'accepted' | 'revoked';
  emailChangeRequest?: { requestedEmail: string; requestedBy: string; requestedAt?: unknown };
  permissions?: PermissionMap;
  assignedUnitIds?: string[];
  authorizedUnits?: string[];
  hasAllUnitsAccess?: boolean;
  invitedAt?: unknown;
  acceptedAt?: unknown;
  lastSeenAt?: unknown;
  roleUpdatedAt?: unknown;
  createdAt?: string;
  farmName?: string;
  farmCode?: string;
  farmStatus?: 'active' | 'suspended';
}

export interface FarmInvite {
  id: string;
  tenantId: string;
  farmName: string;
  email: string;
  username?: string;
  staffId?: number | null;
  staffProfileId?: string;
  displayName: string;
  role: UserRole;
  permissions: PermissionMap;
  assignedUnitIds: string[];
  authorizedUnits: string[];
  hasAllUnitsAccess: boolean;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByEmail: string;
  invitedAt?: unknown;
  acceptedAt?: unknown;
}

export interface GlobalUserIdentity {
  uid: string;
  email: string;
  displayName?: string;
  username?: string;
  defaultTenantId?: string;
  emailChangeRequest?: { requestedEmail: string; requestedBy: string; requestedAt?: unknown };
  lastSeenAt?: unknown;
  createdAt?: string;
}

export interface UserProfile {
  uid: string;
  tenantId: string;
  email: string;
  lastSeenAt?: unknown;
  username?: string;
  staffId?: number | null;
  staffProfileId?: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  inviteStatus?: 'pending' | 'accepted' | 'revoked';
  emailChangeRequest?: { requestedEmail: string; requestedBy: string; requestedAt?: unknown };
  permissions?: PermissionMap;
  assignedUnitIds?: string[];
  authorizedUnits?: string[];
  hasAllUnitsAccess?: boolean;
}

export interface Batch {
  id: string;
  registrationId: number;
  batchId: string;
  receivedDate: string; // YYYY-MM-DD
  ageAtArrival: number; // days
  arrivalWeight: number;
  quantityReceived: number;
  breed: string;
  birdType: string;
  active: boolean;
  farmId: number | null;
  unitId?: string;
  buildingName: string;
  hatchery: string;
  closedDate?: string;
  closedBy?: string;
  closureReason?: string;
}

export interface EggCollection {
  collectionId: string;
  label: string; // e.g. Morning, Afternoon, Evening
  collectionTime: string; // HH:mm
  cratesProduced: number;
  piecesProduced: number;
  crackedProduced: number;
  damagedProduced: number;
  eggWeight: number | null;
  recordedBy?: string;
  recordedByUid?: string;
  recordedAt?: string;
}

export interface EggProduction {
  eggId?: number;
  cratesProduced: number;
  piecesProduced: number;
  crackedProduced: number;
  /** Optional for backward compatibility: undefined = historical record before damaged tracking */
  damagedProduced?: number | null;
  eggWeight: number | null;
}

export interface FeedUsageItem {
  feedId?: number;
  productUniqueId: string;
  bagUsed: number;
  kilogramsUsed: number;
}

export interface MedicationUsageItem {
  medicationId?: number;
  productUniqueId: string;
  category: string;
  qtyUsed: number;
  unit: string;
}

export interface MortalityLogEntry {
  entryId: string;
  eventType: 'mortality' | 'culled' | 'lab' | 'sold';
  count: number;
  period: string;
  reason: string;
  note: string;
  recordedBy?: string;
  recordedAt?: string;
}

export interface BodyWeightSample {
  sampleId: string;
  birdsWeighed: number;
  basketWeightG: number;
  totalWeightG: number;
  netWeightG: number;
  avgWeightG: number;
}

export interface DailyRecord {
  id: string;
  dailyRecordId: number;
  batchId: string;
  unitId?: string;
  unitName?: string;
  recordDate: string; // YYYY-MM-DD
  reconciliation: number;
  /** Optional physical bird count from a manual head count; zero means not counted. */
  actualFlockCount?: number;
  mortality: number;
  culled: number;
  sold: number;
  lab: number;
  waterIntakeLiters: number;
  temperatureC: number;
  humidity: number;
  bodyWeightG: number | null;
  dayLengthMin: number;
  notes: string;
  eggProduction: EggProduction | null;
  eggCollections?: EggCollection[];
  mortalityLogs?: MortalityLogEntry[];
  bodyWeightSamples?: BodyWeightSample[];
  bodyWeightUnit?: 'kg' | 'g';
  feedUsage: FeedUsageItem[];
  medicationUsage: MedicationUsageItem[];
  approvalStatus?: 'pending' | 'approved';
  approvedBy?: string;
  approvedAt?: string;
  recordedBy?: string;
  recordedByUid?: string;
}

export interface TargetProduction {
  id: string;
  week: number;
  hdp: number; // decimal e.g. 0.92
  cdp: number;
  feedIntakeMin: number;
  feedIntakeMax: number;
  bodyWeightMin: number;
  bodyWeightMax: number;
  eggWeight: number;
  fccrEgg: number;
  fcrWeight: number;
  mortalityTarget: number;
}

export interface Product {
  id: string;
  productId: number;
  productName: string;
  category: string;
  standardCost: number;
  listPrice: number;
  reorderLevel: number;
  targetLevel: number;
  description: string;
}

export interface CustomerVendor {
  id: string;
  customerId: number;
  companyName: string;
  contactPerson: string;
  businessPhone: string;
  homePhone: string;
  address: string;
  city: string;
  notes: string;
  openingBalance: number;
  partyType?: 'customer' | 'supplier' | 'both';
}

export type StockMovementType = 'purchase' | 'sale' | 'usage' | 'return' | 'adjustment' | 'waste' | 'reversal';

export interface StockMovement {
  id: string;
  productId: number | null;
  productName: string;
  quantity: number;
  unit: string;
  movementType: StockMovementType;
  referenceId: string;
  unitCost: number;
  movementDate: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
  sourceOrderId?: string;
  sourceItemIndex?: number;
  reversalOf?: string;
}

export interface FeedStockAdjustment {
  id: string;
  productUniqueId: string;
  productName: string;
  adjustmentDate: string;
  direction: 'in' | 'out';
  quantity: number;
  unitCost: number;
  referenceId: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
}

export interface OrderItem {
  detailsId?: number;
  productName: string;
  productUniqueId: string;
  category: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  totalPrice: number;
}

export type OrderType = 'Sale' | 'Purchase' | 'Return' | 'Other';

export interface Order {
  id: string;
  purchaseId: number;
  recordDate: string;
  orderType: OrderType;
  customerId: number | null;
  /** Optional metadata added without changing historical transaction records. */
  partyType?: 'customer' | 'supplier';
  status?: 'Draft' | 'Posted' | 'Partially Paid' | 'Paid' | 'Cancelled';
  dueDate?: string | null;
  deliveredBy: string;
  invoiceId: string;
  notes: string;
  totalAmount: number;
  items: OrderItem[];
  /** Deterministic audit-event IDs created when this order was first posted. */
  stockMovementIds?: string[];
  returnOfInvoiceId?: string;
}

export interface Payment {
  id: string;
  paymentId: number;
  customerId: number | null;
  paymentDate: string;
  amountPaid: number;
  paymentChannel: 'Bank' | 'Cash' | string;
  paymentType?: 'receipt' | 'refund';
  purchaseId: number | null;
  allocations?: Array<{ invoiceId: string; amount: number }>;
  partyType?: 'customer' | 'supplier';
}

export interface StaffMember {
  id: string;
  staffId: number;
  employeeNumber?: string;
  photoBase64?: string;
  surname: string;
  firstName: string;
  otherName: string;
  gender: string;
  maritalStatus: string;
  phone: string;
  mobile: string;
  email?: string;
  address: string;
  dateOfBirth: string | null;
  department?: string;
  assignedUnit?: string;
  assignedUnitIds?: string[];
  hasAllUnitsAccess?: boolean;
  assignmentStartDate?: string;
  assignmentStatus?: 'Active' | 'Inactive';
  assignmentHistory?: Array<{
    unitIds: string[];
    unitNames: string[];
    startDate: string;
    endDate?: string;
    changedBy: string;
    changedAt: string;
  }>;
  positionName?: string;
  employmentDate?: string | null;
  employmentStatus?: string;
  statusId: number | null;
  authUid?: string | null;
  username?: string | null;
  accountActive?: boolean;
  accountRole?: UserRole;
  emailChangeRequest?: { requestedEmail: string; requestedBy: string; requestedAt?: unknown };
  inviteStatus?: 'pending' | 'accepted' | 'revoked';
  bank: { bankName: string; accountNumber: string; accountName: string } | null;
  contract: {
    startDate: string | null;
    endDate: string | null;
    positionId: number | null;
    contractTypeId: number | null;
    salary: number;
    remark: string;
  } | null;
  guarantor: {
    surname: string;
    firstName: string;
    otherName: string;
    phone: string;
    relationship: string;
    address: string;
  } | null;
  nextOfKin: {
    surname: string;
    firstName: string;
    otherName: string;
    phone: string;
    relationship: string;
    address: string;
  } | null;
}

export interface LookupItem {
  id: number;
  name: string;
  description?: string;
  [key: string]: unknown;
}

export interface FarmExpense {
  id: string;
  expenseId: number;
  expenseDate: string; // YYYY-MM-DD
  category: string;
  description: string;
  amount: number;
  paymentChannel: string;
  batchId?: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface FarmSummaries {
  updatedAt: string;
  counts: {
    batches: number;
    dailyRecords: number;
    orders: number;
    payments: number;
    customers: number;
    expenses?: number;
  };
  batchBalances: Record<
    string,
    {
      closingBalance: number;
      totalMortality: number;
      totalCulled: number;
      totalSold: number;
      totalLab: number;
      totalReconciliation: number;
      latestRecordDate: string;
    }
  >;
  eggStoreByPen: Record<string, { producedEggs: number; soldEggs: number; balanceEggs: number }>;
  feedLots: Record<
    string,
    {
      productName?: string;
      purchased: number;
      used: number;
      balance: number;
      adjustments?: number;
      unitCost?: number;
      purchasedCost?: number;
      usedCost?: number;
      stockValue?: number;
    }
  >;
  medLots: Record<
    string,
    {
      productName?: string;
      category: string;
      purchased: number;
      used: number;
      balance: number;
      unitCost?: number;
      purchasedCost?: number;
      usedCost?: number;
      stockValue?: number;
    }
  >;
  customerBalances: Record<string, { totalPurchased: number; totalPaid: number; netBalance: number }>;
  batchFinancials?: Record<
    string,
    {
      feedCost: number;
      medCost: number;
      operatingExpenses: number;
    }
  >;
  financeTotals?: {
    totalSales: number;
    totalPurchases: number;
    totalExpenses: number;
    totalPaymentsReceived: number;
    totalPaymentsMade?: number;
    bankInflow: number;
    cashInflow: number;
    bankOutflow?: number;
    cashOutflow?: number;
  };
}
