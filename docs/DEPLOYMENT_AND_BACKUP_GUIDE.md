# AutoxL Farm Solutions — Deployment, Migration & Backup Guide

## 1. Prerequisites
- Node.js 22+ (tested on v26.13.1)
- Python 3.10+ (for `.db` staging & reconciliation)
- Firebase CLI (`npm i -g firebase-tools`, tested on v15.36.0)
- A Firebase project with **Firestore** and **Authentication (Email/Password)** enabled.

## 2. Environment Configuration
Create `.env.local` in the project root:
```env
VITE_FIREBASE_API_KEY=your-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
VITE_FIREBASE_APP_ID=your-app-id
# Set to true only when running against local Firebase Emulators:
VITE_USE_EMULATOR=false
```

## 3. Historical Data Migration (`.accdb` → `.db` → Firestore)
1. **Stage Access to SQLite `.db`** (read-only copy; original `.accdb` is untouched):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File migration/1_extract_to_json.ps1
   python migration/2_build_and_reconcile_db.py
   ```
   Verify `migration/reconciliation_report.md` shows `ALL 24 TABLES MATCH 100%`.
2. **Dry-Run Firestore Transformation**:
   ```bash
   npm run migrate:dry
   ```
3. **Test on Firebase Emulator** (in one terminal `firebase emulators:start`, in another):
   ```bash
   npm run migrate:emulator
   ```
4. **Production Cutover**:
   ```bash
   set GOOGLE_APPLICATION_CREDENTIALS=path\to\serviceAccountKey.json
   set FIREBASE_PROJECT_ID=your-project-id
   npm run migrate:prod
   ```

## 4. Deploy Rules, Indexes & Web App
```bash
firebase deploy --only firestore:rules,firestore:indexes
npm run build
firebase deploy --only hosting
```

## 5. User & Role Provisioning (RBAC)
Create users in **Firebase Console → Authentication**, then create a matching document in Firestore `users/{uid}`:
```json
{
  "email": "manager@autoxlfarm.com",
  "displayName": "Farm Manager",
  "role": "manager",
  "active": true
}
```
Supported roles: `admin`, `manager`, `staff`, `accountant`.

## 6. Database Backup & Restoration Procedure
- **Automated Daily Cloud Backups (Recommended):** Enable **Firestore Scheduled Backups** in Google Cloud Console (`gcloud firestore backups schedules create --database="(default)" --recurrence=daily --retention=30d`).
- **On-Demand Export to GCS:**
  ```bash
  gcloud firestore export gs://your-backup-bucket/autoxl-$(date +%Y%m%d)
  ```
- **Restore from Backup:**
  ```bash
  gcloud firestore import gs://your-backup-bucket/autoxl-YYYYMMDD
  ```
- **Local `.db` Snapshot:** Keep `migration/autoxl_staging.db` archived as the immutable historical baseline from MS Access.
