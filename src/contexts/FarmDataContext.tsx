import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  fetchLookups,
  getBatches,
  getCustomersVendors,
  getAllDailyRecords,
  getOrdersByAccess,
  getAllPayments,
  getFarmSummaries,
  getProducts,
  getTargetProduction,
  subscribeToLocalDataChanges,
  stopBackgroundReadSync,
} from '../services/firestoreService';
import { getFarmConfigBundle } from '../services/farmConfigService';
import { startOutboxSync } from '../services/outboxService';
import type {
  Batch,
  CustomerVendor,
  DailyRecord,
  FarmSummaries,
  LookupItem,
  Order,
  Payment,
  Product,
  TargetProduction,
} from '../types/farm';
import type { FarmConfigBundle } from '../types/farmConfig';
import { useAuth } from './AuthContext';

interface FarmDataContextValue {
  summaries: FarmSummaries | null;
  batches: Batch[];
  products: Product[];
  customers: CustomerVendor[];
  targets: TargetProduction[];
  lookups: Record<string, LookupItem[]>;
  farmConfig: FarmConfigBundle | null;
  recentRecords: DailyRecord[];
  recentOrders: Order[];
  recentPayments: Payment[];
  loading: boolean;
  fullHistoryLoaded: boolean;
  fullDailyHistoryLoaded: boolean;
  dataRevision: number;
  refreshSummariesAndRecent: () => Promise<void>;
  loadFullHistory: () => Promise<void>;
  loadFullDailyHistory: () => Promise<DailyRecord[]>;
}

const FarmDataContext = createContext<FarmDataContextValue | null>(null);

export function FarmDataProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  const [summaries, setSummaries] = useState<FarmSummaries | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<CustomerVendor[]>([]);
  const [targets, setTargets] = useState<TargetProduction[]>([]);
  const [lookups, setLookups] = useState<Record<string, LookupItem[]>>({});
  const [farmConfig, setFarmConfig] = useState<FarmConfigBundle | null>(null);
  const [recentRecords, setRecentRecords] = useState<DailyRecord[]>([]);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [recentPayments, setRecentPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [fullHistoryLoaded, setFullHistoryLoaded] = useState(false);
  const [fullDailyHistoryLoaded, setFullDailyHistoryLoaded] = useState(false);
  const [dataRevision, setDataRevision] = useState(0);

  const refreshSummariesAndRecent = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      // First sync downloads the full working history once; subsequent reads
      // are local cache reads while the listeners keep the cache current.
      const [sum, b, rec] = await Promise.all([
        getFarmSummaries(),
        getBatches(),
        getAllDailyRecords(),
      ]);
      setSummaries(sum);
      setBatches(b);
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      setLoading(false);

      // Complete the remaining core catalogs and transaction history.
      const [p, c, t, l, ord, pay] = await Promise.all([
        getProducts(),
        getCustomersVendors(),
        getTargetProduction(),
        fetchLookups(),
        getOrdersByAccess((() => {
          const permissions = profile?.permissions ?? {};
          const explicitSplit = ['can_read_sales','can_create_sales','can_edit_sales','can_delete_sales','can_read_purchases','can_create_purchases','can_edit_purchases','can_delete_purchases']
            .some((key) => permissions[key as keyof typeof permissions] !== undefined);
          const fullAccess = profile?.role === 'owner' || profile?.role === 'admin' || profile?.email.toLowerCase() === 'adebowaleabdulwasiu.00@gmail.com';
          return {
            sales: fullAccess || (explicitSplit ? permissions.can_read_sales === true : permissions.can_read_orders === true),
            purchases: fullAccess || (explicitSplit ? permissions.can_read_purchases === true : permissions.can_read_orders === true),
            legacyCombined: Boolean(fullAccess || (permissions.can_read_orders && !explicitSplit)),
          };
        })()),
        getAllPayments(),
      ]);
      setProducts(p);
      setCustomers(c);
      setTargets(t);
      setLookups(l);
      setRecentOrders(ord);
      setRecentPayments(pay);
      setFullHistoryLoaded(true);
      const cfg = await getFarmConfigBundle(l);
      setFarmConfig(cfg);
    } finally {
      setLoading(false);
    }
  }, [user, profile]);

  const loadFullHistory = useCallback(async () => {
    if (!user || fullHistoryLoaded) return;
    setLoading(true);
    try {
      const [rec, ord, pay] = await Promise.all([
        fullDailyHistoryLoaded ? Promise.resolve(recentRecords) : getAllDailyRecords(),
        getOrdersByAccess((() => {
          const permissions = profile?.permissions ?? {};
          const explicitSplit = ['can_read_sales','can_create_sales','can_edit_sales','can_delete_sales','can_read_purchases','can_create_purchases','can_edit_purchases','can_delete_purchases']
            .some((key) => permissions[key as keyof typeof permissions] !== undefined);
          const fullAccess = profile?.role === 'owner' || profile?.role === 'admin' || profile?.email.toLowerCase() === 'adebowaleabdulwasiu.00@gmail.com';
          return {
            sales: fullAccess || (explicitSplit ? permissions.can_read_sales === true : permissions.can_read_orders === true),
            purchases: fullAccess || (explicitSplit ? permissions.can_read_purchases === true : permissions.can_read_orders === true),
            legacyCombined: Boolean(fullAccess || (permissions.can_read_orders && !explicitSplit)),
          };
        })()),
        getAllPayments(),
      ]);
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      setRecentOrders(ord);
      setRecentPayments(pay);
      setFullHistoryLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [user, fullHistoryLoaded, fullDailyHistoryLoaded, recentRecords, profile]);

  // Load production history without pulling unrelated orders and payments.
  // Screens that only need flock/production calculations should use this.
  const loadFullDailyHistory = useCallback(async () => {
    if (!user) return [];
    if (fullDailyHistoryLoaded) return recentRecords;
    setLoading(true);
    try {
      const rec = await getAllDailyRecords();
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      return rec;
    } finally {
      setLoading(false);
    }
  }, [user, fullDailyHistoryLoaded, recentRecords]);

  useEffect(() => {
    if (!user) {
      stopBackgroundReadSync();
      setSummaries(null);
      setBatches([]);
      setProducts([]);
      setCustomers([]);
      setTargets([]);
      setLookups({});
      setFarmConfig(null);
      setRecentRecords([]);
      setRecentOrders([]);
      setRecentPayments([]);
      setFullHistoryLoaded(false);
      setFullDailyHistoryLoaded(false);
      setDataRevision(0);
      setLoading(false);
      return;
    }
    const stopOutboxSync = startOutboxSync();
    void refreshSummariesAndRecent();
    return stopOutboxSync;
  }, [user, refreshSummariesAndRecent]);

  useEffect(() => {
    if (!user) return;
    let timer: number | undefined;
    const unsubscribe = subscribeToLocalDataChanges(() => {
      setDataRevision((revision) => revision + 1);
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refreshSummariesAndRecent(); }, 300);
    });
    return () => {
      unsubscribe();
      if (timer) window.clearTimeout(timer);
    };
  }, [user, refreshSummariesAndRecent]);

  return (
    <FarmDataContext.Provider
      value={{
        summaries,
        batches,
        products,
        customers,
        targets,
        lookups,
        farmConfig,
        recentRecords,
        recentOrders,
        recentPayments,
        loading,
        fullHistoryLoaded,
        fullDailyHistoryLoaded,
        dataRevision,
        refreshSummariesAndRecent,
        loadFullHistory,
        loadFullDailyHistory,
      }}
    >
      {children}
    </FarmDataContext.Provider>
  );
}

export function useFarmData() {
  const ctx = useContext(FarmDataContext);
  if (!ctx) throw new Error('useFarmData must be used inside FarmDataProvider');
  return ctx;
}
