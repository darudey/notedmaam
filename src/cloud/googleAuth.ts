import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/** Minimum necessary scope: access ONLY the dedicated folder & files managed by this app. */
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
] as const;

export interface GoogleAccountProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const resolvedFirebaseConfig = {
  ...firebaseConfig,
  ...(env.VITE_FIREBASE_API_KEY ? { apiKey: env.VITE_FIREBASE_API_KEY } : {}),
  ...(env.VITE_FIREBASE_AUTH_DOMAIN ? { authDomain: env.VITE_FIREBASE_AUTH_DOMAIN } : {}),
  ...(env.VITE_FIREBASE_PROJECT_ID ? { projectId: env.VITE_FIREBASE_PROJECT_ID } : {}),
  ...(env.VITE_FIREBASE_STORAGE_BUCKET ? { storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET } : {}),
  ...(env.VITE_FIREBASE_MESSAGING_SENDER_ID
    ? { messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID }
    : {}),
  ...(env.VITE_FIREBASE_APP_ID ? { appId: env.VITE_FIREBASE_APP_ID } : {}),
};

export const FIREBASE_PROJECT_ID = resolvedFirebaseConfig.projectId;
export const FIREBASE_AUTH_DOMAIN = resolvedFirebaseConfig.authDomain;

const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
const auth: Auth = getAuth(app);
auth.useDeviceLanguage();

export interface FormattedAuthError {
  code?: string;
  message: string;
  actionLabel?: string;
  actionUrl?: string;
}

export function formatGoogleAuthError(err: unknown): FormattedAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : undefined;
  const rawMsg = err instanceof Error ? err.message : '';

  if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
    const host =
      typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'this domain';
    const settingsUrl = `https://console.firebase.google.com/project/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/authentication/settings`;
    return {
      code: 'auth/unauthorized-domain',
      message: `Domain "${host}" is not authorized yet in Firebase project "${FIREBASE_PROJECT_ID}". Add "${host}" under Authentication → Settings → Authorized domains, then try signing in again.`,
      actionLabel: 'Open Firebase Authorized Domains',
      actionUrl: settingsUrl,
    };
  }

  if (code === 'auth/popup-closed-by-user' || rawMsg.includes('popup-closed-by-user')) {
    return {
      code: 'auth/popup-closed-by-user',
      message: 'Google sign-in was cancelled before completion.',
    };
  }

  if (code === 'auth/cancelled-popup-request' || rawMsg.includes('cancelled-popup-request')) {
    return {
      code: 'auth/cancelled-popup-request',
      message: 'A Google sign-in window is already open. Finish or close it, then try again.',
    };
  }

  if (code === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
    return {
      code: 'auth/popup-blocked',
      message:
        'Pop-up was blocked by your browser. Allow pop-ups for this site (on iPad Safari: Settings → Safari → Block Pop-ups off) and tap Sign in again.',
    };
  }

  if (code === 'auth/network-request-failed' || rawMsg.includes('network-request-failed')) {
    return {
      code: 'auth/network-request-failed',
      message: 'Network error while reaching Google Sign-In. Check your connection and try again.',
    };
  }

  if (code === 'auth/operation-not-allowed' || rawMsg.includes('operation-not-allowed')) {
    return {
      code: 'auth/operation-not-allowed',
      message: `Google Sign-In is not enabled in Firebase Authentication for project "${FIREBASE_PROJECT_ID}".`,
    };
  }

  return {
    code,
    message: rawMsg || 'Could not connect to Google Drive.',
  };
}

function createGoogleProvider(forceAccountPicker = false): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  if (forceAccountPicker) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

// Strictly in-memory OAuth access token cache — NEVER persisted to localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function toAccountProfile(user: User): GoogleAccountProfile {
  return {
    uid: user.uid,
    displayName: user.displayName || user.email?.split('@')[0] || 'Google Account',
    email: user.email || '',
    photoURL: user.photoURL || null,
  };
}

/**
 * Initialize Firebase Auth state listener.
 * Clears the in-memory access token automatically when signed out.
 */
export function initGoogleAuth(
  onAuthSuccess?: (profile: GoogleAccountProfile, token: string) => void,
  onNeedsAuth?: (signedInProfile: GoogleAccountProfile | null) => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const profile = toAccountProfile(user);
      if (cachedAccessToken) {
        onAuthSuccess?.(profile, cachedAccessToken);
      } else if (!isSigningIn) {
        // User session restored by Firebase, but OAuth Drive access token is in-memory only -> prompt reconnect.
        cachedAccessToken = null;
        onNeedsAuth?.(profile);
      }
    } else {
      cachedAccessToken = null;
      onNeedsAuth?.(null);
    }
  });
}

/**
 * Interactive Google Sign-In (must be called directly from a user click/tap for iPad Safari popup compatibility).
 */
export async function googleSignIn(options?: {
  forceAccountPicker?: boolean;
}): Promise<{ profile: GoogleAccountProfile; accessToken: string }> {
  isSigningIn = true;
  try {
    const provider = createGoogleProvider(Boolean(options?.forceAccountPicker));
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Drive access permission was not returned. Please try again.');
    }
    cachedAccessToken = credential.accessToken;
    return {
      profile: toAccountProfile(result.user),
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
}

export function getCurrentAuthProfile(): GoogleAccountProfile | null {
  const user = auth.currentUser;
  return user ? toAccountProfile(user) : null;
}

export async function googleSignOut(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
