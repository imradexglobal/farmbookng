import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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

function resolveOrderAccessFlags(profile: ReturnType<typeof useAuth>['profile']) {
  const permissions = profile?.permissions ?? {};
  const explicitSplit = [
    'can_read_sales',
    'can_create_sales',
    'can_edit_sales',
    'can_delete_sales',
    'can_read_purchases',
    'can_create_purchases',
    'can_edit_purchases',
    'can_delete_purchases',
  ].some((key) => permissions[key as keyof typeof permissions] !== undefined);
  const fullAccess = profile?.role === 'owner' || profile?.role === 'admin';
  return {
    sales: fullAccess || (explicitSplit ? permissions.can_read_sales === true : permissions.can_read_orders === true),
    purchases: fullAccess || (explicitSplit ? permissions.can_read_purchases === true : permissions.can_read_orders === true),
    legacyCombined: Boolean(fullAccess || (permissions.can_read_orders && !explicitSplit)),
  };
}

export function FarmDataProvider({ children }: { children: React.ReactNode }) {
  const { user, profile, activeTenantId } = useAuth();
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
  const loadGenRef = useRef(0);

  const resetAllTenantState = useCallback(() => {
    loadGenRef.current += 1;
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
  }, []);

  const refreshSummariesAndRecent = useCallback(async () => {
    if (!user || !activeTenantId || !profile || profile.tenantId !== activeTenantId) return;
    const targetTenantId = activeTenantId;
    const gen = loadGenRef.current;
    setLoading(true);
    try {
      const [sum, b, rec] = await Promise.all([
        getFarmSummaries(targetTenantId),
        getBatches(),
        getAllDailyRecords(),
      ]);
      if (gen !== loadGenRef.current) return;
      setSummaries(sum);
      setBatches(b);
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      setLoading(false);

      const [p, c, t, l, ord, pay] = await Promise.all([
        getProducts(),
        getCustomersVendors(),
        getTargetProduction(),
        fetchLookups(),
        getOrdersByAccess(resolveOrderAccessFlags(profile)),
        getAllPayments(),
      ]);
      if (gen !== loadGenRef.current) return;
      setProducts(p);
      setCustomers(c);
      setTargets(t);
      setLookups(l);
      setRecentOrders(ord);
      setRecentPayments(pay);
      setFullHistoryLoaded(true);
      const cfg = await getFarmConfigBundle(l, targetTenantId);
      if (gen !== loadGenRef.current) return;
      setFarmConfig(cfg);
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [user, activeTenantId, profile]);

  const loadFullHistory = useCallback(async () => {
    if (!user || !activeTenantId || !profile || profile.tenantId !== activeTenantId || fullHistoryLoaded) return;
    const gen = loadGenRef.current;
    setLoading(true);
    try {
      const [rec, ord, pay] = await Promise.all([
        fullDailyHistoryLoaded ? Promise.resolve(recentRecords) : getAllDailyRecords(),
        getOrdersByAccess(resolveOrderAccessFlags(profile)),
        getAllPayments(),
      ]);
      if (gen !== loadGenRef.current) return;
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      setRecentOrders(ord);
      setRecentPayments(pay);
      setFullHistoryLoaded(true);
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [user, activeTenantId, profile, fullHistoryLoaded, fullDailyHistoryLoaded, recentRecords]);

  const loadFullDailyHistory = useCallback(async () => {
    if (!user || !activeTenantId || !profile || profile.tenantId !== activeTenantId) return [];
    if (fullDailyHistoryLoaded) return recentRecords;
    const gen = loadGenRef.current;
    setLoading(true);
    try {
      const rec = await getAllDailyRecords();
      if (gen !== loadGenRef.current) return [];
      setRecentRecords(rec);
      setFullDailyHistoryLoaded(true);
      return rec;
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [user, activeTenantId, profile, fullDailyHistoryLoaded, recentRecords]);

  useEffect(() => {
    resetAllTenantState();
    if (!user || !activeTenantId || !profile || profile.tenantId !== activeTenantId) {
      setLoading(false);
      return;
    }
    const stopOutboxSync = startOutboxSync(activeTenantId);
    void refreshSummariesAndRecent();
    return () => {
      stopOutboxSync();
      stopBackgroundReadSync();
    };
  }, [user, activeTenantId, profile?.uid, profile?.tenantId, refreshSummariesAndRecent, resetAllTenantState]);

  useEffect(() => {
    if (!user || !activeTenantId || !profile || profile.tenantId !== activeTenantId) return;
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
  }, [user, activeTenantId, profile, refreshSummariesAndRecent]);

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
