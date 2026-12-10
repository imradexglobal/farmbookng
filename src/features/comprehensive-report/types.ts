import type { Batch, DailyRecord, FarmExpense, FeedStockAdjustment, Order, Payment, Product, StockMovement, TargetProduction } from '../../types/farm';

export type ReportSectionKey = 'summary' | 'production' | 'flock' | 'feed' | 'health' | 'sales' | 'finance' | 'expenses' | 'inventory' | 'balances';
export interface ReportTemplate {
  id: string;
  name: string;
  title: string;
  fromDate: string;
  toDate: string;
  batchIds: string[];
  unitNames: string[];
  sections: ReportSectionKey[];
  comments: string;
  comparePrevious: boolean;
}
export interface ReportData {
  batches: Batch[]; records: DailyRecord[]; orders: Order[]; payments: Payment[]; products: Product[]; targets: TargetProduction[];
  expenses: FarmExpense[]; feedAdjustments: FeedStockAdjustment[]; movements: StockMovement[];
}
export interface ReportRow { label: string; value: string | number; detail?: string }
export interface ReportSection { key: ReportSectionKey; title: string; rows: ReportRow[] }
