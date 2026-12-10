# Agent Prompt: Upgrade Farm Book Ng to Secure Multi-Tenant Farms

Copy everything in the block below into the coding agent that will work on this project.

---

## ROLE AND GOAL

You are a senior full-stack engineer specializing in React, TypeScript, Firebase Authentication, Firestore security, and safe data migrations. Upgrade the existing **Farm Book Ng** application from a single-farm system into a secure multi-tenant farm-management SaaS foundation: multiple independent farms can register, have their own users and settings, and manage their own poultry operations within the same app.

Work in the existing local project. Keep it a plain local React/Vite project; do not replace it with a managed website framework. Do not deploy, publish, change live Firebase data, or run a production migration. The existing data backfill script is a prepared artifact only and must not be run against production without the owner’s separate explicit go-ahead.

Treat this as an implementation task, not merely a design exercise. First inspect the repository and produce a concise phased plan; then implement as much of the approved local change as possible, test it with Firebase emulators, and report any remaining deployment/migration steps separately. Preserve all existing farm-management workflows and data semantics.

## WHAT THE EXISTING APP ACTUALLY DOES

The app is React 19, TypeScript, and Vite, using one Firebase project (`farmbookng`) with Firebase Authentication and Firestore. Firestore has persistent IndexedDB caching and the app uses local-first cache reads plus snapshot listeners.

Current authentication is in `src/contexts/AuthContext.tsx`. It signs users in by email or a global username, reads a global `users/{uid}` profile, and grants global admin access to a hard-coded owner email. Public sign-up is currently restricted to that email. Staff invitations, usernames, roles, permissions, unit assignments, and email verification are already implemented and must not be casually broken.

Core farm data currently lives in **shared root collections**, not under a farm path. These include:

- `batches`, `dailyRecords`, `targetProduction`
- `products`, `stockMovements`, `feedStockAdjustments`
- `customersVendors`, `orders`, `payments`, `expenses`
- `staff`, `lookups`, `farmConfig`, `summaries`, `auditLogs`

`farmConfig` uses singleton document IDs such as `info`, `settings`, `structure`, and `sections`. `summaries` currently uses the singleton ID `farmTotals`. `lookups` contains named documents, including configuration-like entries. The current root `users/{uid}` and `usernames/{username}` collections are identity/login data, while `staff` is farm business data. Review all direct Firestore access, not only `src/services/firestoreService.ts`; some code accesses Firestore directly.

Current rules in `firestore.rules` check sign-in, global role/permissions, and (for some production data) unit assignment. **They do not isolate records by farm. Do not allow registration of a second farm until every farm-data read/write and the rules enforce tenant membership.**

Important schema caveat: `Batch.farmId` already exists as a legacy numeric business field in `src/types/farm.ts`. Do not repurpose or overwrite it. Use a new, unambiguous string key named `tenantId` for the owning farm.

`src/contexts/FarmDataContext.tsx` owns cached farm data and refresh listeners. `src/services/firestoreService.ts` contains most data access and summary transactions. `src/services/farmConfigService.ts` manages the singleton farm configuration. `src/services/staffAuthService.ts` provisions staff accounts and global username mappings. `src/App.tsx` owns route guards. `firebase.json` currently configures Firestore rules/indexes, Hosting, and Auth/Firestore emulators; there are no existing Cloud Functions in the `functions` folder.

## REQUIRED TENANT MODEL

Use a clearly scoped Firestore model, preferably:

```text
farms/{tenantId}                         // farm metadata and ownerUid
farms/{tenantId}/members/{uid}            // role, active/invite status, permissions, unit scope
farms/{tenantId}/batches/{docId}
farms/{tenantId}/dailyRecords/{docId}
farms/{tenantId}/targetProduction/{docId}
farms/{tenantId}/products/{docId}
farms/{tenantId}/stockMovements/{docId}
farms/{tenantId}/feedStockAdjustments/{docId}
farms/{tenantId}/customersVendors/{docId}
farms/{tenantId}/orders/{docId}
farms/{tenantId}/payments/{docId}
farms/{tenantId}/expenses/{docId}
farms/{tenantId}/staff/{docId}
farms/{tenantId}/lookups/{docId}
farms/{tenantId}/farmConfig/{docId}
farms/{tenantId}/summaries/{docId}
farms/{tenantId}/auditLogs/{docId}
```

Every farm-owned data document must also carry `tenantId: string` equal to the `{tenantId}` path segment. Validate that value in Firestore rules on create/update. Use the path as the primary isolation boundary; do not rely only on a client-side query filter or a user-supplied tenant ID.

Keep root `users/{uid}` and `usernames/{username}` strictly for authentication/global identity if still needed. Farm roles and permissions must be read from `farms/{tenantId}/members/{uid}` and apply only within that farm. Do not use an email address embedded in client code as a tenant-wide or platform-wide admin override. If a platform-level super-admin is retained, it must be separately and explicitly server-managed (e.g. a trusted custom claim), not inferred from email in UI code or rules.

User accounts may belong to one or more farms. After authentication, resolve only memberships the signed-in UID is authorized to access; show a farm chooser when they have multiple active memberships. Store an active farm selection only after validating its membership. A farm owner must not gain access to another farm by guessing its ID.

## IMPLEMENTATION WORK

### 1. Registration, onboarding, and farm switching

- Replace the single hard-coded owner-only sign-up path with a secure registration/onboarding flow: create an account, verify email, then create a farm and its first owner membership. Do not expose farm data to unverified or non-member users.
- Farm creation and owner membership creation must be atomic and protected. Use a carefully rules-validated client batch/transaction with `getAfter`, or add a callable Cloud Function if the current trust boundary requires server-side provisioning. If you add Cloud Functions, include local emulator setup and tests, but do not deploy them.
- Generate a stable, collision-resistant tenant ID. Enforce/handle duplicate farm codes or slugs safely; never use the farm name alone as a security boundary.
- Implement sign-in for users with multiple farm memberships, a farm switcher, and a clear farm identity in the shell/header. Preserve existing email and username login where feasible. Global username uniqueness can remain global, but username resolution must not grant farm membership.
- Preserve invite acceptance, deactivation, role/permission changes, email verification, unit assignments, and existing staff workflows, but scope those operations to the selected farm.

### 2. Tenant-scoped data access

- Add a single, typed, fail-closed tenant-scoped Firestore reference/helper layer. It must reject reads/writes if there is no validated active tenant. Do not scatter hand-built root paths through pages.
- Refactor every farm-owned read, write, delete, transaction, listener, cache key, audit write, and summary update to the selected tenant’s subcollections. Include queries and direct refs in components, imports, exports, staff services, all finance and inventory services, and configuration/setup pages.
- Ensure summary counters are tenant-specific; migrate `summaries/farmTotals` to the farm’s `summaries/farmTotals`, rather than sharing one summary across farms.
- Keep business record IDs local to a tenant’s subcollection so two farms can independently use the same batch/order/product/customer IDs. Retain current record IDs inside each farm’s path.
- Add `tenantId` to all newly created/updated tenant-owned documents. Preserve existing fields and the numeric `Batch.farmId` business field exactly.
- Preserve existing sales, purchases, customers/payments, stock, expenses, reports, validation, audit, and offline behavior. Review transactions that read multiple documents so every referenced document and summary is from the same tenant.

### 3. Security rules (mandatory before enabling a second farm)

- Replace global farm-data permissions with path-scoped membership checks for `farms/{tenantId}` and its subcollections. Require an active, accepted membership for reads; enforce role/permission checks for writes; retain production-unit authorization but scope the unit membership and batch lookups to the same tenant.
- Validate `request.resource.data.tenantId == tenantId` on create and update, prevent changing a document’s tenant, and ensure the resource tenant matches the path on reads/updates/deletes.
- Protect owner/admin/member management so a farm member cannot add themselves as owner/admin, alter another farm’s membership, or grant permissions they do not hold. New farm creation must only be possible for its authenticated creator, with a corresponding owner membership created atomically.
- Keep root legacy farm-data collections inaccessible to normal clients after cutover; do not leave fallback rules that allow cross-tenant reads. Root `users` and `usernames` must have narrowly scoped identity rules.
- Add emulator rule tests proving that Farm A cannot read, list, create, update, or delete Farm B data even if it knows document IDs, and that missing/wrong `tenantId` is rejected. Test each major permission path and legacy unit restrictions.

### 4. Tenant-aware client state and offline cache

- Make `FarmDataContext` depend on the validated active tenant. On sign-out, membership change, or farm switch, immediately clear all current farm state and stop old listeners before fetching anything for the next farm.
- Ensure every listener/query is tenant-path scoped. Do not rely on clearing Firestore’s persistent IndexedDB cache as the security barrier; path scoping plus rules is required. Test account/farm switches on a reused browser session and ensure stale data is never rendered or used to calculate summaries.
- Include tenant ID in any app-managed cache/sync keys and ensure failed membership resolution leaves the app in a closed/empty state.

### 5. Backfill and rollout

Use the prepared script `migration/backfill_legacy_farm_to_tenant.mjs` as the intended migration shape. It reads legacy root collections, copies them to `farms/{tenantId}/{collection}/{docId}`, adds `tenantId`, seeds `farms/{tenantId}/members/{uid}` from existing `users/{uid}` profiles, and leaves the legacy source documents untouched. It defaults to dry-run and has conflict/idempotence checks. Review it for compatibility with the final schema and extend it only as needed; do not silently replace its safety controls.

The script’s tenant-owned collection allowlist is: `auditLogs`, `batches`, `customersVendors`, `dailyRecords`, `expenses`, `farmConfig`, `feedStockAdjustments`, `lookups`, `orders`, `payments`, `products`, `staff`, `stockMovements`, `summaries`, and `targetProduction`. Root `users` are copied into tenant membership documents, not into farm data; `usernames` remain global login lookup data. Preserve every source field; add `tenantId`; do not rename or overwrite `Batch.farmId`.

Prepare an explicit staged runbook:

1. Verify a Firestore export/backup and identify the current owner’s Firebase Auth UID and current farm name/code.
2. Run rules and application tests against the Auth/Firestore emulators.
3. Run the backfill in read-only dry-run mode and inspect counts/conflicts/oversized documents.
4. Obtain explicit operator approval before any production apply. The coding agent must not supply credentials, access production, run `--apply` against production, delete source records, deploy rules/functions, or deploy hosting.
5. Apply the script only after the owner approves the exact farm ID, owner UID, project, and dataset; verify copied counts.
6. Cut over the app to tenant paths and deploy tenant-enforcing rules before accepting new farms. Keep legacy root records for rollback until a separate retention decision.

If the current single-farm app is deployed against live Firestore, note any migration sequencing constraint that avoids either exposing old data to new tenants or locking out the existing farm while clients update.

### 6. Types, rules, indexes, and documentation

- Update `src/types/farm.ts` and related types with tenant metadata and farm membership types without changing the meaning of existing fields.
- Update Firestore indexes for any tenant-scoped queries that need composites. Update `firebase.json` only if emulator/function configuration is actually needed.
- Document the new data model, registration flow, owner/member role model, tenant switching, local emulator workflow, migration commands, rollback approach, and production deployment sequence.

## ACCEPTANCE CRITERIA

Do not call the work complete unless all of the following hold:

1. Two farms can register independently and receive separate farm settings, summaries, staff, customers, transactions, inventory, expenses, targets, lookups, and audit logs.
2. Farm A users cannot view or mutate Farm B data through UI, direct Firestore SDK calls, list queries, known IDs, or cached state.
3. A user can belong to multiple farms and switch farms; the shell shows the active farm and the app clears/reloads state safely.
4. Existing Farm Book authentication, invitations, roles/permissions, unit scoping, offline-first behavior, validation, finance, inventory, and existing reports still work for the migrated farm.
5. Duplicate business document IDs across farms are valid and do not collide.
6. Backfill dry-run does not write; emulator apply is idempotent; a repeat dry-run recognizes the copies; conflicts and oversized docs stop before any writes; legacy roots are unchanged; `Batch.farmId` stays unchanged.
7. Firestore rules emulator tests cover cross-tenant allow/deny behavior and registration/member escalation attempts.
8. TypeScript, all existing unit tests, new tenant/rules tests, and production build pass. If rules tests require a separate emulator command, document and run it locally.
9. No production data migration, Firebase rules/functions/hosting deployment, billing setup, or public release has been performed.

## REPORT BACK

Finish with:

- A brief architecture summary and a list of the main files changed.
- The exact emulator/test/build commands and their results.
- Whether registration and multi-farm switching are fully implemented or what remains.
- Any unresolved risks, especially offline cache behavior, rule/index deployment, identity/username handling, and migration conflicts.
- A separate production migration/deployment checklist requiring the farm owner’s approval. Do not claim production readiness just because the UI works.

---
