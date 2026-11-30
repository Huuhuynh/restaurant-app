"use client";

import { useEffect } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db, firebaseReady } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import type { User } from "@/types";

const roles: User["role"][] = ["owner", "admin", "kitchen", "cashier"];

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const setSession = useSession((state) => state.setSession);

  useEffect(() => {
    if (!firebaseReady) {
      setSession(null, null);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setSession(null, null);
        return;
      }

      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        if (!snap.exists()) {
          setSession(user, null);
          return;
        }
        const data = snap.data();
        if (!roles.includes(data.role)) {
          setSession(user, null);
          return;
        }
        setSession(user, {
          id: snap.id,
          displayName: String(data.displayName ?? user.email ?? "Nhân viên"),
          email: String(data.email ?? user.email ?? ""),
          role: data.role,
          isActive: data.isActive !== false,
        });
      } catch {
        setSession(user, null);
      }
    });

    return () => unsub();
  }, [setSession]);

  return children;
}
