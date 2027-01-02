import { Persistence } from "@t3tools/client-runtime/platform";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentShells } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** Drops the cached shell, threads and server config of each environment through the cache store. */
export const clearEnvironmentCaches = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:client-cache:clear",
  concurrency: { mode: "singleFlight", key: () => "clear" },
  execute: Effect.fn("NitroCache.clearEnvironments")(function* (
    environmentIds: ReadonlyArray<EnvironmentId>,
  ) {
    const store = yield* Persistence.EnvironmentCacheStore;
    const shells = yield* EnvironmentShells.EnvironmentShells;
    for (const environmentId of environmentIds) {
      yield* shells.invalidateCache(environmentId);
      yield* store.clear(environmentId);
    }
  }),
});
