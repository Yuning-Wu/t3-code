import { EnvironmentShells } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";

import * as MobileDatabase from "../persistence/mobile-database";
import { connectionAtomRuntime } from "../connection/runtime";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";

export interface EnvironmentClientCacheSummary {
  readonly environmentId: EnvironmentId;
  readonly recordCount: number;
  readonly payloadBytes: number;
  readonly kinds: Readonly<Partial<Record<MobileDatabase.ClientCacheKind, number>>>;
}

export interface ClientCacheSummary {
  readonly recordCount: number;
  readonly payloadBytes: number;
  readonly environments: ReadonlyArray<EnvironmentClientCacheSummary>;
}

export type ClientCacheClearScope =
  | { readonly type: "all" }
  | { readonly type: "environment"; readonly environmentId: EnvironmentId };

function aggregateCacheSummary(
  rows: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly kind: MobileDatabase.ClientCacheKind;
    readonly recordCount: number;
    readonly payloadBytes: number;
  }>,
): ClientCacheSummary {
  const environments = new Map<EnvironmentId, EnvironmentClientCacheSummary>();
  let recordCount = 0;
  let payloadBytes = 0;

  for (const row of rows) {
    recordCount += row.recordCount;
    payloadBytes += row.payloadBytes;
    const current = environments.get(row.environmentId) ?? {
      environmentId: row.environmentId,
      recordCount: 0,
      payloadBytes: 0,
      kinds: {},
    };
    environments.set(row.environmentId, {
      environmentId: row.environmentId,
      recordCount: current.recordCount + row.recordCount,
      payloadBytes: current.payloadBytes + row.payloadBytes,
      kinds: { ...current.kinds, [row.kind]: row.recordCount },
    });
  }

  return {
    recordCount,
    payloadBytes,
    environments: [...environments.values()],
  };
}

export const clientCacheSummaryAtom = connectionAtomRuntime
  .atom(
    MobileDatabase.MobileDatabase.pipe(
      Effect.flatMap((database) => database.inspectCaches),
      Effect.map(aggregateCacheSummary),
    ),
  )
  .pipe(Atom.withLabel("mobile:client-cache:summary"));

export const clearClientCacheAtom = connectionAtomRuntime
  .fn((scope: ClientCacheClearScope, get) =>
    Effect.gen(function* () {
      const shells = yield* EnvironmentShells.EnvironmentShells;
      const database = yield* MobileDatabase.MobileDatabase;
      if (scope.type === "all") {
        yield* shells.invalidateCache();
        yield* Effect.promise(() => projectFaviconDatabaseCache.clearAll());
        yield* database.clearAllCaches;
      } else {
        yield* shells.invalidateCache(scope.environmentId);
        yield* Effect.promise(() =>
          projectFaviconDatabaseCache.clearEnvironment(scope.environmentId),
        );
        yield* database.clearEnvironmentCache(scope.environmentId);
      }
      get.refresh(clientCacheSummaryAtom);
    }),
  )
  .pipe(Atom.withLabel("mobile:client-cache:clear"));
