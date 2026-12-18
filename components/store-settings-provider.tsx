"use client";

import { useEffect } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db, firebaseReady } from "@/lib/firebase";
import {
  DEFAULT_STORE_SETTINGS,
  formatStoreTitle,
  mergeStoreSettings,
  useStoreSettings,
  type StoreSettings,
} from "@/lib/store-settings";

export function StoreSettingsProvider({ children }: { children: React.ReactNode }) {
  const setSettings = useStoreSettings((state) => state.setSettings);
  const settings = useStoreSettings((state) => state.settings);

  useEffect(() => {
    if (!firebaseReady) {
      setSettings(DEFAULT_STORE_SETTINGS);
      return;
    }
    const unsub = onSnapshot(
      doc(db, "settings", "store"),
      (snap) => {
        if (!snap.exists()) {
          setSettings(DEFAULT_STORE_SETTINGS);
          return;
        }
        setSettings(mergeStoreSettings(snap.data() as Partial<StoreSettings>));
      },
      () => {
        setSettings(DEFAULT_STORE_SETTINGS);
      },
    );
    return () => unsub();
  }, [setSettings]);

  useEffect(() => {
    document.title = formatStoreTitle(settings);
  }, [settings]);

  return children;
}
