import { initializeApp, getApps } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { createUserWithEmailAndPassword, getAuth, signOut } from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "YOUR_API_KEY",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "YOUR_PROJECT.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "YOUR_PROJECT_ID",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "YOUR_PROJECT.appspot.com",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "000000000000",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:000000000000:web:xxxxxxxx",
};

const placeholder = (value: string) => value.includes("YOUR_") || value.startsWith("your_") || value === "000000000000";

export const firebaseReady = !placeholder(firebaseConfig.apiKey) && !placeholder(firebaseConfig.projectId);

export function ensureFirebase() {
  if (firebaseReady) return;
  const error = new Error("Firebase is not configured") as Error & { code: string };
  error.code = "auth/invalid-api-key";
  throw error;
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const db = getFirestore(app);
export const auth = getAuth(app);

export async function createStaffAuthUser(email: string, password: string) {
  ensureFirebase();
  const secondaryApp =
    getApps().find((item) => item.name === "staff-creator") ?? initializeApp(firebaseConfig, "staff-creator");
  const secondaryAuth = getAuth(secondaryApp);
  const credential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
  const uid = credential.user.uid;
  await signOut(secondaryAuth);
  return uid;
}

export default app;
