import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import { browserLocalPersistence, connectAuthEmulator, getAuth, setPersistence, type Auth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  type Firestore,
} from 'firebase/firestore';

const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY || '';
const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || '';

export const isFirebaseConfigured = Boolean(envApiKey && envProjectId);

export const firebaseConfig = isFirebaseConfigured
  ? {
      apiKey: envApiKey,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
      projectId: envProjectId,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
      appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || '',
    }
  : {
      apiKey: 'unconfigured',
      authDomain: 'localhost',
      projectId: 'unconfigured',
    };

export const app: FirebaseApp = initializeApp(firebaseConfig);

export let analytics: Analytics | null = null;
if (
  isFirebaseConfigured &&
  typeof window !== 'undefined' &&
  import.meta.env.VITE_USE_EMULATOR !== 'true' &&
  firebaseConfig.measurementId
) {
  isSupported()
    .then((supported) => {
      if (supported) analytics = getAnalytics(app);
    })
    .catch(() => {});
}

export const auth: Auth = getAuth(app);

// Keep the Firebase Auth session in the browser's durable local storage. This
// survives refreshes and closing/reopening the browser until the user explicitly
// signs out or Firebase invalidates the session.
export const authPersistenceReady = setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.warn('[Auth] Could not enable browser-local persistence.', error);
});

// Enable Firestore IndexedDB offline persistence across tabs for mobile & desktop PWA
export const db: Firestore = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});

if (import.meta.env.VITE_USE_EMULATOR === 'true') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}
