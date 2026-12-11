import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Box, Layers, PackageCheck, Pencil, Plus, Search, Trash2, Wheat, X } from 'lucide-react';
import { useFarmData } from '../contexts/FarmDataContext';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { deleteProduct, getStockMovements, saveProduct } from '../services/firestoreService';
import type { Product, StockMovement } from '../types/farm';
import { formatCrates, formatNaira } from '../utils/farmCalculations';
import { reconcileLinkedInventory } from '../utils/inventoryReconciliation';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';
import { userFriendlyError } from '../utils/userFriendlyError';

export function InventoryPage() {
  const { summaries, products, farmConfig, recentOrders, recentRecords, dataRevision, refreshSummariesAndRecent } = useFarmData();
  const { profile, hasPerm } = useAuth();
  const { confirm } = useDialog();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [feedLedgerSearch, setFeedLedgerSearch] = useState('');
  const [showZeroFeedBalances, setShowZeroFeedBalances] = useState(true);
  const [feedLedgerSort, setFeedLedgerSort] = useState<{
    key: 'id' | 'purchased' | 'used' | 'balance' | 'unitCost' | 'stockValue';
    direction: 'asc' | 'desc';
  }>({ key: 'id', direction: 'asc' });
  const [productModal, setProductModal] = useState<Product | null | false>(false);
  const [productForm, setProductForm] = useState({
    productName: '',
    category: '',
    standardCost: '0',
    listPrice: '0',
    reorderLevel: '0',
    targetLevel: '0',
    description: '',
  });
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState('');
  const [productNotice, setProductNotice] = useState('');
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(true);
  const [mobileSection, setMobileSection] = useState<'stock' | 'catalog' | 'movements'>('stock');
  const threshold = farmConfig?.settings.lowStockAlertThreshold ?? 10;

  useEffect(() => {
    let current = true;
    setMovementsLoading(true);
    getStockMovements(100)
      .then((movements) => {
        if (current) setStockMovements(movements);
      })
      .catch(() => {
        if (current) setStockMovements([]);
      })
      .finally(() => {
        if (current) setMovementsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [recentOrders, dataRevision]);

  const { feedLots, activeFeedLotCount, medLots, eggPens, totalFeedValue, totalMedValue, lowStockCount } = useMemo(() => {
    const mMap = summaries?.medLots ?? {};
    const eMap = summaries?.eggStoreByPen ?? {};

    // Keep cleared lots visible so the ledger can show purchased vs used.
    const fEntries = reconcileFeedLots(recentOrders, recentRecords, summaries?.feedLots).filter(
      (v) => Math.abs(v.balance) > 0.01 || v.purchased > 0 || v.used > 0
    );
    const mEntries = Object.entries(mMap)
      .filter(([, v]) => Math.abs(v.balance) > 0.01)
      .map(([id, v]) => ({ id, ...v }));

    const fVal = fEntries.reduce((s, l) => s + (l.stockValue ?? l.balance * (l.unitCost ?? 0)), 0);
    const mVal = mEntries.reduce((s, l) => s + (l.stockValue ?? l.balance * (l.unitCost ?? 0)), 0);
    const lowCount =
      fEntries.filter((l) => l.balance > 0.01 && l.balance <= threshold).length +
      mEntries.filter((l) => l.balance > 0.01 && l.balance <= threshold).length;

    return {
      feedLots: fEntries,
      activeFeedLotCount: fEntries.filter((l) => Math.abs(l.balance) > 0.01).length,
      medLots: mEntries,
      eggPens: Object.entries(eMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([pen, v]) => ({ pen, producedEggs: v.producedEggs, soldEggs: v.soldEggs, eggs: v.balanceEggs })),
      totalFeedValue: fVal,
      totalMedValue: mVal,
      lowStockCount: lowCount,
    };
  }, [summaries, threshold, recentOrders, recentRecords]);

  const visibleFeedLots = useMemo(
    () =>
      feedLots
        .filter((lot) => showZeroFeedBalances || Math.abs(lot.balance) > 0.01)
        .filter((lot) => lot.id.toLowerCase().includes(feedLedgerSearch.trim().toLowerCase()))
        .sort((a, b) => {
          const left = a[feedLedgerSort.key] ?? 0;
          const right = b[feedLedgerSort.key] ?? 0;
          const comparison = typeof left === 'string' ? left.localeCompare(String(right)) : Number(left) - Number(right);
          return feedLedgerSort.direction === 'asc' ? comparison : -comparison;
        }),
    [feedLots, showZeroFeedBalances, feedLedgerSearch, feedLedgerSort]
  );

  const sortFeedLedger = (key: typeof feedLedgerSort.key) =>
    setFeedLedgerSort((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));

  const productCategories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const filteredProducts = products
    .filter(
      (p) =>
        (!categoryFilter || p.category === categoryFilter) &&
        `${p.productName} ${p.category} ${p.description}`.toLowerCase().includes(search.trim().toLowerCase())
    )
    .sort((a, b) => a.productName.localeCompare(b.productName));

  const isProductInUse = (product: Product) => {
    const name = product.productName.trim().toLowerCase();
    const lotMatches = (id: string, lotName?: string) =>
      (lotName || '').trim().toLowerCase() === name || id.trim().toLowerCase().startsWith(`${name}_`);
    return (
      recentOrders.some((order) => order.items?.some((item) => item.productName.trim().toLowerCase() === name)) ||
      recentRecords.some(
        (record) =>
          record.feedUsage?.some((item) => lotMatches(item.productUniqueId, summaries?.feedLots[item.productUniqueId]?.productName)) ||
          record.medicationUsage?.some((item) => lotMatches(item.productUniqueId, summaries?.medLots[item.productUniqueId]?.productName))
      ) ||
      Object.entries(summaries?.feedLots ?? {}).some(([id, lot]) => lotMatches(id, lot.productName)) ||
      Object.entries(summaries?.medLots ?? {}).some(([id, lot]) => lotMatches(id, lot.productName)) ||
      stockMovements.some((movement) => movement.productName.trim().toLowerCase() === name)
    );
  };

  const openProductForm = (product?: Product) => {
    setProductError('');
    setProductNotice('');
    setProductModal(product ?? null);
    setProductForm(
      product
        ? {
            productName: product.productName,
            category: product.category,
            standardCost: String(product.standardCost),
            listPrice: String(product.listPrice),
            reorderLevel: String(product.reorderLevel),
            targetLevel: String(product.targetLevel),
            description: product.description || '',
          }
        : { productName: '', category: '', standardCost: '0', listPrice: '0', reorderLevel: '0', targetLevel: '0', description: '' }
    );
  };

  const submitProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile) return;
    const editing = productModal || null;
    if (editing && !hasPerm('can_edit_inventory')) return setProductError('You do not have permission to edit products.');
    if (!editing && !hasPerm('can_create_inventory')) return setProductError('You do not have permission to add products.');
    const name = productForm.productName.trim();
    const category = productForm.category.trim();
    if (!name || !category) return setProductError('Product name and category are required.');
    if (products.some((p) => p.id !== editing?.id && p.productName.trim().toLowerCase() === name.toLowerCase())) {
      return setProductError('A product with this name already exists.');
    }
    const numeric = ['standardCost', 'listPrice', 'reorderLevel', 'targetLevel'] as const;
    if (numeric.some((key) => !Number.isFinite(Number(productForm[key])) || Number(productForm[key]) < 0)) {
      return setProductError('Prices and stock levels must be zero or greater.');
    }
    if (editing && isProductInUse(editing) && (name !== editing.productName || category !== editing.category)) {
      return setProductError('This product has transaction or stock history. Its name and category cannot be changed.');
    }
    setSavingProduct(true);
    setProductError('');
    try {
      const productId = editing?.productId ?? Math.max(0, ...products.map((p) => Number(p.productId) || 0)) + 1;
      const data = {
        productId,
        productName: name,
        category,
        standardCost: Number(productForm.standardCost),
        listPrice: Number(productForm.listPrice),
        reorderLevel: Number(productForm.reorderLevel),
        targetLevel: Number(productForm.targetLevel),
        description: productForm.description.trim(),
      };
      await saveProduct(data, editing?.id ?? String(productId), profile.email, profile.role, !editing);
      await refreshSummariesAndRecent();
      setProductModal(false);
      setProductNotice(editing ? 'Product updated.' : 'Product added.');
    } catch (error) {
      setProductError(userFriendlyError(error, 'save this product'));
    } finally {
      setSavingProduct(false);
    }
  };

  const removeProduct = async (product: Product) => {
    if (!hasPerm('can_delete_inventory')) return;
    if (isProductInUse(product)) {
      setProductNotice(`${product.productName} cannot be deleted because it has stock or transaction history.`);
      return;
    }
    const confirmed = await confirm({
      title: `Delete “${product.productName}”?`,
      message: 'This unused catalog product will be removed permanently. This cannot be undone.',
      confirmLabel: 'Delete Product',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await deleteProduct(product.id, product.productName, profile?.email ?? '', profile?.role ?? 'admin');
      await refreshSummariesAndRecent();
      setProductNotice(`${product.productName} deleted.`);
    } catch (error) {
      setProductNotice(userFriendlyError(error, 'delete this product'));
    }
  };

  const reconciliation = useMemo(() => reconcileLinkedInventory(recentOrders, stockMovements), [recentOrders, stockMovements]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Frozen Mobile Top Quick Switcher */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1.5">
          <div className="flex flex-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-[#0F1721]">
            {([
              ['stock', 'Stock & Lots'],
              ['catalog', 'Catalog'],
              ['movements', 'Audit'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMobileSection(key)}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                  mobileSection === key
                    ? 'bg-white text-emerald-700 shadow-xs dark:bg-[#192432] dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {hasPerm('can_create_inventory') && (
            <button
              type="button"
              onClick={() => openProductForm()}
              className="erp-btn-primary !h-8 shrink-0 !px-2.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          )}
        </div>
      </div>

      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Stores & Valuation"
          title="Inventory & Stock Valuation"
          description="Live Egg Store, Feed & Medication lot balances, unit costs, and stock values."
          actions={
            hasPerm('can_create_inventory') ? (
              <button type="button" onClick={() => openProductForm()} className="erp-btn-primary">
                <Plus className="h-4 w-4" />
                Add product
              </button>
            ) : undefined
          }
        />
      </div>

      {/* Compact Mobile KPI Strip */}
      <div className="grid grid-cols-3 gap-2 sm:hidden">
        <div className="erp-card p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
            Feed Stock
          </p>
          <p className="mt-1 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400 truncate">
            {formatNaira(totalFeedValue)}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{activeFeedLotCount} active lots</p>
        </div>
        <div className="erp-card p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
            Med Stock
          </p>
          <p className="mt-1 font-mono text-xs font-bold tabular-nums text-sky-700 dark:text-sky-400 truncate">
            {formatNaira(totalMedValue)}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{medLots.length} lots</p>
        </div>
        <div className="erp-card p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
            Low Lots
          </p>
          <p
            className={`mt-1 font-mono text-sm font-bold tabular-nums ${
              lowStockCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {lowStockCount}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">≤ {threshold} units</p>
        </div>
      </div>

      <div className="hidden sm:grid grid-cols-3 gap-4">
        <StatCard
          label="Total Feed Stock Value"
          value={formatNaira(totalFeedValue)}
          subtext={`${activeFeedLotCount} active feed lots · ${feedLots.length} lots with history`}
          icon={Wheat}
          tone="emerald"
          emphasizeValue
        />
        <StatCard
          label="Total Medication Stock Value"
          value={formatNaira(totalMedValue)}
          subtext={`${medLots.length} active medication lots`}
          icon={PackageCheck}
          tone="sky"
          emphasizeValue
        />
        <StatCard
          label={`Low-Stock Lots (≤ ${threshold})`}
          value={lowStockCount}
          subtext="Threshold configurable in Farm Setup"
          icon={AlertTriangle}
          tone={lowStockCount > 0 ? 'amber' : 'slate'}
          emphasizeValue={lowStockCount > 0}
        />
      </div>

      <div className={mobileSection === 'stock' ? 'space-y-4 sm:space-y-6' : 'hidden md:block md:space-y-6'}>
      <div className="erp-card p-3.5 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Inventory Reconciliation Coverage
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Read-only check for linked orders and audit events; live balances are not changed automatically.
            </p>
          </div>
          <StatusBadge tone={reconciliation.missingMovementEvents === 0 ? 'success' : 'warning'}>
            {reconciliation.missingMovementEvents === 0 ? 'No linked gaps' : `${reconciliation.missingMovementEvents} gap(s)`}
          </StatusBadge>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 sm:gap-3">
          <div className="erp-card-muted p-2.5 sm:p-3">
            <span className="block text-slate-500 dark:text-slate-400">Linked orders</span>
            <strong className="mt-0.5 block text-sm sm:text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {reconciliation.linkedOrders}
            </strong>
          </div>
          <div className="erp-card-muted p-2.5 sm:p-3">
            <span className="block text-slate-500 dark:text-slate-400">Movement events</span>
            <strong className="mt-0.5 block text-sm sm:text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {reconciliation.linkedMovementEvents}
            </strong>
          </div>
          <div className="erp-card-muted p-2.5 sm:p-3">
            <span className="block text-slate-500 dark:text-slate-400">Missing events</span>
            <strong
              className={`mt-0.5 block text-sm sm:text-base font-bold tabular-nums ${
                reconciliation.missingMovementEvents
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {reconciliation.missingMovementEvents}
            </strong>
          </div>
          <div className="erp-card-muted p-2.5 sm:p-3">
            <span className="block text-slate-500 dark:text-slate-400">Reversals</span>
            <strong className="mt-0.5 block text-sm sm:text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {reconciliation.reversalEvents}
            </strong>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="erp-card p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Egg Store Reconciliation</h2>
            <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {eggPens.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No egg store pen activity recorded yet.
              </p>
            ) : (
              eggPens.map((e) => (
                <div key={e.pen} className="grid grid-cols-[1fr_auto] gap-x-3 py-2.5">
                  <span className="font-medium text-slate-900 dark:text-slate-100">{e.pen}</span>
                  <strong className="font-mono text-amber-700 tabular-nums dark:text-amber-400">
                    {formatCrates(e.eggs)} crates
                  </strong>
                  <span className="col-span-2 mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Produced {formatCrates(e.producedEggs)} · Sold {formatCrates(e.soldEggs)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="erp-card p-3.5 sm:p-5 lg:col-span-2">
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Feed Lot Ledger ({visibleFeedLots.length} of {feedLots.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  aria-label="Search feed lot ledger"
                  placeholder="Search lot ID..."
                  value={feedLedgerSearch}
                  onChange={(event) => setFeedLedgerSearch(event.target.value)}
                  className="erp-input !h-8 !w-full sm:!w-44 !py-1 !pl-8 !text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showZeroFeedBalances}
                  onChange={(event) => setShowZeroFeedBalances(event.target.checked)}
                  className="rounded border-slate-300 accent-emerald-600 dark:border-slate-600"
                />
                Show zero
              </label>
            </div>
          </div>

          <div className="hidden md:block erp-table-wrap max-h-64 overflow-y-auto">
            <table className="erp-table text-xs">
              <thead className="sticky top-0 z-10">
                <tr>
                  {(
                    [
                      ['id', 'Lot ID'],
                      ['purchased', 'Purchased'],
                      ['used', 'Used'],
                      ['balance', 'Balance'],
                      ['unitCost', 'Unit Cost'],
                      ['stockValue', 'Stock Value'],
                    ] as const
                  ).map(([key, label]) => (
                    <th key={key} className={key === 'id' ? '' : 'text-right'}>
                      <button
                        type="button"
                        onClick={() => sortFeedLedger(key)}
                        className="font-bold hover:text-emerald-700 dark:hover:text-emerald-400"
                      >
                        {label} {feedLedgerSort.key === key ? (feedLedgerSort.direction === 'asc' ? '↑' : '↓') : '↕'}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleFeedLots.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                      No feed lots match these filters.
                    </td>
                  </tr>
                ) : (
                  visibleFeedLots.map((l) => (
                    <tr key={l.id}>
                      <td className="font-mono font-medium text-slate-900 dark:text-slate-100">{l.id}</td>
                      <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {l.purchased.toFixed(1)}
                      </td>
                      <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {l.used.toFixed(1)}
                      </td>
                      <td
                        className={`text-right font-mono font-semibold tabular-nums ${
                          l.balance <= threshold
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {l.balance.toFixed(1)} bags
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatNaira(l.unitCost ?? 0)}
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
            {visibleFeedLots.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                No feed lots match these filters.
              </p>
            ) : (
              visibleFeedLots.map((l) => (
                <div key={l.id} className="py-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">{l.id}</span>
                    <span
                      className={`shrink-0 font-mono font-bold tabular-nums ${
                        l.balance <= threshold
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {l.balance.toFixed(1)} bags
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>In {l.purchased.toFixed(1)} · Used {l.used.toFixed(1)}</span>
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="erp-card p-3.5 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          Live Medication Lots ({medLots.length})
        </h2>
        <div className="hidden md:block erp-table-wrap max-h-64 overflow-y-auto">
          <table className="erp-table text-xs">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Lot ID</th>
                <th>Category</th>
                <th className="text-right">Purchased</th>
                <th className="text-right">Used</th>
                <th className="text-right">Balance</th>
                <th className="text-right">Unit Cost</th>
                <th className="text-right">Stock Value</th>
              </tr>
            </thead>
            <tbody>
              {medLots.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                    No active medication lots with remaining stock.
                  </td>
                </tr>
              ) : (
                medLots.map((l) => (
                  <tr key={l.id}>
                    <td className="font-mono font-medium text-slate-900 dark:text-slate-100">{l.id}</td>
                    <td className="text-slate-600 dark:text-slate-400">{l.category}</td>
                    <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {l.purchased.toFixed(1)}
                    </td>
                    <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {l.used.toFixed(1)}
                    </td>
                    <td
                      className={`text-right font-mono font-semibold tabular-nums ${
                        l.balance <= threshold
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-sky-700 dark:text-sky-400'
                      }`}
                    >
                      {l.balance.toFixed(1)}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNaira(l.unitCost ?? 0)}
                    </td>
                    <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
          {medLots.length === 0 ? (
            <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              No active medication lots with remaining stock.
            </p>
          ) : (
            medLots.map((l) => (
              <div key={l.id} className="py-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">{l.id}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{l.category}</p>
                  </div>
                  <span
                    className={`shrink-0 font-mono font-bold tabular-nums ${
                      l.balance <= threshold ? 'text-amber-700 dark:text-amber-400' : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {l.balance.toFixed(1)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>In {l.purchased.toFixed(1)} · Used {l.used.toFixed(1)}</span>
                  <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                    {formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      </div>

      <div className={`${mobileSection === 'movements' ? 'block' : 'hidden md:block'} erp-card overflow-hidden`}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 p-3.5 sm:p-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Stock Movement Audit</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Immutable inventory events recorded by operational and trading workflows.
            </p>
          </div>
          <StatusBadge tone="neutral">{stockMovements.length} events</StatusBadge>
        </div>
        <div className="hidden md:block max-h-72 overflow-x-auto overflow-y-auto">
          <table className="erp-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Date</th>
                <th>Movement</th>
                <th>Product</th>
                <th className="text-right">Quantity</th>
                <th>Reference</th>
                <th>Recorded By</th>
              </tr>
            </thead>
            <tbody>
              {movementsLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                    Loading movement history...
                  </td>
                </tr>
              ) : stockMovements.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                    No stock movement events recorded yet.
                  </td>
                </tr>
              ) : (
                stockMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                      {movement.movementDate}
                    </td>
                    <td className="capitalize text-slate-700 dark:text-slate-300">{movement.movementType}</td>
                    <td className="font-medium text-slate-900 dark:text-slate-100">{movement.productName}</td>
                    <td className="text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {movement.quantity.toLocaleString()} {movement.unit}
                    </td>
                    <td className="font-mono text-xs text-slate-500 dark:text-slate-400">{movement.referenceId}</td>
                    <td className="text-xs text-slate-500 dark:text-slate-400">{movement.recordedBy}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
          {movementsLoading ? (
            <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">Loading movement history...</p>
          ) : stockMovements.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No stock movement events recorded yet.
            </p>
          ) : (
            stockMovements.map((movement) => (
              <div key={movement.id} className="p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{movement.productName}</p>
                    <p className="mt-0.5 text-[11px] capitalize text-slate-500 dark:text-slate-400">
                      {movement.movementDate} · {movement.movementType}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {movement.quantity.toLocaleString()} {movement.unit}
                  </span>
                </div>
                <p className="mt-1 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {movement.referenceId} · {movement.recordedBy}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      <div className={`${mobileSection === 'catalog' ? 'block' : 'hidden md:block'} erp-card overflow-hidden`}>
        <div className="flex flex-col gap-2.5 border-b border-slate-200 p-3.5 sm:p-4 dark:border-slate-800 md:flex-row md:flex-wrap md:items-center md:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Product Catalog</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {filteredProducts.length} of {products.length} products
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:flex md:flex-wrap md:items-center md:justify-end">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Search products"
                placeholder="Search name, category..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="erp-input !h-8 !w-full md:!w-52 !pl-8 !text-xs"
              />
            </div>
            <select
              aria-label="Filter product category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="erp-select !h-8 !w-auto !py-1 !text-xs"
            >
              <option value="">All categories</option>
              {productCategories.map((category) => (
                <option key={category}>{category}</option>
              ))}
            </select>
            {hasPerm('can_create_inventory') && (
              <button type="button" onClick={() => openProductForm()} className="hidden md:inline-flex erp-btn-primary">
                <Plus className="h-4 w-4" />
                Add product
              </button>
            )}
          </div>
        </div>
        <div className="hidden md:block max-h-96 overflow-x-auto overflow-y-auto">
          <table className="erp-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Product Name</th>
                <th>Category</th>
                <th className="text-right">Standard Cost</th>
                <th className="text-right">List Price</th>
                <th className="text-right">Reorder</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    {products.length
                      ? 'No products match these filters.'
                      : 'No products in the catalog yet. Add your first product.'}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => (
                  <tr key={p.id}>
                    <td className="font-medium text-slate-900 dark:text-slate-100">
                      <span className="flex items-center gap-2">
                        <Box className="h-4 w-4 shrink-0 text-slate-400" />
                        {p.productName}
                      </span>
                    </td>
                    <td className="text-slate-600 dark:text-slate-400">{p.category}</td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNaira(p.standardCost)}
                    </td>
                    <td className="text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNaira(p.listPrice)}
                    </td>
                    <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">{p.reorderLevel}</td>
                    <td className="whitespace-nowrap text-right">
                      {hasPerm('can_edit_inventory') && (
                        <button
                          type="button"
                          title="Edit product"
                          onClick={() => openProductForm(p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {hasPerm('can_delete_inventory') && (
                        <button
                          type="button"
                          title={isProductInUse(p) ? 'Cannot delete: product has recorded history' : 'Delete unused product'}
                          onClick={() => void removeProduct(p)}
                          disabled={isProductInUse(p)}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-30 dark:text-rose-400 dark:hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
          {filteredProducts.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {products.length
                ? 'No products match these filters.'
                : 'No products in the catalog yet. Add your first product.'}
            </p>
          ) : (
            filteredProducts.map((p) => (
              <div key={p.id} className="flex items-start justify-between gap-2 p-3 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{p.productName}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {p.category} · Reorder {p.reorderLevel}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      Cost <strong className="font-mono text-slate-800 dark:text-slate-200">{formatNaira(p.standardCost)}</strong>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Price <strong className="font-mono text-emerald-700 dark:text-emerald-400">{formatNaira(p.listPrice)}</strong>
                    </span>
                  </div>
                </div>
                {(hasPerm('can_edit_inventory') || hasPerm('can_delete_inventory')) && (
                  <div className="flex shrink-0 items-center gap-1">
                    {hasPerm('can_edit_inventory') && (
                      <button
                        type="button"
                        title="Edit product"
                        onClick={() => openProductForm(p)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {hasPerm('can_delete_inventory') && (
                      <button
                        type="button"
                        title={isProductInUse(p) ? 'Cannot delete: product has recorded history' : 'Delete unused product'}
                        onClick={() => void removeProduct(p)}
                        disabled={isProductInUse(p)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-30 dark:text-rose-400 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {productNotice && (
        <div
          role="status"
          className="fixed bottom-16 right-4 z-40 flex max-w-sm items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-xl dark:border-slate-700 dark:bg-[#151F2B] dark:text-slate-100 md:bottom-4"
        >
          <span className="flex-1">{productNotice}</span>
          <button
            type="button"
            onClick={() => setProductNotice('')}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <Modal
        open={productModal !== false}
        onClose={() => {
          if (!savingProduct) setProductModal(false);
        }}
        eyebrow="Product Catalog"
        title={productModal ? 'Edit product' : 'Add product'}
        subtitle="Set the catalog details used by purchases, sales, and stock reports."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={submitProduct} className="space-y-4">
          {productError && (
            <p role="alert" className="erp-banner-error">
              {productError}
            </p>
          )}
          {productModal && isProductInUse(productModal) && (
            <p className="erp-banner-warning">
              This product has history. Name and category are locked to protect older records; prices and stock thresholds can still be updated.
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="erp-label">Product name</label>
              <input
                required
                value={productForm.productName}
                disabled={Boolean(productModal && isProductInUse(productModal))}
                onChange={(e) => setProductForm({ ...productForm, productName: e.target.value })}
                className="erp-input"
              />
            </div>
            <div>
              <label className="erp-label">Category</label>
              <input
                required
                list="inventory-product-categories"
                value={productForm.category}
                disabled={Boolean(productModal && isProductInUse(productModal))}
                onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                className="erp-input"
              />
              <datalist id="inventory-product-categories">
                {productCategories.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
            </div>
            {(
              [
                ['standardCost', 'Standard cost'],
                ['listPrice', 'List price'],
                ['reorderLevel', 'Reorder level'],
                ['targetLevel', 'Target stock'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="erp-label">{label}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={productForm[key]}
                  onChange={(e) => setProductForm({ ...productForm, [key]: e.target.value })}
                  className="erp-input tabular-nums"
                />
              </div>
            ))}
            <div className="sm:col-span-2">
              <label className="erp-label">Description</label>
              <textarea
                rows={3}
                value={productForm.description}
                onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                className="erp-textarea"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setProductModal(false)}
              disabled={savingProduct}
              className="erp-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingProduct} className="erp-btn-primary">
              {savingProduct ? 'Saving…' : productModal ? 'Save changes' : 'Add product'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
