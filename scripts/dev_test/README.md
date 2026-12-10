# Farm Book web test and deploy

## Local test using live Firebase

Run `Web-Test.bat`. It serves the web app locally at `http://localhost:3002` and connects to the configured live Firebase project. It requires internet access and your regular farm sign-in.

**This mode reads and writes live farm data.** Use it to check the local web build; avoid saving test transactions unless you intend to change the real farm records.

## Isolated offline test

Run `Web-Offline-Test.bat` to use local Auth and Firestore emulators instead of the live database. It imports `migration/autoxl_staging.db` into the emulator only. The script clears any `ADMIN_EMAIL` / `ADMIN_PASSWORD` variables before importing. Create a local emulator account using the farm owner email to get admin access; the emulator password is separate from the live account password.

The Firebase Emulator Suite requires **JDK 21 or newer**. The script uses Android Studio's bundled Java runtime when present, then checks the version. The first emulator run may need internet once to download emulator binaries; after they are cached, emulator services run locally. Keep the separate emulator window open while testing.

## Publish the web app

Run `Web-Deploy.bat`. It builds the current source and deploys **Hosting only** to the Firebase project selected in `.firebaserc`. It does not deploy Firestore rules or alter Firestore data. If login credentials have expired, run `firebase login --reauth`, finish the sign-in, then run the deploy script again.
