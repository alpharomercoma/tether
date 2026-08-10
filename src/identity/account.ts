/**
 * Optional Google sign-in.
 *
 * This is cosmetic, and the app says so. With no backend to verify an ID token against,
 * anyone could hand the page any token — signing in proves nothing about who you are.
 * What it actually buys is a name and a picture, so the other device reads as "Alpha's
 * phone" rather than "Android phone".
 *
 * Trust comes from the QR pairing and the safety code. Nothing here gates a transfer,
 * and everything works signed out and offline.
 *
 * Firebase is used rather than raw Google Identity Services because it keeps a refresh
 * token in IndexedDB and renews the session by itself. Since third-party cookies went
 * away, a static site has no reliable way to do that on its own.
 */
import type { User } from 'firebase/auth'

export interface Account {
  name: string
  email: string
  photoUrl: string | null
}

/**
 * Firebase config is not secret — these values ship in every Firebase web app and are
 * safe in a public bundle. Sign-in simply stays off when they are absent.
 */
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

/** Whether this build was given a Firebase project to talk to. */
export const signInAvailable = Boolean(
  config.apiKey && config.authDomain && config.projectId,
)

/** Loaded on demand so an unconfigured build never pays for the Firebase SDK. */
async function auth() {
  const [{ initializeApp, getApps }, authModule] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ])

  const app = getApps()[0] ?? initializeApp(config)
  return { ...authModule, instance: authModule.getAuth(app) }
}

const toAccount = (user: User): Account => ({
  name: user.displayName ?? user.email ?? 'Signed in',
  email: user.email ?? '',
  photoUrl: user.photoURL,
})

/**
 * Reports the signed-in account, now and whenever it changes. Returns a function that
 * stops listening. Calls back with null immediately when sign-in is not configured.
 */
export function watchAccount(onChange: (account: Account | null) => void): () => void {
  if (!signInAvailable) {
    onChange(null)
    return () => {}
  }

  let stop = () => {}
  let cancelled = false

  void auth()
    .then(({ onAuthStateChanged, instance }) => {
      if (cancelled) return
      stop = onAuthStateChanged(instance, user => onChange(user ? toAccount(user) : null))
    })
    .catch(() => onChange(null))

  return () => {
    cancelled = true
    stop()
  }
}

export async function signIn(): Promise<void> {
  const { GoogleAuthProvider, signInWithPopup, instance } = await auth()
  await signInWithPopup(instance, new GoogleAuthProvider())
}

export async function signOut(): Promise<void> {
  const { signOut: firebaseSignOut, instance } = await auth()
  await firebaseSignOut(instance)
}
