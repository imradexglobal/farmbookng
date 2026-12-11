# Farm Book Ng — Multi-Tenant Architecture, Local Emulator & Cutover Runbook

## 1. Tenant Data Model

All business and configuration data is isolated under `farms/{tenantId}` rather than root collections. Every farm-scoped document also stores a `tenantId: string` field matching its `{tenantId}` path segment, enforced by `firestore.rules` on create and update.

- **Root identity & discovery**
  - `users/{uid}` — Firebase Auth identity metadata (`uid`, `email`, `displayName`, `defaultTenantId`, `emailChangeRequest`, `lastSeenAt`). Never used to authorize farm data.
  - `usernames/{username}` — Global username-to-email lookup for sign-in (`username`, `uid`, `email`, `tenantId`, `active`). Exact document `get` is permitted for login resolution; `list` is restricted to `resource.data.uid == request.auth.uid`; writes require `canManageTenantUsers(tenantId)` (or verified self-sync on email change).
- **Farm root & access control**
  - `farms/{tenantId}` — Farm metadata (`tenantId`, `farmName`, `farmCode`, `ownerUid`, `status`, `schemaVersion`, `createdAt`, `updatedAt`). `list` is disabled (`allow list: if false`); `get` requires an active `farms/{tenantId}/members/{uid}` record.
  - `farms/{tenantId}/members/{uid}` — Per-farm membership, role (`owner`, `admin`, `manager`, `staff`, `accountant`), `active`, `inviteStatus`, granular `permissions`, `assignedUnitIds`, `authorizedUnits`, and `hasAllUnitsAccess`. Queried across farms by the user via `collectionGroup('members')` where `uid == request.auth.uid`.
  - `farms/{tenantId}/invites/{inviteId}` — Email-addressed staff invitations queried by the verified user via `collectionGroup('invites')` where `email == authEmailLower()` and `status == 'pending'`.
- **Farm business subcollections (`farms/{tenantId}/{subcollection}/{docId}`)**
  - Operations & livestock: `batches`, `dailyRecords`, `targetProduction`
  - Inventory & POS: `products`, `stockMovements`, `feedStockAdjustments`, `customersVendors`, `orders`, `payments`, `expenses`
  - People & config: `staff`, `lookups`, `farmConfig` (`info`, `settings`, `structure`, `sections`), `summaries` (`farmTotals`), `auditLogs`
  - Offline sync: `syncOperations`, `syncConflicts`

**Legacy `Batch.farmId` preservation:** `Batch.farmId` remains an untouched numeric business field from legacy data imports. Multi-tenant isolation uses only the string `tenantId` key and `farms/{tenantId}/...` document paths.

---

## 2. Registration, Email Verification & Farm Onboarding

1. **Sign-Up & Sign-In (`src/pages/LoginPage.tsx`, `src/contexts/AuthContext.tsx`)**
   - Any user can register with email and password (`signUp`), or sign in with email or username (`signIn`).
   - Unverified accounts are routed to `EmailVerificationPage` and blocked from reading or creating farm data (`hasVerifiedEmail()` in `firestore.rules`).
2. **Onboarding & Invite Acceptance (`src/pages/FarmOnboardingPage.tsx`, `src/services/tenantService.ts`)**
   - Verified users with no active memberships are routed to `/onboarding` (and authenticated users with an active workspace can also create additional farms at `/farms/new`).
   - `createFarmWithOwner` generates a unique `tenantId` (`farm_<slug>_<random>`) and commits an **atomic batch** writing `farms/{tenantId}` and `farms/{tenantId}/members/{uid}` (`role: 'owner'`, `hasAllUnitsAccess: true`). `firestore.rules` enforces `existsAfter`/`getAfter` so neither document can exist without the other, and `ownerUid` must equal `request.auth.uid`.
   - A second batch seeds starter `farmConfig/info`, `farmConfig/settings`, `farmConfig/structure`, `farmConfig/sections`, `summaries/farmTotals`, and updates `users/{uid}.defaultTenantId`.
3. **Pending Staff Invites (`acceptPendingFarmInvite`)**
   - Invitations matching the signed-in user's verified email appear on `/onboarding` and `/farms`.
   - `acceptPendingFarmInvite` atomically writes `farms/{tenantId}/members/{uid}`, marks `farms/{tenantId}/invites/{inviteId}` as `accepted`, and links `farms/{tenantId}/staff/{staffProfileId}` (when present).
   - `firestore.rules` validates that the new membership matches the pending invite's `role`, `permissions`, `assignedUnitIds`, `authorizedUnits`, and `hasAllUnitsAccess` so an invitee cannot escalate privileges on acceptance.

---

## 3. Roles, Permissions & Delegation Guardrails

- **Owners & Admins (`owner`, `admin`)**: Full access within their farm (`isAdminFast`). Only the farm owner (or an existing admin within rules bounds) manages owner-level membership changes; `farms/{tenantId}` metadata updates require an active tenant admin/owner and immutable `tenantId`/`ownerUid`.
- **Delegated Managers (`can_manage_users`)**: Non-admin user managers can invite/edit staff only within permissions (`nonAdminCreatePermsAllowed`, `nonAdminUpdatePermsAllowed`) and unit scopes (`nonAdminUnitGrantAllowed`) they already possess, and cannot create or modify `owner`/`admin` memberships.
- **Staff & Unit Isolation**: Unit-scoped roles restrict reads/writes on `dailyRecords` and `batches` via `isUnitAuthorizedFast(tenantId, unitId, unitName)`.

---

## 4. Farm Switching, Cache & Offline Outbox Isolation

- **Fail-Closed Path Helpers (`src/services/tenantPaths.ts`)**: `setActiveTenantContext(tenantId)` tracks the active farm in memory and notifies listeners. `requireActiveTenantId()`, `tenantCollection()`, and `tenantDoc()` throw if no farm is active or if IDs fail `TENANT_ID_PATTERN` / contain path separators.
- **Session & Listener Teardown (`src/contexts/AuthContext.tsx`, `src/contexts/FarmDataContext.tsx`, `src/App.tsx`)**:
  - Active farm preference is stored per UID (`farmbook.activeTenant.v1:{uid}`).
  - Switching farms via `FarmChooserPage` (`/farms`) or the `Layout` header switcher updates `activeTenantId`, remounts `Layout` via `key={activeTenantId}`, unsubscribes all Firestore snapshot listeners for the previous farm, clears in-memory state, and restarts listeners for the newly selected farm.
- **Offline Outbox & Drafts (`src/services/outboxService.ts`, `src/components/SyncStatusIndicator.tsx`)**:
  - Queued mutations stamp `tenantId` into both the operation envelope and document payload, scope idempotency keys by `${tenantId}:${businessKey}`, and flush/count pending operations per `tenantId` (`flushPromises` map keyed by `tenantId`).
  - Page drafts (`ProductionLogPage`) and saved report templates (`ComprehensiveReportBuilder`) are scoped by tenant ID and UID in `localStorage`.

---

## 5. Local Development & Emulator Testing

### Prerequisites
- Node.js 22+ and npm dependencies (`npm install`)
- **JDK 21+** (required by the Firebase Local Emulator Suite; verify with `java -version` or `node scripts/dev_test/check-java.mjs`)
- Firebase CLI (`firebase --version`)
- To execute the Firestore rules emulator test suite (`src/__tests__/firestore.rules.emulator.test.ts`), install `@firebase/rules-unit-testing` as a dev dependency in your test environment before running against the Firestore emulator.

### Commands
1. **Unit tests (non-emulator):**
   ```bash
   npx vitest run src/services/tenantPaths.test.ts src/services/tenantService.test.ts src/services/offlineSync.test.ts src/services/offlineSync.simulation.test.ts
   ```
   *(Note: `src/utils/__tests__/farmCalculations.test.ts` includes a historical reconciliation suite that expects `migration/autoxl_staging.db`, which is gitignored and only generated when running the local MS Access staging scripts.)*
2. **Type-check & build:**
   ```bash
   npm run lint
   npm run build
   ```
3. **Local Auth + Firestore Emulators (requires JDK 21+):**
   ```bash
   # Start Auth (9099) + Firestore (8080) emulators and run rules tests:
   firebase emulators:exec --only auth,firestore "npx vitest run src/__tests__/firestore.rules.emulator.test.ts"
   ```
   Or configure `.env.local` with `VITE_USE_EMULATOR=true` and run `firebase emulators:start --only auth,firestore` alongside `npm run dev`.

---

## 6. Legacy Single-Farm Migration & Production Cutover Runbook

> **Important Sequencing Constraint:** Do **not** deploy `firestore.rules` (which denies all legacy root collections) or publish the multi-tenant web app before running `migration/backfill_legacy_farm_to_tenant.mjs` for your existing farm. Otherwise existing users will immediately lose access to legacy root collections and have no `farms/{tenantId}/members/{uid}` membership.

### Step A — Back Up Production Data (Required)
Export the entire Firestore database to Google Cloud Storage and verify the export completes cleanly:
```bash
gcloud firestore export gs://YOUR_BACKUP_BUCKET/pre-multitenant-$(date +%Y%m%d)
```

### Step B — Deploy Composite & Collection-Group Indexes First
Indexes can be deployed safely while the single-farm app is still running:
```bash
firebase deploy --only firestore:indexes
```
Wait in Firebase Console → Firestore → Indexes until all `members`, `invites`, `dailyRecords`, `orders`, and `payments` indexes report **Enabled**.

### Step C — Rehearse Backfill on Emulator & Dry-Run Against Production
1. **Dry-run (read-only) against production** to inspect counts, check for destination conflicts, check document sizes (< 900 KiB), list unverified Firebase Auth members, and preview `usernames/{username}` stamping (pass `--owner-uid` or `--owner-email`):
   ```bash
   node migration/backfill_legacy_farm_to_tenant.mjs \
     --tenant-id farmbookng-legacy \
     --owner-email OWNER_EMAIL_OR_USE_OWNER_UID \
     --farm-name "Farm Book Ng" \
     --project-id YOUR_PROJECT_ID
   ```
2. **Emulator apply rehearsal** (with `firebase emulators:start --only auth,firestore`):
   ```bash
   node migration/backfill_legacy_farm_to_tenant.mjs \
     --tenant-id farmbookng-legacy \
     --owner-uid EMULATOR_OWNER_UID \
     --farm-name "Farm Book Ng" \
     --apply --emulator
   ```

### Step D — Coordinated Maintenance Window & Production Backfill
1. Announce a brief write freeze / maintenance window so no new writes land in legacy root collections during copy.
2. **Execute production backfill** (requires explicit owner authorization and verified GCS export; add `--verify-existing-auth-emails` if existing active Auth accounts are unverified and should be marked verified at cutover):
   ```bash
   node migration/backfill_legacy_farm_to_tenant.mjs \
     --tenant-id farmbookng-legacy \
     --owner-email OWNER_EMAIL \
     --farm-name "Farm Book Ng" \
     --project-id YOUR_PROJECT_ID \
     --apply \
     --confirm-backup \
     --confirm-project-id YOUR_PROJECT_ID \
     --confirm-tenant-id farmbookng-legacy \
     --verify-existing-auth-emails
   ```
3. **Re-run dry-run immediately** to confirm every collection shows `new: 0`, `alreadyCopied` matches `source`, and `usernames` show `0 to stamp`:
   ```bash
   node migration/backfill_legacy_farm_to_tenant.mjs \
     --tenant-id farmbookng-legacy \
     --owner-email OWNER_EMAIL \
     --farm-name "Farm Book Ng" \
     --project-id YOUR_PROJECT_ID
   ```
4. Confirm all migrated active users have `emailVerified: true` in Firebase Auth (either via `--verify-existing-auth-emails` above or by clicking their verification email), because `firestore.rules` requires `email_verified == true`.

### Step E — Deploy Tenant Security Rules & Multi-Tenant Web App
```bash
firebase deploy --only firestore:rules
npm run build
firebase deploy --only hosting
```

### Step F — Verification & Rollback
- **Post-cutover verification:** Sign in as the migrated owner (`EXISTING_OWNER_FIREBASE_UID`) and at least one non-admin staff member; verify existing batches, daily records, orders, customers, finance totals, and farm setup load under `farms/farmbookng-legacy`. Test creating a second independent farm on `/farms/new` with a fresh verified test account and confirm zero cross-farm visibility.
- **Rollback plan:** `backfill_legacy_farm_to_tenant.mjs` leaves all legacy root collections intact. If an urgent rollback is required before new tenant-only data diverges:
  1. Re-deploy the previous single-farm `firestore.rules` and previous web Hosting release (`firebase hosting:clone` or rebuild prior commit).
  2. Do not delete `farms/{tenantId}` until post-mortem analysis is complete.
- **Legacy cleanup (deferred):** Keep legacy root collections untouched for an observation window after cutover; delete them only via a separate audited cleanup script after confirming stability.
