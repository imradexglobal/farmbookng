# Offline-first sync and conflict resolution

## What is now in the codebase

`src/services/offlineSync.ts` provides the deterministic core needed before changing every form and Firestore write:

- Every installation gets a stable `deviceId` stored locally.
- Every operation gets a Lamport clock version `{ lamport, deviceId, operationId }`.
- Operation IDs are deterministic for a device/clock/value combination, so replaying the same queued write is harmless.
- A business idempotency key can collapse two offline creates that represent the same real-world record.
- Deletes are tombstones, not immediate absence. An older offline edit cannot resurrect a deleted record.
- Concurrent operations produce an explicit conflict record and use the same total ordering on every device: Lamport clock, then device ID, then operation ID.
- The resolver is operation-based, so it does not try to merge mutable aggregate summaries from two devices.

The tests in `src/services/offlineSync.test.ts` cover replay, equal-clock tie-breaking, concurrent edit reporting, delete-vs-stale-edit, and duplicate business keys.

`src/services/outboxService.ts` now provides the application integration: operations are persisted in IndexedDB, uploaded to `syncOperations`, retried on reconnect, and consumed from the remote operation stream. Deterministic conflicts are written to `syncConflicts`; the winning operation is best-effort projected back to its canonical collection. The authenticated farm data lifecycle starts and stops this worker automatically.

Run `npm.cmd run test:offline-sync` for the production gate simulation. It delivers operations from multiple devices in 200 randomized orders and verifies identical records, identical conflict sets, duplicate replay safety, duplicate business-key collapse, causal out-of-order delivery, deterministic concurrent winners, and tombstone protection.

## The important design decision

Do not use Firestore's mutable `summaries/farmTotals` document as the source of truth for offline writes. Two devices can each read the same summary, apply a different local delta, and later overwrite one another. That is a lost update even when Firestore offline persistence is working correctly.

The source of truth should be immutable operations/events. For each business entity, store an operation with:

```text
operationId, entity, recordId, kind, payload,
idempotencyKey, baseVersion, version, actorUid, createdAt
```

The materialized collections and summaries are projections rebuilt from accepted operations. A summary may be cached for speed, but it must be rebuildable and must never be the only copy of a financial, flock, stock, or payment change.

## Business keys that must be chosen explicitly

A random document ID is not a duplicate-prevention strategy. Each form must supply a business key:

- daily record: `batchId + recordDate`
- payment: farm/party scope + payment number
- expense: farm scope + expense number
- order: farm scope + purchase/invoice number
- batch: farm scope + registration ID or batch ID
- product/customer/staff: the existing stable numeric ID or account key
- stock movement: source operation ID + item index + movement type

If two devices create the same business key, keep the winner selected by the deterministic version order and retain the loser as a reviewable conflict. Do not silently sum two payments or two orders.

## Remaining production hardening

The current app already enables Firestore IndexedDB persistence and a PWA service worker. That makes the shell and Firestore queue available offline, but it does not by itself provide the guarantees above. The remaining integration work is:

1. Move summary rebuilding to a trusted server projector. The current client projector is best-effort and cannot bypass Firestore security rules.
2. Add a visible sync state: `Local only`, `Pending`, `Synced`, and `Conflict requires review`.
3. Add administrator conflict-resolution actions that choose a winner and record the decision as a new operation; never edit or delete historical operations.
4. Test the deployed rules and multi-device behavior with the Firebase emulator before production rollout.
5. Keep authorization in the operation acceptance path. Offline UI may show a pending local change, but it must not claim server acceptance until the server verifies the user's permissions.

## What “100% offline” can and cannot mean

The app can be fully usable without internet for data entry, local reads, validation, and queued operations. Authentication, permission changes, server acceptance, cross-device convergence, and conflict review cannot be proven while disconnected. The UI must therefore label local writes as pending and preserve the outbox until the server acknowledges them.

This is stronger than last-write-wins on Firestore documents because it is deterministic, replay-safe, delete-safe, and auditable. It also makes the hard cases explicit instead of pretending that a cached mutable summary is authoritative.
