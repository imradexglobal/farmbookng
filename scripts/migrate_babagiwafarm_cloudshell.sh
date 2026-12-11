#!/usr/bin/env bash
set -euo pipefail

# Babagiwa Farm — Live Cutover Script for Google Cloud Shell
# Run from the project root after:
#   1) gcloud auth login && gcloud config set project farmbookng
#   2) gcloud auth application-default login && gcloud auth application-default set-quota-project farmbookng
#   3) npx firebase-tools login --no-localhost

PROJECT_ID="farmbookng"
TENANT_ID="babagiwafarm"
FARM_NAME="Babagiwa Farm"
OWNER_EMAIL="adebowaleabdulwasiu.00@gmail.com"
BACKUP_BUCKET="${BACKUP_BUCKET:-gs://farmbookng.firebasestorage.app/backups}"
BACKUP_PATH="${BACKUP_BUCKET}/pre-multitenant-$(date +%Y%m%d-%H%M%S)"

echo "==> 1. Checking project dependencies..."
if [ ! -d node_modules/firebase-admin ]; then
  npm install
fi

echo "==> 2. Setting Google Cloud project to ${PROJECT_ID}..."
gcloud config set project "${PROJECT_ID}" >/dev/null
export GOOGLE_CLOUD_PROJECT="${PROJECT_ID}"

if [ "${SKIP_GCS_BACKUP:-false}" != "true" ]; then
  echo "==> 3. Exporting Firestore backup to ${BACKUP_PATH}..."
  gcloud firestore export "${BACKUP_PATH}" --project="${PROJECT_ID}"
else
  echo "==> 3. Skipping GCS export because SKIP_GCS_BACKUP=true."
fi

echo "==> 4. Deploying Firestore indexes..."
npx --yes firebase-tools deploy --only firestore:indexes --project "${PROJECT_ID}"

echo "==> 5. Running backfill for ${FARM_NAME} (${TENANT_ID})..."
node migration/backfill_legacy_farm_to_tenant.mjs \
  --tenant-id "${TENANT_ID}" \
  --owner-email "${OWNER_EMAIL}" \
  --farm-name "${FARM_NAME}" \
  --project-id "${PROJECT_ID}" \
  --apply \
  --confirm-backup \
  --confirm-project-id "${PROJECT_ID}" \
  --confirm-tenant-id "${TENANT_ID}" \
  --verify-existing-auth-emails

echo "==> 6. Verifying backfill idempotency (dry-run check)..."
node migration/backfill_legacy_farm_to_tenant.mjs \
  --tenant-id "${TENANT_ID}" \
  --owner-email "${OWNER_EMAIL}" \
  --farm-name "${FARM_NAME}" \
  --project-id "${PROJECT_ID}"

echo "==> 7. Deploying multi-tenant Firestore security rules..."
npx --yes firebase-tools deploy --only firestore:rules --project "${PROJECT_ID}"

echo "==> 8. Checking .env.local and building Hosting..."
if [ ! -f .env.local ] && [ -z "${VITE_FIREBASE_API_KEY:-}" ]; then
  echo "ERROR: .env.local is missing in this directory. Create .env.local with VITE_FIREBASE_* before building."
  exit 1
fi
npm run build
npx --yes firebase-tools deploy --only hosting --project "${PROJECT_ID}"

echo "==> Done! Babagiwa Farm (${TENANT_ID}) is now live on the multi-tenant architecture."
