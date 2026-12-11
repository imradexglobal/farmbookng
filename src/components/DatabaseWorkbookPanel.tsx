import { userFriendlyError } from '../utils/userFriendlyError';
import { useEffect, useMemo, useState } from 'react';
import { Database, Download, FileUp } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { getFarmConfigBundle } from '../services/farmConfigService';
import {
  getAllDailyRecords,
  getAllExpenses,
  getAllFarmConfigDocs,
  getAllFeedStockAdjustments,
  getAllLookupDocs,
  getAllOrders,
  getAllPayments,
  getAllStockMovements,
  getAllSummariesDocs,
  getBatches,
  getCustomersVendors,
  getProducts,
  getStaff,
  getTargetProduction,
  importStockMovement,
  rebuildFarmSummaries,
  saveBatch,
  saveCustomerVendor,
  saveDailyRecord,
  saveExpense,
  saveFarmConfigDoc,
  saveFeedStockAdjustment,
  saveLookupDoc,
  saveOrder,
  savePayment,
  saveProduct,
  saveStaff,
  saveSummaryDoc,
  saveTargetProduction,
} from '../services/firestoreService';
import type {
  Batch,
  CustomerVendor,
  FarmExpense,
  FeedStockAdjustment,
  LookupItem,
  Order,
  OrderItem,
  Payment,
  Product,
  StaffMember,
  StockMovement,
  TargetProduction,
} from '../types/farm';
import type { FarmUnit } from '../types/farmConfig';
import { formatTransactionReference } from '../utils/transactionValidation';
import {
  batchDocumentId,
  booleanValue,
  computeWorkbookCounts,
  dateValue,
  jsonValue,
  makeDatabase,
  normalizeDaily,
  normalizePartyType,
  normalizePaymentType,
  numeric,
  optionalNumeric,
  readDatabase,
  resolveBatchAndDailyUnits,
  sequence,
  SHEET_NAMES,
  text,
  validateWorkbookBeforeImport,
  type FarmWorkbookData,
  type RawDocRecord,
  type SheetName,
  type SheetRows,
} from '../utils/sqliteWorkbook';

function initialCounts(): Record<SheetName, { add: number; update: number }> {
  return {
    Batches: { add: 0, update: 0 },
    DailyRecords: { add: 0, update: 0 },
    Products: { add: 0, update: 0 },
    CustomersVendors: { add: 0, update: 0 },
    Orders: { add: 0, update: 0 },
    Payments: { add: 0, update: 0 },
    Expenses: { add: 0, update: 0 },
    FeedStockAdjustments: { add: 0, update: 0 },
    StockMovements: { add: 0, update: 0 },
    TargetProduction: { add: 0, update: 0 },
    Staff: { add: 0, update: 0 },
    Lookups: { add: 0, update: 0 },
    FarmConfig: { add: 0, update: 0 },
    Summaries: { add: 0, update: 0 },
    Images: { add: 0, update: 0 },
  };
}

function downloadDb(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: 'application/vnd.sqlite3' })
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DatabaseWorkbookPanel() {
  const { profile, activeTenantId, hasPerm, isAdmin } = useAuth();
  const canImportDatabase = isAdmin || hasPerm('can_manage_database_imports');
  const { farmConfig, lookups: contextLookups, refreshSummariesAndRecent } = useFarmData();
  const [preview, setPreview] = useState<SheetRows | null>(null);
  const [fileName, setFileName] = useState('');
  const [counts, setCounts] = useState<Record<SheetName, { add: number; update: number }>>(initialCounts);
  const [busy, setBusy] = useState(false);
  const [importProgress, setImportProgress] = useState<{ phase: string; current: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setPreview(null);
    setFileName('');
    setCounts(initialCounts());
    setImportProgress(null);
    setError('');
    setMessage('');
  }, [activeTenantId]);

  const totalRows = useMemo(
    () => (preview ? SHEET_NAMES.reduce((sum, sheet) => sum + preview[sheet].length, 0) : 0),
    [preview]
  );

  async function loadCurrentData(): Promise<FarmWorkbookData> {
    const [
      batches,
      daily,
      products,
      customers,
      orders,
      payments,
      expenses,
      adjustments,
      stockMovements,
      targetProduction,
      staff,
      lookupsDocs,
      farmConfigDocs,
      summariesDocs,
    ] = await Promise.all([
      getBatches(),
      getAllDailyRecords(),
      getProducts(),
      getCustomersVendors(),
      getAllOrders(),
      getAllPayments(),
      getAllExpenses(),
      getAllFeedStockAdjustments(),
      getAllStockMovements().catch(() => [] as StockMovement[]),
      getTargetProduction().catch(() => [] as TargetProduction[]),
      getStaff().catch(() => [] as StaffMember[]),
      getAllLookupDocs().catch(() => [] as RawDocRecord[]),
      getAllFarmConfigDocs().catch(() => [] as RawDocRecord[]),
      getAllSummariesDocs().catch(() => [] as RawDocRecord[]),
    ]);

    const effectiveLookupsMap: Record<string, LookupItem[]> = { ...contextLookups };
    lookupsDocs.forEach((doc) => {
      if (Array.isArray(doc.items)) {
        effectiveLookupsMap[doc.id] = doc.items as LookupItem[];
      }
    });

    const bundle =
      farmConfig ??
      (await getFarmConfigBundle(effectiveLookupsMap, activeTenantId ?? undefined).catch(() => null));

    const mergedConfigMap = new Map<string, RawDocRecord>(
      farmConfigDocs.map((doc) => [doc.id, doc])
    );
    if (bundle) {
      if (!mergedConfigMap.has('info')) {
        mergedConfigMap.set('info', { id: 'info', ...bundle.info });
      }
      if (!mergedConfigMap.has('settings')) {
        mergedConfigMap.set('settings', { id: 'settings', ...bundle.settings });
      }
      if (!mergedConfigMap.has('structure')) {
        mergedConfigMap.set('structure', { id: 'structure', items: bundle.structure });
      }
      if (!mergedConfigMap.has('sections')) {
        mergedConfigMap.set('sections', { id: 'sections', ...bundle.sections });
      }
    }

    return {
      batches,
      daily,
      products,
      customers,
      orders,
      payments,
      expenses,
      adjustments,
      stockMovements,
      targetProduction,
      staff,
      lookups: lookupsDocs,
      farmConfig: Array.from(mergedConfigMap.values()),
      summaries: summariesDocs,
    };
  }

  async function downloadTemplate() {
    setBusy(true);
    setError('');
    setMessage('Creating SQLite template…');
    try {
      downloadDb(await makeDatabase(), 'FarmBook_Database_Template.db');
      setMessage('Blank relational database template downloaded for all farm and coop collections.');
    } catch (err) {
      setError(userFriendlyError(err, 'create SQLite template'));
      setMessage('');
    } finally {
      setBusy(false);
    }
  }

  async function downloadExisting() {
    setBusy(true);
    setError('');
    setMessage('Downloading all farm and coop records…');
    try {
      const data = await loadCurrentData();
      downloadDb(await makeDatabase(data), `FarmBook_Database_Export_${new Date().toISOString().slice(0, 10)}.db`);
      setMessage('Full farm and coop data exported (including configuration, lookups, targets, staff, inventory movements, and images).');
    } catch (err) {
      setError(userFriendlyError(err, 'export farm data'));
      setMessage('');
    } finally {
      setBusy(false);
    }
  }

  async function selectWorkbook(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('Reading database and comparing existing records…');
    setPreview(null);
    setFileName(file.name);
    try {
      const parsed = await readDatabase(await file.arrayBuffer());
      const data = await loadCurrentData();
      const nextCounts = computeWorkbookCounts(parsed, data);
      setCounts(nextCounts);
      setPreview(parsed);
      const added = Object.values(nextCounts).reduce((sum, item) => sum + item.add, 0);
      const updated = Object.values(nextCounts).reduce((sum, item) => sum + item.update, 0);
      setMessage(`${added} new rows and ${updated} updates detected.`);
    } catch (err) {
      setError(userFriendlyError(err, 'read this database'));
      setMessage('');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  }

  async function importWorkbook() {
    if (!preview || !profile) return;
    if (!canImportDatabase) {
      setError('Database import permission is required.');
      return;
    }
    if (preview.FeedStockAdjustments.length > 0 && typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Connect to the internet before importing feed stock adjustments so the live inventory summary is updated with the adjustment.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('Preparing import…');
    setImportProgress({ phase: 'Loading and validating records', current: 0, total: 0 });
    try {
      const current = await loadCurrentData();
      validateWorkbookBeforeImport(preview, current);

      const rowTotal = SHEET_NAMES.reduce((sum, sheet) => sum + preview[sheet].length, 0);
      let processedRows = 0;
      setImportProgress({ phase: 'Importing records', current: 0, total: rowTotal });
      const advance = (phase: string) => {
        processedRows += 1;
        setImportProgress({ phase, current: processedRows, total: rowTotal });
      };

      let effectiveStructure: FarmUnit[] | undefined = farmConfig?.structure;
      let effectiveEggsPerCrate = farmConfig?.settings.eggsPerCrate || 30;
      const currentConfigs = current.farmConfig ?? [];
      const currentConfigIds = new Set(currentConfigs.map((c) => c.id));
      let importedFarmInfoDoc = false;

      for (const [index, row] of preview.FarmConfig.entries()) {
        const docId = text(row.id, `FarmConfig row ${index + 2} id`, true);
        const exists = currentConfigIds.has(docId);
        await saveFarmConfigDoc(docId, row, profile.email, profile.role, !exists);
        currentConfigIds.add(docId);
        if (docId === 'structure' && Array.isArray(row.items)) {
          effectiveStructure = row.items as FarmUnit[];
        }
        if (docId === 'settings' && Number(row.eggsPerCrate) > 0) {
          effectiveEggsPerCrate = Number(row.eggsPerCrate);
        }
        if (docId === 'info') {
          importedFarmInfoDoc = true;
        }
        advance('Saving coop and farm configuration');
      }

      const currentLookups = current.lookups ?? [];
      const currentLookupIds = new Set(currentLookups.map((l) => l.id));
      for (const [index, row] of preview.Lookups.entries()) {
        const docId = text(row.id, `Lookups row ${index + 2} id`, true);
        const exists = currentLookupIds.has(docId);
        await saveLookupDoc(docId, row, profile.email, profile.role, !exists);
        currentLookupIds.add(docId);
        advance('Saving lookups and dropdown options');
      }

      const currentTargets = current.targetProduction ?? [];
      for (const [index, row] of preview.TargetProduction.entries()) {
        const prefix = `TargetProduction row ${index + 2}`;
        const rawId = text(row.id, `${prefix} id`);
        const week = numeric(row.week, `${prefix} week`);
        const existing = currentTargets.find((t) => (Boolean(rawId) && t.id === rawId) || t.week === week);
        const docId = existing?.id || rawId || `week_${week}`;
        const target: TargetProduction = {
          id: docId,
          week,
          hdp: numeric(row.hdp, `${prefix} hdp`),
          cdp: numeric(row.cdp, `${prefix} cdp`),
          feedIntakeMin: numeric(row.feedIntakeMin, `${prefix} feedIntakeMin`),
          feedIntakeMax: numeric(row.feedIntakeMax, `${prefix} feedIntakeMax`),
          bodyWeightMin: numeric(row.bodyWeightMin, `${prefix} bodyWeightMin`),
          bodyWeightMax: numeric(row.bodyWeightMax, `${prefix} bodyWeightMax`),
          eggWeight: numeric(row.eggWeight, `${prefix} eggWeight`),
          fccrEgg: numeric(row.fccrEgg, `${prefix} fccrEgg`),
          fcrWeight: numeric(row.fcrWeight, `${prefix} fcrWeight`),
          mortalityTarget: numeric(row.mortalityTarget, `${prefix} mortalityTarget`),
        };
        await saveTargetProduction(target, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, target);
        else currentTargets.push(target);
        advance('Saving production targets');
      }

      const importedBatches = new Map(current.batches.map((batch) => [batch.batchId, batch]));
      const usedRegs = new Set(current.batches.map((batch) => batch.registrationId));
      for (const [index, row] of preview.Batches.entries()) {
        const identity = batchDocumentId(row, index + 2, usedRegs);
        const rowId = text(row.id, 'batch id');
        const existing = current.batches.find(
          (batch) => batch.batchId === identity.batchId || (Boolean(rowId) && batch.id === rowId)
        );
        const resolvedUnitId = resolveBatchAndDailyUnits(
          identity.buildingName,
          text(row.unitId, 'unitId') || existing?.unitId,
          effectiveStructure
        );
        const record: Omit<Batch, 'id'> = {
          registrationId: identity.registrationId,
          batchId: identity.batchId,
          receivedDate: identity.receivedDate,
          ageAtArrival: numeric(row.ageAtArrival, `Batches row ${index + 2} ageAtArrival`),
          arrivalWeight: numeric(row.arrivalWeight, `Batches row ${index + 2} arrivalWeight`),
          quantityReceived: numeric(row.quantityReceived, `Batches row ${index + 2} quantityReceived`),
          breed: text(row.breed, `Batches row ${index + 2} breed`, true),
          birdType: text(row.birdType, `Batches row ${index + 2} birdType`, true),
          active: booleanValue(row.active, `Batches row ${index + 2} active`),
          farmId: optionalNumeric(row.farmId, `Batches row ${index + 2} farmId`),
          ...(resolvedUnitId ? { unitId: resolvedUnitId } : {}),
          buildingName: identity.buildingName,
          hatchery: text(row.hatchery, 'hatchery'),
          closedDate: dateValue(row.closedDate, 'closedDate', false) || undefined,
          closedBy: text(row.closedBy, 'closedBy') || undefined,
          closureReason: text(row.closureReason, 'closureReason') || undefined,
        };
        await saveBatch(record, profile.email, profile.role);
        if (!existing) {
          current.batches.push({ ...record, id: identity.batchId });
          usedRegs.add(identity.registrationId);
        } else {
          Object.assign(existing, { ...record, id: identity.batchId });
        }
        importedBatches.set(identity.batchId, { ...record, id: identity.batchId });
        advance('Saving batches');
      }

      let productSerial = sequence(current.products, (row) => row.productId);
      for (const [index, row] of preview.Products.entries()) {
        const productId = numeric(row.productId, `Products row ${index + 2} productId`) || productSerial++;
        const rowId = text(row.id, 'product id');
        const existing = current.products.find(
          (item) => (Boolean(rowId) && item.id === rowId) || item.productId === productId
        );
        const product: Omit<Product, 'id'> = {
          productId,
          productName: text(row.productName, `Products row ${index + 2} productName`, true),
          category: text(row.category, 'category', true),
          standardCost: numeric(row.standardCost, 'standardCost'),
          listPrice: numeric(row.listPrice, 'listPrice'),
          reorderLevel: numeric(row.reorderLevel, 'reorderLevel'),
          targetLevel: numeric(row.targetLevel, 'targetLevel'),
          description: text(row.description, 'description'),
        };
        const docId = existing?.id || rowId || String(productId);
        await saveProduct(product, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...product, id: docId });
        else current.products.push({ ...product, id: docId });
        advance('Saving products');
      }

      let customerSerial = sequence(current.customers, (row) => row.customerId);
      for (const [index, row] of preview.CustomersVendors.entries()) {
        const customerId = numeric(row.customerId, `CustomersVendors row ${index + 2} customerId`) || customerSerial++;
        const rowId = text(row.id, 'customer id');
        const existing = current.customers.find(
          (item) => (Boolean(rowId) && item.id === rowId) || item.customerId === customerId
        );
        const rawPartyType = text(row.partyType, 'partyType');
        const partyType = rawPartyType ? (rawPartyType as CustomerVendor['partyType']) : undefined;
        const customer: Omit<CustomerVendor, 'id'> = {
          customerId,
          companyName: text(row.companyName, `CustomersVendors row ${index + 2} companyName`, true),
          contactPerson: text(row.contactPerson, 'contactPerson'),
          businessPhone: text(row.businessPhone, 'businessPhone'),
          homePhone: text(row.homePhone, 'homePhone'),
          address: text(row.address, 'address'),
          city: text(row.city, 'city'),
          notes: text(row.notes, 'notes'),
          openingBalance: numeric(row.openingBalance, 'openingBalance'),
          ...(partyType ? { partyType } : {}),
        };
        const docId = existing?.id || rowId || String(customerId);
        await saveCustomerVendor(customer, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...customer, id: docId });
        else current.customers.push({ ...customer, id: docId });
        advance('Saving customers and vendors');
      }

      const customerIdSet = new Set(current.customers.map((c) => c.customerId));
      let orderSerial = sequence(current.orders, (row) => row.purchaseId);
      for (const [index, row] of preview.Orders.entries()) {
        const type = text(row.orderType, `Orders row ${index + 2} orderType`, true) as Order['orderType'];
        const purchaseId = numeric(row.purchaseId, `Orders row ${index + 2} purchaseId`) || orderSerial++;
        const rowId = text(row.id, 'order id');
        const invoiceIdInput = text(row.invoiceId, 'invoiceId');
        const existing = current.orders.find(
          (item) =>
            (Boolean(rowId) && item.id === rowId) ||
            item.purchaseId === purchaseId ||
            (Boolean(invoiceIdInput) && item.invoiceId === invoiceIdInput)
        );
        const docId = existing?.id || rowId || String(purchaseId);
        const rawItems = jsonValue<Record<string, unknown>[]>(row.items, `Orders row ${index + 2} items`, []);
        const items: OrderItem[] = rawItems.map((item, itemIndex) => ({
          ...(optionalNumeric(item.detailsId, 'detailsId') !== null ? { detailsId: Number(item.detailsId) } : {}),
          productName: text(item.productName, `Orders row ${index + 2} item ${itemIndex + 1} productName`, true),
          productUniqueId:
            text(item.productUniqueId, 'productUniqueId') ||
            `${text(item.productName, 'productName')}_${purchaseId}`,
          category: text(item.category, 'category', true),
          quantity: numeric(item.quantity, 'quantity'),
          unitPrice: numeric(item.unitPrice, 'unitPrice'),
          discount: numeric(item.discount, 'discount'),
          totalPrice: numeric(item.totalPrice, 'totalPrice'),
        }));
        const rawCustomerId = optionalNumeric(row.customerId, 'customerId');
        const customerId = rawCustomerId === 0 && !customerIdSet.has(0) ? null : rawCustomerId;
        const order: Omit<Order, 'id'> = {
          purchaseId,
          recordDate: dateValue(row.recordDate, 'recordDate'),
          orderType: type,
          customerId,
          partyType: normalizePartyType(row.partyType, 'partyType') ?? (type === 'Purchase' ? 'supplier' : 'customer'),
          status: (text(row.status, 'status') || 'Posted') as Order['status'],
          dueDate: dateValue(row.dueDate, 'dueDate', false) || null,
          deliveredBy: text(row.deliveredBy, 'deliveredBy'),
          invoiceId: invoiceIdInput || formatTransactionReference(type, purchaseId),
          notes: text(row.notes, 'notes'),
          totalAmount:
            numeric(row.totalAmount, 'totalAmount') || items.reduce((sum, item) => sum + item.totalPrice, 0),
          items,
          stockMovementIds: jsonValue(row.stockMovementIds, 'stockMovementIds', []),
          returnOfInvoiceId: text(row.returnOfInvoiceId, 'returnOfInvoiceId') || undefined,
        };
        await saveOrder(order, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...order, id: docId });
        else current.orders.push({ ...order, id: docId });
        advance('Saving orders');
      }

      // Post purchases before daily feed usage so each usage is costed from
      // its purchase lot instead of temporarily recording a zero unit cost.
      let dailySerial = sequence(current.daily, (row) => row.dailyRecordId);
      for (const [index, row] of preview.DailyRecords.entries()) {
        const data = normalizeDaily(row, index + 2);
        const existing = current.daily.find(
          (record) =>
            (Boolean(data.id) && record.id === data.id) ||
            (record.batchId === data.batchId && record.recordDate === data.recordDate)
        );
        const batch = importedBatches.get(data.batchId);
        if (!batch) {
          throw new Error(`DailyRecords row ${index + 2}: batch ${data.batchId} does not exist in current data or this workbook.`);
        }
        const docId =
          existing?.id || data.id || `import_${data.batchId.replace(/[^A-Za-z0-9_-]/g, '_')}_${data.recordDate}`;
        const { id: _id, dailyRecordId, ...fieldsWithoutId } = data;
        const resolvedUnitName = fieldsWithoutId.unitName || batch.buildingName;
        const resolvedUnitId = resolveBatchAndDailyUnits(
          resolvedUnitName,
          fieldsWithoutId.unitId || batch.unitId,
          effectiveStructure
        );
        const record = {
          ...fieldsWithoutId,
          ...(resolvedUnitId ? { unitId: resolvedUnitId } : {}),
          ...(resolvedUnitName ? { unitName: resolvedUnitName } : {}),
          dailyRecordId: dailyRecordId || existing?.dailyRecordId || dailySerial++,
        };
        await saveDailyRecord(record, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...record, id: docId });
        else current.daily.push({ ...record, id: docId });
        advance('Saving daily production');
      }

      let paymentSerial = sequence(current.payments, (row) => row.paymentId);
      for (const [index, row] of preview.Payments.entries()) {
        const paymentId = numeric(row.paymentId, `Payments row ${index + 2} paymentId`) || paymentSerial++;
        const rowId = text(row.id, 'payment id');
        const existing = current.payments.find(
          (item) => (Boolean(rowId) && item.id === rowId) || item.paymentId === paymentId
        );
        const docId = existing?.id || rowId || String(paymentId);
        const allocations = jsonValue<NonNullable<Payment['allocations']>>(row.allocations, 'allocations', []);
        const rawCustomerId = optionalNumeric(row.customerId, 'customerId');
        const customerId = rawCustomerId === 0 && !customerIdSet.has(0) ? null : rawCustomerId;
        const paymentType = normalizePaymentType(row.paymentType, `Payments row ${index + 2} paymentType`);
        const payment: Omit<Payment, 'id'> = {
          paymentId,
          customerId,
          paymentDate: dateValue(row.paymentDate, 'paymentDate'),
          amountPaid: numeric(row.amountPaid, 'amountPaid'),
          paymentChannel: text(row.paymentChannel, 'paymentChannel', true),
          ...(paymentType ? { paymentType } : {}),
          purchaseId: optionalNumeric(row.purchaseId, 'purchaseId'),
          allocations: allocations.length ? allocations : undefined,
          partyType: normalizePartyType(row.partyType, 'partyType') ?? 'customer',
        };
        await savePayment(payment, docId, profile.email, profile.role, !existing, {
          orders: current.orders,
          payments: current.payments.filter((item) => item.id !== existing?.id),
        });
        if (existing) Object.assign(existing, { ...payment, id: docId });
        else current.payments.push({ ...payment, id: docId });
        advance('Saving payments');
      }

      let expenseSerial = sequence(current.expenses, (row) => row.expenseId);
      for (const [index, row] of preview.Expenses.entries()) {
        const expenseId = numeric(row.expenseId, `Expenses row ${index + 2} expenseId`) || expenseSerial++;
        const rowId = text(row.id, 'expense id');
        const existing = current.expenses.find(
          (item) => (Boolean(rowId) && item.id === rowId) || item.expenseId === expenseId
        );
        const docId = existing?.id || rowId || String(expenseId);
        const expense: Omit<FarmExpense, 'id'> = {
          expenseId,
          expenseDate: dateValue(row.expenseDate, 'expenseDate'),
          category: text(row.category, 'category', true),
          description: text(row.description, 'description', true),
          amount: numeric(row.amount, 'amount'),
          paymentChannel: text(row.paymentChannel, 'paymentChannel', true),
          batchId: text(row.batchId, 'batchId') || null,
          recordedBy: text(row.recordedBy, 'recordedBy') || profile.displayName || profile.email,
          createdAt: text(row.createdAt, 'createdAt') || new Date().toISOString(),
        };
        await saveExpense(expense, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...expense, id: docId });
        else current.expenses.push({ ...expense, id: docId });
        advance('Saving expenses');
      }

      for (const [index, row] of preview.FeedStockAdjustments.entries()) {
        const docId = text(row.id, `FeedStockAdjustments row ${index + 2} id`, true);
        const existing = current.adjustments.find((item) => item.id === docId);
        const direction = text(row.direction, `FeedStockAdjustments row ${index + 2} direction`) as FeedStockAdjustment['direction'];
        const adjustment: Omit<FeedStockAdjustment, 'id'> = {
          productUniqueId: text(row.productUniqueId, 'productUniqueId', true),
          productName: text(row.productName, 'productName', true),
          adjustmentDate: dateValue(row.adjustmentDate, 'adjustmentDate'),
          direction,
          quantity: numeric(row.quantity, 'quantity'),
          unitCost: numeric(row.unitCost, 'unitCost'),
          referenceId: text(row.referenceId, 'referenceId'),
          notes: text(row.notes, 'notes'),
          recordedBy: text(row.recordedBy, 'recordedBy') || profile.displayName || profile.email,
          createdAt: text(row.createdAt, 'createdAt') || new Date().toISOString(),
        };
        await saveFeedStockAdjustment(adjustment, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...adjustment, id: docId });
        else current.adjustments.push({ ...adjustment, id: docId });
        advance('Applying feed stock adjustments');
      }

      const currentMovements = current.stockMovements ?? [];
      for (const [index, row] of preview.StockMovements.entries()) {
        const prefix = `StockMovements row ${index + 2}`;
        const docId = text(row.id, `${prefix} id`, true);
        const existing = currentMovements.find((item) => item.id === docId);
        // Existing stock movements are immutable to non-admin users in Firestore rules.
        if (!existing || isAdmin) {
          const movement: Omit<StockMovement, 'id'> = {
            productId: optionalNumeric(row.productId, `${prefix} productId`),
            productName: text(row.productName, `${prefix} productName`, true),
            quantity: numeric(row.quantity, `${prefix} quantity`),
            unit: text(row.unit, `${prefix} unit`, true),
            movementType: text(row.movementType, `${prefix} movementType`, true) as StockMovement['movementType'],
            referenceId: text(row.referenceId, `${prefix} referenceId`),
            unitCost: numeric(row.unitCost, `${prefix} unitCost`),
            movementDate: dateValue(row.movementDate, `${prefix} movementDate`),
            notes: text(row.notes, `${prefix} notes`),
            recordedBy: text(row.recordedBy, `${prefix} recordedBy`) || profile.displayName || profile.email,
            createdAt: text(row.createdAt, `${prefix} createdAt`) || new Date().toISOString(),
            ...(text(row.sourceOrderId, `${prefix} sourceOrderId`)
              ? { sourceOrderId: text(row.sourceOrderId, `${prefix} sourceOrderId`) }
              : {}),
            ...(optionalNumeric(row.sourceItemIndex, `${prefix} sourceItemIndex`) !== null
              ? { sourceItemIndex: Number(optionalNumeric(row.sourceItemIndex, `${prefix} sourceItemIndex`)) }
              : {}),
            ...(text(row.reversalOf, `${prefix} reversalOf`)
              ? { reversalOf: text(row.reversalOf, `${prefix} reversalOf`) }
              : {}),
          };
          await importStockMovement(movement, docId, profile.email, profile.role, !existing);
          if (existing) Object.assign(existing, { ...movement, id: docId });
          else currentMovements.push({ ...movement, id: docId });
        }
        advance('Saving stock movements');
      }

      const currentStaff = current.staff ?? [];
      const importedStaffIds = new Set<string>();
      let staffSerial = sequence(currentStaff, (s) => s.staffId);
      for (const [index, row] of preview.Staff.entries()) {
        const prefix = `Staff row ${index + 2}`;
        const rawId = text(row.id, `${prefix} id`);
        const parsedStaffId = numeric(row.staffId, `${prefix} staffId`);
        const existing = currentStaff.find(
          (item) => (Boolean(rawId) && item.id === rawId) || (parsedStaffId > 0 && item.staffId === parsedStaffId)
        );
        const staffId = parsedStaffId || existing?.staffId || staffSerial++;
        const docId = existing?.id || rawId || String(staffId);
        importedStaffIds.add(docId);

        const assignedUnit = text(row.assignedUnit, `${prefix} assignedUnit`) || undefined;
        const rawUnitIds = Array.isArray(row.assignedUnitIds) ? (row.assignedUnitIds as string[]) : undefined;
        const resolvedUnitId = !rawUnitIds?.length
          ? resolveBatchAndDailyUnits(assignedUnit, undefined, effectiveStructure)
          : undefined;
        const assignedUnitIds = rawUnitIds?.length ? rawUnitIds : resolvedUnitId ? [resolvedUnitId] : existing?.assignedUnitIds;

        const member: Omit<StaffMember, 'id'> = {
          staffId,
          employeeNumber: text(row.employeeNumber, `${prefix} employeeNumber`) || undefined,
          photoBase64: text(row.photoBase64, `${prefix} photoBase64`) || undefined,
          surname: text(row.surname, `${prefix} surname`, true),
          firstName: text(row.firstName, `${prefix} firstName`),
          otherName: text(row.otherName, `${prefix} otherName`),
          gender: text(row.gender, `${prefix} gender`),
          maritalStatus: text(row.maritalStatus, `${prefix} maritalStatus`),
          phone: text(row.phone, `${prefix} phone`),
          mobile: text(row.mobile, `${prefix} mobile`),
          email: text(row.email, `${prefix} email`) || undefined,
          address: text(row.address, `${prefix} address`),
          dateOfBirth: dateValue(row.dateOfBirth, `${prefix} dateOfBirth`, false) || null,
          department: text(row.department, `${prefix} department`) || undefined,
          assignedUnit,
          ...(assignedUnitIds?.length ? { assignedUnitIds } : {}),
          ...(typeof row.hasAllUnitsAccess === 'boolean' ? { hasAllUnitsAccess: row.hasAllUnitsAccess } : {}),
          ...(typeof row.assignmentStartDate === 'string' && row.assignmentStartDate ? { assignmentStartDate: row.assignmentStartDate } : {}),
          ...(row.assignmentStatus === 'Active' || row.assignmentStatus === 'Inactive' ? { assignmentStatus: row.assignmentStatus } : {}),
          ...(Array.isArray(row.assignmentHistory) ? { assignmentHistory: row.assignmentHistory as StaffMember['assignmentHistory'] } : {}),
          positionName: text(row.positionName, `${prefix} positionName`) || undefined,
          employmentDate: dateValue(row.employmentDate, `${prefix} employmentDate`, false) || null,
          employmentStatus: text(row.employmentStatus, `${prefix} employmentStatus`) || undefined,
          statusId: optionalNumeric(row.statusId, `${prefix} statusId`),
          // Preserve live Firebase Auth login linkage on existing staff profiles.
          authUid: existing ? (existing.authUid ?? null) : null,
          username: existing ? (existing.username ?? null) : null,
          accountActive: existing ? existing.accountActive : false,
          ...(existing?.accountRole ? { accountRole: existing.accountRole } : {}),
          ...(existing?.inviteStatus ? { inviteStatus: existing.inviteStatus } : {}),
          ...(existing?.emailChangeRequest ? { emailChangeRequest: existing.emailChangeRequest } : {}),
          bank: (row.bank && typeof row.bank === 'object' ? row.bank : null) as StaffMember['bank'],
          contract: (row.contract && typeof row.contract === 'object' ? row.contract : null) as StaffMember['contract'],
          guarantor: (row.guarantor && typeof row.guarantor === 'object' ? row.guarantor : null) as StaffMember['guarantor'],
          nextOfKin: (row.nextOfKin && typeof row.nextOfKin === 'object' ? row.nextOfKin : null) as StaffMember['nextOfKin'],
        };

        await saveStaff(member, docId, profile.email, profile.role, !existing);
        if (existing) Object.assign(existing, { ...member, id: docId });
        else currentStaff.push({ ...member, id: docId });
        advance('Saving staff directory');
      }

      for (const imgRow of preview.Images) {
        const collectionName = text(imgRow.collectionName, 'Images collectionName');
        const docId = text(imgRow.docId, 'Images docId');
        const fieldPath = text(imgRow.fieldPath, 'Images fieldPath');
        const dataUrl = text(imgRow.dataUrl, 'Images dataUrl');
        if (dataUrl) {
          if (collectionName === 'farmConfig' && docId === 'info' && fieldPath === 'logoBase64' && !importedFarmInfoDoc) {
            await saveFarmConfigDoc('info', { logoBase64: dataUrl }, profile.email, profile.role, !currentConfigIds.has('info'));
          } else if (collectionName === 'staff' && fieldPath === 'photoBase64' && !importedStaffIds.has(docId)) {
            const targetStaff = currentStaff.find((s) => s.id === docId);
            if (targetStaff) {
              const { id: _sid, ...restStaff } = targetStaff;
              await saveStaff({ ...restStaff, photoBase64: dataUrl }, docId, profile.email, profile.role, false);
            }
          }
        }
        advance('Verifying embedded images');
      }

      for (const row of preview.Summaries) {
        const docId = text(row.id, 'Summaries id', true);
        if (docId !== 'farmTotals') {
          await saveSummaryDoc(docId, row);
        }
        advance('Finalizing summary records');
      }

      setImportProgress({ phase: 'Rebuilding farm summaries', current: rowTotal, total: rowTotal });
      await rebuildFarmSummaries({
        batches: current.batches,
        dailyRecords: current.daily,
        orders: current.orders,
        payments: current.payments,
        customers: current.customers,
        expenses: current.expenses,
        feedStockAdjustments: current.adjustments,
        eggsPerCrate: effectiveEggsPerCrate,
      });
      await refreshSummariesAndRecent();
      setMessage(`Import complete: processed ${rowTotal.toLocaleString()} rows across farm and coop tables. Existing IDs were updated; new rows were added.`);
      setPreview(null);
      setFileName('');
    } catch (err) {
      setError(userFriendlyError(err, 'import records'));
      setMessage('Import may be partial. Correct the issue and reimport; matching IDs will be updated.');
    } finally {
      setBusy(false);
      setImportProgress(null);
    }
  }

  if (!canImportDatabase) {
    return <div className="erp-banner-error">Database import and export permission is required.</div>;
  }

  return (
    <section className="erp-card space-y-4 p-3.5 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="shrink-0 rounded-xl bg-emerald-100 p-2 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 sm:p-2.5">
          <Database className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">SQLite Database File</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
            Download a full relational <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono text-xs">.db</code> template or complete farm &amp; coop backup covering every operational, configuration, staff, lookup, target, and image table.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
        <button type="button" disabled={busy} onClick={downloadTemplate} className="erp-btn-secondary !h-9 justify-center text-xs sm:!h-auto sm:text-sm">
          <Download className="h-4 w-4" /> Template .db
        </button>
        <button type="button" disabled={busy} onClick={downloadExisting} className="erp-btn-secondary !h-9 justify-center text-xs sm:!h-auto sm:text-sm">
          <Database className="h-4 w-4" /> Export .db
        </button>
        <label className={`erp-btn-primary col-span-2 !h-9 cursor-pointer justify-center text-xs sm:!h-auto sm:text-sm ${busy ? 'pointer-events-none opacity-50' : ''}`}>
          <FileUp className="h-4 w-4" /> Choose .db file
          <input type="file" accept=".db,application/vnd.sqlite3,application/octet-stream" onChange={selectWorkbook} disabled={busy} className="sr-only" />
        </label>
      </div>

      {fileName && <p className="text-xs font-mono text-slate-600 dark:text-slate-400">Selected: {fileName}</p>}

      {importProgress && (
        <div className="space-y-1.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-emerald-900 dark:text-emerald-200">{importProgress.phase}</span>
            <span className="tabular-nums font-mono text-emerald-800 dark:text-emerald-300">
              {importProgress.total ? `${importProgress.current.toLocaleString()} / ${importProgress.total.toLocaleString()}` : '…'}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-emerald-200/70 dark:bg-emerald-950/60">
            <div
              className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400 transition-[width] duration-200"
              style={{ width: `${importProgress.total ? Math.min(100, Math.round((importProgress.current / importProgress.total) * 100)) : 12}%` }}
            />
          </div>
        </div>
      )}

      {preview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-2.5">
            {SHEET_NAMES.map((sheet) => (
              <div key={sheet} className="erp-card-muted p-2.5">
                <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">{sheet}</p>
                <p className="mt-1 text-xs font-semibold tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400">+{counts[sheet].add}</span>
                  <span className="text-slate-400 dark:text-slate-500"> · </span>
                  <span className="text-sky-700 dark:text-sky-400">{counts[sheet].update} update</span>
                </p>
              </div>
            ))}
          </div>
          <button type="button" disabled={busy || totalRows === 0} onClick={importWorkbook} className="erp-btn-primary w-full justify-center !h-9 text-xs sm:w-auto sm:!h-auto sm:text-sm">
            <FileUp className="h-4 w-4" /> {busy ? 'Importing…' : `Import ${totalRows.toLocaleString()} records`}
          </button>
        </div>
      )}

      {error && <p role="alert" className="erp-banner-error">{error}</p>}
      {message && <p role="status" className="erp-banner-info">{message}</p>}

      <details className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/[0.06]">
        <summary className="cursor-pointer px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 select-none sm:px-4 sm:py-3 sm:text-sm">
          Instructions — preparing and importing a Farm Book database
        </summary>
        <div className="space-y-4 border-t border-emerald-200/70 dark:border-emerald-500/20 px-3.5 py-3.5 text-xs text-slate-700 dark:text-slate-300 sm:px-4 sm:py-4 sm:text-sm">
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">Recommended workflow</h3>
            <ol className="mt-1.5 list-inside list-decimal space-y-1 text-xs sm:text-sm leading-relaxed">
              <li>Download the blank <code>.db</code> template for new records, or click <strong>Export .db</strong> to download every farm &amp; coop collection. Full <code>.db</code> backups downloaded with the CLI exporter are also 100% compatible.</li>
              <li>Open the file with a SQLite database editor. The file is a real SQLite database, not a renamed spreadsheet.</li>
              <li>Keep existing primary IDs and business IDs unchanged when editing. Add parent rows before related child rows.</li>
              <li>For a new parent that needs child rows (for example a daily record with egg collections), import the parent first, download existing data again to get its assigned ID, then add child rows using that ID.</li>
              <li>Save the database, choose it here, review the add/update counts across all tables, then start the import.</li>
              <li>Keep a downloaded backup before large edits. Omitting a main row does not delete it. For an included parent, its child rows are synchronized from the file, so include every child row you want to keep.</li>
            </ol>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">Tables and relationships</h3>
            <div className="mt-2 divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface)] md:hidden">
              {[
                ['FarmConfig', 'id (info, settings, structure, sections)', 'Coop layout (pens, houses, brooders, stores, capacities), farm info, logo & settings'],
                ['Lookups', 'id', 'Buildings, feed types, medication categories, position templates & dropdown lists'],
                ['TargetProduction', 'id · week', 'Weekly breed target benchmarks (HDP, CDP, feed intake, body weight, FCR, mortality)'],
                ['Batches', 'id · batchId', 'Flocks & coop unit assignment · DailyRecords.batchId → Batches.batchId'],
                ['DailyRecords', 'id', 'DailyEggProduction, EggCollections, MortalityLogs, BodyWeightSamples, FeedUsage, MedicationUsage → DailyRecords.id'],
                ['Products', 'id · productId', 'Product catalog'],
                ['CustomersVendors', 'id · customerId', 'Orders & Payments refer to customerId'],
                ['Orders', 'id · purchaseId', 'OrderItems & OrderStockMovements → Orders.id'],
                ['Payments', 'id · paymentId', 'PaymentAllocations → Payments.id'],
                ['Expenses', 'id · expenseId', 'batchId optionally refers to Batches.batchId'],
                ['FeedStockAdjustments', 'id · productUniqueId', 'Explicit inventory corrections separate from daily usage'],
                ['StockMovements', 'id', 'Inventory stock audit trail & manual adjustments'],
                ['Staff', 'id · staffId', 'HR profiles, coop unit assignments, bank/contract details (live Auth links preserved)'],
                ['Summaries', 'id (farmTotals)', 'Pre-aggregated totals (automatically rebuilt on completion)'],
                ['Images', 'id', 'Extracted logo & staff photo dataUrl + binary BLOB assets'],
              ].map(([tbl, key, link]) => (
                <div key={tbl} className="space-y-0.5 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{tbl}</span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{key}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{link}</p>
                </div>
              ))}
            </div>
            <div className="erp-table-wrap mt-2 hidden md:block">
              <table className="erp-table min-w-[650px] text-xs">
                <thead>
                  <tr>
                    <th>Main table</th>
                    <th>Key</th>
                    <th>Related tables and link</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">FarmConfig</td><td className="font-mono">id</td><td>Coop <code>structure</code> (pens, houses, brooders, capacities), <code>info</code> (farm logo), <code>settings</code>, and <code>sections</code></td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Lookups</td><td className="font-mono">id</td><td>Buildings, feed types, medication/product categories, position templates &amp; custom positions</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">TargetProduction</td><td className="font-mono">id · week</td><td>Weekly production targets (HDP, CDP, feed intake, body weight, FCR, mortality)</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Batches</td><td className="font-mono">id · batchId</td><td>DailyRecords.batchId → Batches.batchId (includes coop <code>unitId</code> &amp; <code>buildingName</code>)</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">DailyRecords</td><td className="font-mono">id</td><td>DailyEggProduction, EggCollections, MortalityLogs, BodyWeightSamples, FeedUsage, MedicationUsage → DailyRecords.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Products</td><td className="font-mono">id · productId</td><td>Product catalog</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">CustomersVendors</td><td className="font-mono">id · customerId</td><td>Orders.customerId and Payments.customerId refer to customerId</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Orders</td><td className="font-mono">id · purchaseId</td><td>OrderItems.orderId and OrderStockMovements.orderId → Orders.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Payments</td><td className="font-mono">id · paymentId</td><td>PaymentAllocations.paymentId → Payments.id</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Expenses</td><td className="font-mono">id · expenseId</td><td>batchId optionally refers to Batches.batchId</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">FeedStockAdjustments</td><td className="font-mono">id · productUniqueId</td><td>Explicit inventory corrections, separate from daily usage and purchase history</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">StockMovements</td><td className="font-mono">id</td><td>Order &amp; inventory stock movement audit ledger</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Staff</td><td className="font-mono">id · staffId</td><td>HR directory, assigned coop units, bank/contract details (live Auth account links preserved)</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Summaries</td><td className="font-mono">id</td><td>Aggregated farm totals (automatically recalculated on import completion)</td></tr>
                  <tr><td className="font-semibold text-slate-900 dark:text-slate-100">Images</td><td className="font-mono">id</td><td>Extracted farm logo &amp; staff photo <code>dataUrl</code> + binary <code>imageBlob</code></td></tr>
                </tbody>
              </table>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2 text-xs sm:text-sm leading-relaxed">
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">IDs and matching</h3>
              <ul className="mt-1.5 list-inside list-disc space-y-1">
                <li>Existing rows update by their Firestore <code>id</code> or stable business key. Daily records also match by <code>batchId + recordDate</code>.</li>
                <li>For new rows, leave supported numeric serial IDs blank to let the importer assign the next serial. New batches can leave <code>batchId</code> and <code>registrationId</code> blank if they have no daily rows in that import.</li>
                <li>For child rows, preserve the parent link ID exactly. For repeated child items the parent ID and row order identify each item.</li>
                <li>Feed stock adjustments are separate, signed by <code>direction</code> (<code>in</code> or <code>out</code>), and apply to a feed lot without rewriting its purchase or daily usage records. Their import requires an internet connection.</li>
                <li>Coop configuration (<code>FarmConfig</code> &amp; <code>Lookups</code>) imports first so batches, daily records, and summary calculations use your updated coop pens and crate settings.</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">Data rules and scope</h3>
              <ul className="mt-1.5 list-inside list-disc space-y-1">
                <li>Dates must be text in <code>YYYY-MM-DD</code> format.</li>
                <li>Numeric fields must contain numbers. Boolean fields such as <code>active</code> use 0/1 or true/false.</li>
                <li>The importer checks SQLite integrity, required core tables, and parent-child foreign keys before saving, and rebuilds farm summary totals on completion.</li>
                <li>All 14 farm &amp; coop collections plus embedded <code>Images</code> are included in both Template, Export, and Import. Live Firebase Auth login memberships/invites and immutable audit/sync logs stay protected by security rules.</li>
                <li>Older 8-table <code>.db</code> files remain supported for backward compatibility.</li>
              </ul>
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
