# Comprehensive Farm Performance Report

This folder owns the configurable report generator used from the **Daily WhatsApp Reports** page. Keep report-only aggregation and presentation here. Do not change `farmCalculations.ts`, the daily report formulas, or summary write logic to add a report feature.

## Files and responsibilities

- `types.ts`: report sections, template configuration and report inputs.
- `calculations.ts`: pure as-of/date-range filtering and report aggregation. It reuses existing flock and egg-target calculations where applicable.
- `ComprehensiveReportBuilder.tsx`: date/scope/section controls, previous-period comparison, permission checks, lazy optional data loading, template storage, preview and PDF export.
- `DailyReportPage.tsx`: only registers the comprehensive report tab; the three WhatsApp messages remain separate.
- `firestoreService.ts`: `getAllStockMovements` provides the cache-first complete stock ledger only when the inventory section is selected.

## Data map and formulas

| Report area | Source | Rule |
| --- | --- | --- |
| Flock / batch | `batches`, approved `dailyRecords` | Existing `computeBatchDailyBalances`: received birds, daily outs, reconciliation and actual headcount checkpoints. Sales are excluded from biological losses. |
| Eggs / target | `dailyRecords.eggProduction`, `targetProduction` | 30 eggs per crate; target comes from the configured week-specific target and the batch opening flock for that day. No target is invented when missing. |
| Feed use | `dailyRecords.feedUsage` | `bagUsed` is canonical stock quantity; one bag is 25 kg for display. Never sum `bagUsed` and `kilogramsUsed` together. |
| Feed stock | Posted `Purchase` order items where category is Feed, dated feed adjustments, daily feed use | Purchases and adjustments through report end date minus usage through report end date. Lot IDs must match across purchase and usage rows. |
| Sales | Posted `Sale` and `Return` orders | Return value is subtracted from sales; draft and cancelled orders are excluded. Invoice amount is the recorded order total. |
| Payments and balances | Dated payments plus posted orders | Payment date and order date are cut off at the selected end date; use existing invoice allocation/legacy matching helper for outstanding invoices. |
| Expenses | `expenses` | Sum `amount` by `expenseDate`; batch-linked expenses are included only for selected batches, unlinked expenses remain farm-wide. |
| Other inventory | `stockMovements` | Displays ledger quantities, not a historical value estimate. Sign conventions are movement-type based. |
| Medication / vaccines | `dailyRecords.medicationUsage` | Sum quantities by stored category. Vaccine schedule, dosage plan and administered product details are limited to the fields saved on usage rows. |

Daily records in pending approval state are excluded. Records with no approval state are treated as approved for compatibility with historical records. Draft and cancelled orders are excluded. Date bounds are inclusive. All records are filtered to the user’s assigned unit scope before aggregation.

## Known limits in the current data model

- Order items have no `batchId`. Egg product names can sometimes identify a pen, but the report must not attribute sales to a specific batch when multiple batches use that pen.
- Lab records store bird removals, not lab test names/results. The app has medication use categories, not vaccination schedules.
- Products do not consistently store expiry or transfer details. The report cannot invent expiry, transfer, or reorder history.
- Older stock entries may predate immutable movement records. Inventory quantities are shown only from recorded ledger events; historical inventory valuation is omitted.
- Farm configuration is a single farm document. Do not add a multi-farm selector unless the app gains an actual farm registry and authorized farm scope.
- There is no revenue/expense budget target. Do not show percentage achievement for an unconfigured target or label revenue less expenses as net profit.

## Permissions and reads

Section visibility is gated by the corresponding `hasPerm` permission. Production data is filtered by `hasUnitAccess`. Existing context data is reused for core sections. Expenses, feed adjustments and stock movements are requested only when the corresponding selected section needs them, using the same cache-first Firestore service. Do not add broad reads in the app startup path for this report.

Saved templates are report options only and are stored in localStorage under a key scoped to the signed-in UID. They contain no farm records and do not change the Firestore schema.

## Future change checklist

When adding or changing report content:

1. Update `SECTION_OPTIONS` and `ReportSectionKey` in `calculations.ts` / `types.ts`.
2. Map the source collection and relationship here before adding a read; use existing context/cache data where possible.
3. Check read permission and unit scope before loading or calculating it.
4. Add a pure calculation to `calculations.ts`; reuse a shared app calculation only if the report needs the exact same business rule. Keep report-only alternatives isolated here.
5. Add the section to the preview and PDF flow, and update the data map/formula/limitations above.
6. Check date cutoffs, pending/draft/cancelled handling, duplicate counting, zero denominators, offline cache behavior, and staff permission scope.
7. Validate with known records and build the app. Do not make a report fix by mutating historical records or changing unrelated summary calculations.
