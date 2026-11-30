"use client";

import { create } from "zustand";
import type { User as FirebaseUser } from "firebase/auth";
import type { User } from "@/types";
import { firebaseReady } from "@/lib/firebase";

type SessionState = {
  authUser: FirebaseUser | null;
  profile: User | null;
  ready: boolean;
  setSession: (authUser: FirebaseUser | null, profile: User | null) => void;
};

export const useSession = create<SessionState>((set) => ({
  authUser: null,
  profile: null,
  ready: !firebaseReady,
  setSession: (authUser, profile) => set({ authUser, profile, ready: true }),
}));
