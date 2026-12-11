import {
  clearD1DatabaseOverrideForTests,
  isTestStorageMode,
  resolveD1Database,
  setD1DatabaseOverrideForTests,
  type D1DatabaseLike,
} from "@/db";
import { createD1StoragePorts } from "./d1";
import { createMemoryStoragePorts } from "./memory";
import type { StoragePorts } from "./types";

export * from "./types";
export { createD1StoragePorts } from "./d1";
export { createMemoryStoragePorts } from "./memory";

const memoryPorts: StoragePorts = createMemoryStoragePorts();
let cachedD1Source: D1DatabaseLike | null = null;
let cachedD1Ports: StoragePorts | null = null;
let warnedMissingDb = false;

const restartListeners = new Set<() => void>();

export function onSimulatedRestart(listener: () => void): void {
  restartListeners.add(listener);
}

export async function getStoragePorts(): Promise<StoragePorts> {
  const d1 = await resolveD1Database();
  if (d1) {
    if (cachedD1Source !== d1 || !cachedD1Ports) {
      cachedD1Source = d1;
      cachedD1Ports = createD1StoragePorts(d1);
    }
    return cachedD1Ports;
  }

  if (!isTestStorageMode() && !warnedMissingDb) {
    warnedMissingDb = true;
    console.warn(
      "[smae] Binding D1 (DB) no disponible; usando almacenamiento en memoria.",
    );
  }
  return memoryPorts;
}

export function setD1DatabaseForTests(
  db: D1DatabaseLike | null,
  options?: { forceRuntimeFallback?: boolean },
): void {
  setD1DatabaseOverrideForTests(db, options);
  cachedD1Source = null;
  cachedD1Ports = null;
}

export function useMemoryStorageForTests(): void {
  clearD1DatabaseOverrideForTests();
  cachedD1Source = null;
  cachedD1Ports = null;
}

export function simulateRestartForTests(): void {
  cachedD1Source = null;
  cachedD1Ports = null;
  for (const listener of restartListeners) {
    listener();
  }
}

export function resetStorageWarningForTests(): void {
  warnedMissingDb = false;
}

export async function resetAllStorageForTests(): Promise<void> {
  const ports = await getStoragePorts();
  await Promise.all([
    ports.students.clear(),
    ports.sessions.clear(),
    ports.documents.clear(),
    ports.settings.clear(),
    ports.chatHistory.clearAll(),
  ]);
  for (const listener of restartListeners) {
    listener();
  }
}
