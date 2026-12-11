"use client";

import { useState } from "react";

export const TOKEN_STORAGE_KEY = "llm-bridge.app-token";

export interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function authHeaders(token: string): Record<string, string> {
  const trimmed = token.trim();
  return trimmed ? { Authorization: `Bearer ${trimmed}` } : {};
}

export function readStoredAdminToken(storage?: TokenStorage | null): string {
  try {
    if (storage) {
      return storage.getItem(TOKEN_STORAGE_KEY)?.trim() ?? "";
    }
    if (typeof window === "undefined") return "";
    const fromLocal = window.localStorage.getItem(TOKEN_STORAGE_KEY)?.trim() ?? "";
    if (fromLocal) return fromLocal;
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function writeStoredAdminToken(token: string, storage?: TokenStorage | null): void {
  const trimmed = token.trim();
  try {
    if (storage) {
      if (trimmed) storage.setItem(TOKEN_STORAGE_KEY, trimmed);
      else storage.removeItem(TOKEN_STORAGE_KEY);
      return;
    }
    if (typeof window === "undefined") return;
    if (trimmed) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or security restrictions.
  }
}

export interface UseAdminTokenState {
  token: string;
  tokenDraft: string;
  showTokenDialog: boolean;
  tokenError: string;
  authRequired: boolean;
  headers: Record<string, string>;
  setTokenDraft: (value: string) => void;
  setShowTokenDialog: (open: boolean) => void;
  setTokenError: (message: string) => void;
  setAuthRequired: (required: boolean) => void;
  applyToken: (nextToken: string) => string;
  clearToken: (reason?: string) => void;
  handleUnauthorized: (message?: string) => void;
}

export function useAdminToken(): UseAdminTokenState {
  const [token, setToken] = useState(() => readStoredAdminToken());
  const [tokenDraft, setTokenDraft] = useState(() => readStoredAdminToken());
  const [showTokenDialog, setShowTokenDialog] = useState(false);
  const [tokenError, setTokenError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);

  function applyToken(nextToken: string): string {
    const trimmed = nextToken.trim();
    writeStoredAdminToken(trimmed);
    setToken(trimmed);
    setTokenDraft(trimmed);
    setTokenError("");
    return trimmed;
  }

  function clearToken(reason = "") {
    writeStoredAdminToken("");
    setToken("");
    setTokenDraft("");
    if (reason) setTokenError(reason);
  }

  function handleUnauthorized(message = "La clave de administración no es válida o es requerida.") {
    writeStoredAdminToken("");
    setToken("");
    setTokenDraft("");
    setAuthRequired(true);
    setTokenError(message);
    setShowTokenDialog(true);
  }

  return {
    token,
    tokenDraft,
    showTokenDialog,
    tokenError,
    authRequired,
    headers: authHeaders(token),
    setTokenDraft,
    setShowTokenDialog,
    setTokenError,
    setAuthRequired,
    applyToken,
    clearToken,
    handleUnauthorized,
  };
}
