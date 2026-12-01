import { initializeApp, getApps, getApp, FirebaseOptions } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import sandboxConfig from '../../firebase-applet-config.json';

function readEnv(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function resolveFirebaseSetup(): { config: FirebaseOptions; firestoreDatabaseId?: string } {
  if (
    import.meta.env.VITE_FIREBASE_API_KEY &&
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN &&
    import.meta.env.VITE_FIREBASE_PROJECT_ID &&
    import.meta.env.VITE_FIREBASE_APP_ID
  ) {
    const apiKey = readEnv(import.meta.env.VITE_FIREBASE_API_KEY);
    const authDomain = readEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
    const projectId = readEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID);
    const appId = readEnv(import.meta.env.VITE_FIREBASE_APP_ID);
    const storageBucket = readEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
    const messagingSenderId = readEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
    const firestoreDatabaseId = readEnv(import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID);

    if (!apiKey || !authDomain || !projectId || !appId) {
      throw new Error('Firebase environment variables cannot be whitespace-only.');
    }

    const prodConfig: FirebaseOptions = {
      apiKey,
      authDomain,
      projectId,
      appId,
      ...(storageBucket ? { storageBucket } : {}),
      ...(messagingSenderId ? { messagingSenderId } : {}),
    };
    return {
      config: prodConfig,
      // Production defaults to "(default)" unless VITE_FIREBASE_FIRESTORE_DATABASE_ID is explicitly provided
      firestoreDatabaseId: firestoreDatabaseId || undefined,
    };
  }

  const apiKey = readEnv(import.meta.env.VITE_FIREBASE_API_KEY);
  const authDomain = readEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
  const projectId = readEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID);
  const storageBucket = readEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
  const messagingSenderId = readEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
  const appId = readEnv(import.meta.env.VITE_FIREBASE_APP_ID);
  const firestoreDatabaseId = readEnv(import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID);

  const hasAnyEnv = Boolean(
    apiKey || authDomain || projectId || storageBucket || messagingSenderId || appId || firestoreDatabaseId
  );

  if (hasAnyEnv) {
    const missing: string[] = [];
    if (!apiKey) missing.push('VITE_FIREBASE_API_KEY');
    if (!authDomain) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
    if (!projectId) missing.push('VITE_FIREBASE_PROJECT_ID');
    if (!appId) missing.push('VITE_FIREBASE_APP_ID');
    throw new Error(
      `Incomplete Firebase environment configuration. Missing: ${missing.join(', ')}`
    );
  }

  // Fallback strictly for AI Studio Sandbox when no VITE_FIREBASE_* env vars are defined
  const fallbackConfig: FirebaseOptions = {
    apiKey: sandboxConfig.apiKey,
    authDomain: sandboxConfig.authDomain,
    projectId: sandboxConfig.projectId,
    storageBucket: sandboxConfig.storageBucket,
    messagingSenderId: sandboxConfig.messagingSenderId,
    appId: sandboxConfig.appId,
  };

  return {
    config: fallbackConfig,
    firestoreDatabaseId: readEnv(sandboxConfig.firestoreDatabaseId) || undefined,
  };
}

const { config: firebaseConfig, firestoreDatabaseId } = resolveFirebaseSetup();

export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);
export const db = firestoreDatabaseId
  ? getFirestore(app, firestoreDatabaseId)
  : getFirestore(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Connection test on boot
export async function testFirestoreConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase client is offline. Please check your network and Firebase configuration.');
    }
  }
}
testFirestoreConnection();
