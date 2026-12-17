"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Мини-стор поверх localStorage, безопасный для SSR/гидрации.
 */
export function createLocalStore<T>(
  key: string,
  initial: T,
  parse: (raw: unknown) => T = (raw) => raw as T,
) {
  const listeners = new Set<() => void>();
  let cachedRaw: string | null | undefined = undefined;
  let cachedVal: T = initial;

  const read = (): T => {
    if (typeof window === "undefined") return initial;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      /* ignore */
    }
    if (raw === cachedRaw) return cachedVal;
    cachedRaw = raw;
    try {
      cachedVal = raw ? parse(JSON.parse(raw)) : initial;
    } catch {
      cachedVal = initial;
    }
    return cachedVal;
  };

  const write = (value: T) => {
    const raw = JSON.stringify(value);
    try {
      window.localStorage.setItem(key, raw);
    } catch {
      /* ignore */
    }
    cachedRaw = raw;
    cachedVal = value;
    listeners.forEach((l) => l());
  };

  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) cb();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(cb);
      window.removeEventListener("storage", onStorage);
    };
  };

  function useStore(): [T, (v: T | ((prev: T) => T)) => void] {
    const value = useSyncExternalStore(subscribe, read, () => initial);
    const set = useCallback((v: T | ((prev: T) => T)) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(read()) : v;
      write(next);
    }, []);
    return [value, set];
  }

  return { read, write, useStore };
}

/* ------------------------------ Настройки ------------------------------- */

export type Theme = "light" | "dark" | "amoled" | "catppuccin";

export type Settings = {
  theme: Theme;
  appendExt: boolean;
  rememberHistory: boolean;
  shareName: boolean;
  stripExif: boolean;
  showThumbs: boolean;
  longId: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  appendExt: true,
  rememberHistory: true,
  shareName: false,
  stripExif: true,
  showThumbs: true,
  longId: false,
};

export const settingsStore = createLocalStore<Settings>(
  "kappa:settings",
  DEFAULT_SETTINGS,
  (raw) => ({ ...DEFAULT_SETTINGS, ...(raw as Partial<Settings>) }),
);

/* ------------------------------- История -------------------------------- */

export type HistoryEntry = {
  id: string;
  ext: string;
  name: string;
  size: number;
  mime: string;
  deleteToken: string;
  ts: number;
};

export const historyStore = createLocalStore<HistoryEntry[]>(
  "kappa:history",
  [],
  (raw) => (Array.isArray(raw) ? (raw as HistoryEntry[]) : []),
);

/* ----------------------------- Журнал ошибок ---------------------------- */

export type ErrorEntry = { ts: number; msg: string };

export const errorStore = createLocalStore<ErrorEntry[]>(
  "kappa:errors",
  [],
  (raw) => (Array.isArray(raw) ? (raw as ErrorEntry[]) : []),
);
