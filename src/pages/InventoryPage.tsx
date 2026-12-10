import { userFriendlyError } from '../utils/userFriendlyError';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Box, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useFarmData } from '../contexts/FarmDataContext';
import { useAuth } from '../contexts/AuthContext';
import { deleteProduct, getStockMovements, saveProduct } from '../services/firestoreService';
import type { Product, StockMovement } from '../types/farm';
import { formatCrates, formatNaira } from '../utils/farmCalculations';
import { reconcileLinkedInventory } from '../utils/inventoryReconciliation';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';

export function InventoryPage() {
  const { summaries, products, farmConfig, recentOrders, recentRecords, dataRevision, refreshSummariesAndRecent } = useFarmData();
  const { profile, hasPerm } = useAuth();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [feedLedgerSearch, setFeedLedgerSearch] = useState('');
  const [showZeroFeedBalances, setShowZeroFeedBalances] = useState(true);
  const [feedLedgerSort, setFeedLedgerSort] = useState<{ key: 'id' | 'purchased' | 'used' | 'balance' | 'unitCost' | 'stockValue'; direction: 'asc' | 'desc' }>({ key: 'id', direction: 'asc' });
  const [productModal, setProductModal] = useState<Product | null | false>(false);
  const [productForm, setProductForm] = useState({ productName: '', category: '', standardCost: '0', listPrice: '0', reorderLevel: '0', targetLevel: '0', description: '' });
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState('');
  const [productNotice, setProductNotice] = useState('');
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(true);
  const threshold = farmConfig?.settings.lowStockAlertThreshold ?? 10;

  useEffect(() => {
    let current = true;
    setMovementsLoading(true);
    getStockMovements(100)
      .then((movements) => { if (current) setStockMovements(movements); })
      .catch(() => { if (current) setStockMovements([]); })
      .finally(() => { if (current) setMovementsLoading(false); });
    return () => { current = false; };
  }, [recentOrders, dataRevision]);

  const { feedLots, activeFeedLotCount, medLots, eggPens, totalFeedValue, totalMedValue, lowStockCount } = useMemo(() => {
    const mMap = summaries?.medLots ?? {};
    const eMap = summaries?.eggStoreByPen ?? {};

    // Keep cleared lots visible so the ledger can show purchased vs used.
    const fEntries = reconcileFeedLots(recentOrders, recentRecords, summaries?.feedLots)
      .filter((v) => Math.abs(v.balance) > 0.01 || v.purchased > 0 || v.used > 0);
    const mEntries = Object.entries(mMap)
      .filter(([, v]) => Math.abs(v.balance) > 0.01)
      .map(([id, v]) => ({ id, ...v }));

    const fVal = fEntries.reduce((s, l) => s + (l.stockValue ?? l.balance * (l.unitCost ?? 0)), 0);
    const mVal = mEntries.reduce((s, l) => s + (l.stockValue ?? l.balance * (l.unitCost ?? 0)), 0);
    const lowCount = fEntries.filter((l) => l.balance > 0.01 && l.balance <= threshold).length + mEntries.filter((l) => l.balance > 0.01 && l.balance <= threshold).length;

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

  const visibleFeedLots = useMemo(() => feedLots
    .filter((lot) => showZeroFeedBalances || Math.abs(lot.balance) > 0.01)
    .filter((lot) => lot.id.toLowerCase().includes(feedLedgerSearch.trim().toLowerCase()))
    .sort((a, b) => {
      const left = a[feedLedgerSort.key] ?? 0;
      const right = b[feedLedgerSort.key] ?? 0;
      const comparison = typeof left === 'string' ? left.localeCompare(String(right)) : Number(left) - Number(right);
      return feedLedgerSort.direction === 'asc' ? comparison : -comparison;
    }), [feedLots, showZeroFeedBalances, feedLedgerSearch, feedLedgerSort]);
  const sortFeedLedger = (key: typeof feedLedgerSort.key) => setFeedLedgerSort((current) => ({
    key,
    direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
  }));

  const productCategories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const filteredProducts = products.filter((p) =>
    (!categoryFilter || p.category === categoryFilter) &&
    `${p.productName} ${p.category} ${p.description}`.toLowerCase().includes(search.trim().toLowerCase())
  ).sort((a, b) => a.productName.localeCompare(b.productName));
  const isProductInUse = (product: Product) => {
    const name = product.productName.trim().toLowerCase();
    const lotMatches = (id: string, lotName?: string) => (lotName || '').trim().toLowerCase() === name || id.trim().toLowerCase().startsWith(`${name}_`);
    return recentOrders.some((order) => order.items?.some((item) => item.productName.trim().toLowerCase() === name)) ||
      recentRecords.some((record) => record.feedUsage?.some((item) => lotMatches(item.productUniqueId, summaries?.feedLots[item.productUniqueId]?.productName)) || record.medicationUsage?.some((item) => lotMatches(item.productUniqueId, summaries?.medLots[item.productUniqueId]?.productName))) ||
      Object.entries(summaries?.feedLots ?? {}).some(([id, lot]) => lotMatches(id, lot.productName)) ||
      Object.entries(summaries?.medLots ?? {}).some(([id, lot]) => lotMatches(id, lot.productName)) ||
      stockMovements.some((movement) => movement.productName.trim().toLowerCase() === name);
  };
  const openProductForm = (product?: Product) => {
    setProductError(''); setProductNotice(''); setProductModal(product ?? null);
    setProductForm(product ? { productName: product.productName, category: product.category, standardCost: String(product.standardCost), listPrice: String(product.listPrice), reorderLevel: String(product.reorderLevel), targetLevel: String(product.targetLevel), description: product.description || '' } : { productName: '', category: '', standardCost: '0', listPrice: '0', reorderLevel: '0', targetLevel: '0', description: '' });
  };
  const submitProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile) return;
    const editing = productModal || null;
    if (editing && !hasPerm('can_edit_inventory')) return setProductError('You do not have permission to edit products.');
    if (!editing && !hasPerm('can_create_inventory')) return setProductError('You do not have permission to add products.');
    const name = productForm.productName.trim(); const category = productForm.category.trim();
    if (!name || !category) return setProductError('Product name and category are required.');
    if (products.some((p) => p.id !== editing?.id && p.productName.trim().toLowerCase() === name.toLowerCase())) return setProductError('A product with this name already exists.');
    const numeric = ['standardCost', 'listPrice', 'reorderLevel', 'targetLevel'] as const;
    if (numeric.some((key) => !Number.isFinite(Number(productForm[key])) || Number(productForm[key]) < 0)) return setProductError('Prices and stock levels must be zero or greater.');
    if (editing && isProductInUse(editing) && (name !== editing.productName || category !== editing.category)) return setProductError('This product has transaction or stock history. Its name and category cannot be changed.');
    setSavingProduct(true); setProductError('');
    try {
      const productId = editing?.productId ?? Math.max(0, ...products.map((p) => Number(p.productId) || 0)) + 1;
      const data = { productId, productName: name, category, standardCost: Number(productForm.standardCost), listPrice: Number(productForm.listPrice), reorderLevel: Number(productForm.reorderLevel), targetLevel: Number(productForm.targetLevel), description: productForm.description.trim() };
      await saveProduct(data, editing?.id ?? String(productId), profile.email, profile.role, !editing);
      await refreshSummariesAndRecent(); setProductModal(false); setProductNotice(editing ? 'Product updated.' : 'Product added.');
    } catch (error) { setProductError(userFriendlyError(error, 'save this product')); }
    finally { setSavingProduct(false); }
  };
  const removeProduct = async (product: Product) => {
    if (!hasPerm('can_delete_inventory')) return;
    if (isProductInUse(product)) { setProductNotice(`${product.productName} cannot be deleted because it has stock or transaction history.`); return; }
    if (!window.confirm(`Delete unused product “${product.productName}”? This cannot be undone.`)) return;
    try { await deleteProduct(product.id, product.productName, profile?.email ?? '', profile?.role ?? 'admin'); await refreshSummariesAndRecent(); setProductNotice(`${product.productName} deleted.`); }
    catch (error) { setProductNotice(userFriendlyError(error, 'delete this product')); }
  };
  const reconciliation = useMemo(() => reconcileLinkedInventory(recentOrders, stockMovements), [recentOrders, stockMovements]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Inventory & Stock Valuation</h1>
        <p className="text-sm text-slate-500">Live Egg Store, Feed & Medication lot balances, unit costs, and stock values</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Feed Stock Value</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{formatNaira(totalFeedValue)}</p>
          <p className="text-xs text-slate-500">{activeFeedLotCount} active feed lots; {feedLots.length} lots with stock history</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Medication Stock Value</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{formatNaira(totalMedValue)}</p>
          <p className="text-xs text-slate-500">{medLots.length} active medication lots</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Low-Stock Lots (&le; {threshold})</p>
          <p className="text-2xl font-bold text-amber-600 mt-1 flex items-center gap-2">
            {lowStockCount}
            {lowStockCount > 0 && <AlertTriangle className="w-5 h-5" />}
          </p>
          <p className="text-xs text-slate-500">Configurable in Farm Setup</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="font-semibold text-slate-800">Inventory Reconciliation Coverage</h2>
            <p className="text-xs text-slate-500">Read-only check for linked orders and audit events; live balances are not changed automatically.</p>
          </div>
          <span className={`text-xs font-semibold ${reconciliation.missingMovementEvents === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
            {reconciliation.missingMovementEvents === 0 ? 'No linked gaps' : `${reconciliation.missingMovementEvents} gap(s)`}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div><span className="text-slate-500 block">Linked orders</span><strong>{reconciliation.linkedOrders}</strong></div>
          <div><span className="text-slate-500 block">Movement events</span><strong>{reconciliation.linkedMovementEvents}</strong></div>
          <div><span className="text-slate-500 block">Missing events</span><strong className={reconciliation.missingMovementEvents ? 'text-amber-700' : ''}>{reconciliation.missingMovementEvents}</strong></div>
          <div><span className="text-slate-500 block">Reversals</span><strong>{reconciliation.reversalEvents}</strong></div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="font-semibold text-slate-800 mb-3">Egg Store Reconciliation</h2>
          <div className="space-y-2 text-sm">
            {eggPens.map((e) => (
              <div key={e.pen} className="grid grid-cols-[1fr_auto] gap-x-3 py-2 border-b border-slate-100">
                <span className="font-medium">{e.pen}</span>
                <strong className="text-amber-700">{formatCrates(e.eggs)} crates balance</strong>
                <span className="col-span-2 text-xs text-slate-500">Produced {formatCrates(e.producedEggs)} · Sold {formatCrates(e.soldEggs)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-800">Feed Lot Ledger ({visibleFeedLots.length} of {feedLots.length})</h2>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative"><Search className="absolute left-2 top-2 h-4 w-4 text-slate-400"/><input type="search" aria-label="Search feed lot ledger" placeholder="Search lot ID..." value={feedLedgerSearch} onChange={(event) => setFeedLedgerSearch(event.target.value)} className="w-40 rounded-lg border border-slate-300 py-1.5 pl-8 pr-2 text-xs"/></label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={showZeroFeedBalances} onChange={(event) => setShowZeroFeedBalances(event.target.checked)} className="rounded border-slate-300"/>Show zero balances</label>
            </div>
          </div>
          <div className="overflow-x-auto max-h-60">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 sticky top-0">
                <tr>
                  {([['id', 'Lot ID'], ['purchased', 'Purchased'], ['used', 'Used'], ['balance', 'Balance'], ['unitCost', 'Unit Cost'], ['stockValue', 'Stock Value']] as const).map(([key, label]) => <th key={key} className={`px-2 py-2 ${key === 'id' ? '' : 'text-right'}`}><button type="button" onClick={() => sortFeedLedger(key)} className="font-semibold hover:text-emerald-700">{label} {feedLedgerSort.key === key ? (feedLedgerSort.direction === 'asc' ? '↑' : '↓') : '↕'}</button></th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleFeedLots.length === 0 ? <tr><td colSpan={6} className="px-2 py-6 text-center text-slate-400">No feed lots match these filters.</td></tr> : visibleFeedLots.map((l) => (
                  <tr key={l.id}>
                    <td className="px-2 py-1.5 font-medium">{l.id}</td>
                    <td className="px-2 py-1.5 text-right">{l.purchased.toFixed(1)}</td>
                    <td className="px-2 py-1.5 text-right">{l.used.toFixed(1)}</td>
                    <td className={`px-2 py-1.5 text-right font-semibold ${l.balance <= threshold ? 'text-amber-600' : 'text-emerald-700'}`}>
                      {l.balance.toFixed(1)} bags
                    </td>
                    <td className="px-2 py-1.5 text-right">{formatNaira(l.unitCost ?? 0)}</td>
                    <td className="px-2 py-1.5 text-right font-semibold">{formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <h2 className="font-semibold text-slate-800 mb-3">Live Medication Lots ({medLots.length})</h2>
        <div className="overflow-x-auto max-h-60">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-2 py-2">Lot ID</th>
                <th className="px-2 py-2">Category</th>
                <th className="px-2 py-2 text-right">Purchased</th>
                <th className="px-2 py-2 text-right">Used</th>
                <th className="px-2 py-2 text-right">Balance</th>
                <th className="px-2 py-2 text-right">Unit Cost</th>
                <th className="px-2 py-2 text-right">Stock Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {medLots.map((l) => (
                <tr key={l.id}>
                  <td className="px-2 py-1.5 font-medium">{l.id}</td>
                  <td className="px-2 py-1.5 text-slate-500">{l.category}</td>
                  <td className="px-2 py-1.5 text-right">{l.purchased.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-right">{l.used.toFixed(1)}</td>
                  <td className={`px-2 py-1.5 text-right font-semibold ${l.balance <= threshold ? 'text-amber-600' : 'text-blue-700'}`}>
                    {l.balance.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 text-right">{formatNaira(l.unitCost ?? 0)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold">{formatNaira(l.stockValue ?? l.balance * (l.unitCost ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-800">Stock Movement Audit</h2>
            <p className="text-xs text-slate-500">Immutable inventory events recorded by the upgraded workflow.</p>
          </div>
          <span className="text-xs text-slate-500">{stockMovements.length} events</span>
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Movement</th>
                <th className="px-4 py-2.5">Product</th>
                <th className="px-4 py-2.5 text-right">Quantity</th>
                <th className="px-4 py-2.5">Reference</th>
                <th className="px-4 py-2.5">Recorded By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movementsLoading ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">Loading movement history...</td></tr>
              ) : stockMovements.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">No stock movement events recorded yet.</td></tr>
              ) : stockMovements.map((movement) => (
                <tr key={movement.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2 whitespace-nowrap">{movement.movementDate}</td>
                  <td className="px-4 py-2 capitalize">{movement.movementType}</td>
                  <td className="px-4 py-2 font-medium">{movement.productName}</td>
                  <td className="px-4 py-2 text-right">{movement.quantity.toLocaleString()} {movement.unit}</td>
                  <td className="px-4 py-2 text-slate-500">{movement.referenceId}</td>
                  <td className="px-4 py-2 text-slate-500">{movement.recordedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b flex items-center justify-between gap-3">
          <div><h2 className="font-semibold text-slate-800">Product Catalog</h2><p className="text-xs text-slate-500">{filteredProducts.length} of {products.length} products</p></div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"/><input type="search" aria-label="Search products" placeholder="Search name, category..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-48 rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm" /></label>
            <select aria-label="Filter product category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All categories</option>{productCategories.map((category) => <option key={category}>{category}</option>)}</select>
            {hasPerm('can_create_inventory') && <button onClick={() => openProductForm()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><Plus className="h-4 w-4"/>Add product</button>}
          </div>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-4 py-2.5">Product Name</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5 text-right">Standard Cost</th>
                <th className="px-4 py-2.5 text-right">List Price</th>
                <th className="px-4 py-2.5 text-right">Reorder</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.length === 0 ? <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">{products.length ? 'No products match these filters.' : 'No products in the catalog yet. Add your first product.'}</td></tr> : filteredProducts.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2 font-medium"><span className="flex items-center gap-2"><Box className="h-4 w-4 text-slate-400"/>{p.productName}</span></td>
                  <td className="px-4 py-2 text-slate-500">{p.category}</td>
                  <td className="px-4 py-2 text-right">{formatNaira(p.standardCost)}</td>
                  <td className="px-4 py-2 text-right font-medium">{formatNaira(p.listPrice)}</td>
                  <td className="px-4 py-2 text-right">{p.reorderLevel}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {hasPerm('can_edit_inventory') && <button title="Edit product" onClick={() => openProductForm(p)} className="rounded-md p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4"/></button>}
                    {hasPerm('can_delete_inventory') && <button title={isProductInUse(p) ? 'Cannot delete: product has recorded history' : 'Delete unused product'} onClick={() => void removeProduct(p)} disabled={isProductInUse(p)} className="rounded-md p-2 text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-30"><Trash2 className="h-4 w-4"/></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {productNotice && <div role="status" className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-lg">{productNotice}<button onClick={() => setProductNotice('')} className="ml-3 text-slate-400" aria-label="Dismiss"><X className="inline h-4 w-4"/></button></div>}
      {productModal !== false && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingProduct) setProductModal(false); }}>
        <form onSubmit={submitProduct} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
          <div className="mb-4 flex items-start justify-between"><div><h2 className="text-lg font-bold text-slate-900">{productModal ? 'Edit product' : 'Add product'}</h2><p className="text-sm text-slate-500">Set the catalog details used by purchases, sales, and stock reports.</p></div><button type="button" onClick={() => setProductModal(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-5 w-5"/></button></div>
          {productError && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{productError}</p>}
          {productModal && isProductInUse(productModal) && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">This product has history. Name and category are locked to protect older records; prices and stock thresholds can still be updated.</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700">Product name<input required value={productForm.productName} disabled={Boolean(productModal && isProductInUse(productModal))} onChange={(e) => setProductForm({ ...productForm, productName: e.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 disabled:bg-slate-100"/></label>
            <label className="text-sm font-medium text-slate-700">Category<input required list="inventory-product-categories" value={productForm.category} disabled={Boolean(productModal && isProductInUse(productModal))} onChange={(e) => setProductForm({ ...productForm, category: e.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2 disabled:bg-slate-100"/><datalist id="inventory-product-categories">{productCategories.map((category) => <option key={category} value={category}/>)}</datalist></label>
            {([['standardCost','Standard cost'],['listPrice','List price'],['reorderLevel','Reorder level'],['targetLevel','Target stock']] as const).map(([key,label]) => <label key={key} className="text-sm font-medium text-slate-700">{label}<input type="number" min="0" step="0.01" value={productForm[key]} onChange={(e) => setProductForm({ ...productForm, [key]: e.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2"/></label>)}
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Description<textarea rows={3} value={productForm.description} onChange={(e) => setProductForm({ ...productForm, description: e.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2"/></label>
          </div>
          <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setProductModal(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={savingProduct} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{savingProduct ? 'Saving…' : productModal ? 'Save changes' : 'Add product'}</button></div>
        </form>
      </div>}
    </div>
  );
}
