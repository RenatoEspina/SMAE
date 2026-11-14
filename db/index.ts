import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";

type D1RunResult = {
  success?: boolean;
  meta?: {
    changes?: number;
    last_row_id?: number;
  };
};

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<D1RunResult>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
  exec(query: string): Promise<unknown>;
}

export type AppDrizzleDatabase = DrizzleD1Database<typeof schema>;

let registeredWorkerDb: D1DatabaseLike | null = null;
let testOverrideSet = false;
let testD1Database: D1DatabaseLike | null = null;
let testForceRuntimeFallback = false;
let platformProxyPromise: Promise<D1DatabaseLike | null> | null = null;

export function registerWorkerEnv(env: unknown): void {
  if (!env || typeof env !== "object") return;
  const record = env as Record<string, unknown>;
  if (record.DB && typeof (record.DB as D1DatabaseLike).prepare === "function") {
    registeredWorkerDb = record.DB as D1DatabaseLike;
  }
  if (typeof process !== "undefined" && process.env) {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "string" && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

export function setD1DatabaseOverrideForTests(
  db: D1DatabaseLike | null,
  options?: { forceRuntimeFallback?: boolean },
): void {
  testOverrideSet = true;
  testD1Database = db;
  testForceRuntimeFallback = Boolean(options?.forceRuntimeFallback);
}

export function clearD1DatabaseOverrideForTests(): void {
  testOverrideSet = false;
  testD1Database = null;
  testForceRuntimeFallback = false;
}

export function isTestStorageMode(): boolean {
  if (testOverrideSet) {
    return !testForceRuntimeFallback && testD1Database === null;
  }
  return Boolean(typeof process !== "undefined" && process.env?.NODE_TEST_CONTEXT);
}

async function resolveCloudflareWorkersDb(): Promise<D1DatabaseLike | null> {
  try {
    const moduleName = "cloudflare:workers";
    const mod = (await import(/* @vite-ignore */ moduleName)) as {
      env?: { DB?: D1DatabaseLike };
    };
    if (mod?.env?.DB && typeof mod.env.DB.prepare === "function") {
      return mod.env.DB;
    }
  } catch {
    // Not running inside workerd or cloudflare:workers is unavailable.
  }
  return null;
}

async function resolveNodePlatformProxyDb(): Promise<D1DatabaseLike | null> {
  if (typeof process === "undefined" || process.env?.NODE_TEST_CONTEXT) {
    return null;
  }
  if (!platformProxyPromise) {
    platformProxyPromise = (async () => {
      try {
        const fsModule = "node:fs";
        const fs = (await import(/* @vite-ignore */ fsModule)) as typeof import("node:fs");
        const candidates = [
          "dist/server/wrangler.json",
          ".sites-runtime/wrangler.generated.json",
        ];
        const configPath = candidates.find((candidate) => fs.existsSync(candidate));
        const wranglerModule = "wrangler";
        const wrangler = (await import(/* @vite-ignore */ wranglerModule)) as {
          getPlatformProxy: (options: {
            configPath?: string;
            persist?: { path: string };
          }) => Promise<{ env?: { DB?: D1DatabaseLike } }>;
        };
        const proxy = await wrangler.getPlatformProxy({
          ...(configPath ? { configPath } : {}),
          persist: { path: ".wrangler/state/v3" },
        });
        if (proxy?.env?.DB && typeof proxy.env.DB.prepare === "function") {
          return proxy.env.DB;
        }
      } catch {
        // Wrangler platform proxy unavailable in this runtime.
      }
      return null;
    })();
  }
  return platformProxyPromise;
}

export async function resolveD1Database(): Promise<D1DatabaseLike | null> {
  if (testOverrideSet) {
    return testD1Database;
  }
  if (typeof process !== "undefined" && process.env?.NODE_TEST_CONTEXT) {
    return null;
  }
  if (registeredWorkerDb) {
    return registeredWorkerDb;
  }
  const cfDb = await resolveCloudflareWorkersDb();
  if (cfDb) {
    registeredWorkerDb = cfDb;
    return cfDb;
  }
  return resolveNodePlatformProxyDb();
}

export function getDb(): AppDrizzleDatabase {
  return drizzle((registeredWorkerDb ?? ({} as D1DatabaseLike)) as unknown as D1Database, {
    schema,
  });
}
