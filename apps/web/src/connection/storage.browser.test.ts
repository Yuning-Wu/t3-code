import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

import { projectFaviconCache } from "../assets/projectFaviconCache";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../test-fixtures";
import * as ConnectionStorage from "./storage";

describe("IndexedDB shell cache", () => {
  it.effect("restores the shell and multi-chunk text without waiting for icons", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("shell-icons");
      const snapshot = {
        schemaVersion: 1,
        snapshotSequence: 3,
        projects: [],
        threads: [],
        archivedThreads: [],
      } as const;
      yield* cache.saveShell(environmentId, snapshot);
      // Vary each line so even the compressed payload spans more than one chunk.
      const text = Array.from({ length: 32_768 }, (_, i) => `会话📝${i}`).join("\n");
      const { threadId, visibleTurnItems } = makeStreamingTimelineFixture(text);
      const base = makeThreadProjectionFixture();
      const projection = {
        ...base,
        thread: {
          ...base.thread,
          id: threadId,
          lineage: { ...base.thread.lineage, rootThreadId: threadId },
        },
        turnItems: visibleTurnItems.map((row) => row.item),
        visibleTurnItems,
      };
      yield* cache.saveThread(environmentId, { snapshotSequence: 3, projection });
      const icons = Promise.withResolvers<void>();
      const hydrate = vi.spyOn(projectFaviconCache, "hydrate").mockReturnValue(icons.promise);
      try {
        const [shell, thread] = yield* Effect.all(
          [cache.loadShell(environmentId), cache.loadThread(environmentId, threadId)],
          { concurrency: "unbounded" },
        );
        expect(shell).toEqual(Option.some(snapshot));
        const rows = Option.getOrThrow(thread).projection.visibleTurnItems;
        expect(rows.at(-1)?.item).toMatchObject({ type: "assistant_message", text });
        expect(hydrate).toHaveBeenCalledOnce();
      } finally {
        icons.resolve();
        hydrate.mockRestore();
        yield* cache.clear(environmentId);
      }
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});

describe("IndexedDB query cache", () => {
  it.effect("round trips per environment and clears with the environment", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const first = EnvironmentId.make("query-first");
      yield* store.save(first, "pr", "cached");
      expect(yield* store.load(first, "pr")).toEqual(Option.some("cached"));
      expect(yield* store.load(EnvironmentId.make("query-second"), "pr")).toEqual(Option.none());
      yield* (yield* Persistence.EnvironmentCacheStore).clear(first);
      expect(yield* store.load(first, "pr")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});

describe("IndexedDB thread cache", () => {
  it.effect("a background save fills a missing copy and replaces only an older one", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-background-save");
      const projection = makeThreadProjectionFixture();
      const sequenceAfter = (snapshotSequence: number, wanted = true) =>
        cache
          .saveThreadIfNewer(environmentId, { snapshotSequence, projection }, () => wanted)
          .pipe(
            Effect.andThen(cache.loadThread(environmentId, projection.thread.id)),
            Effect.map(Option.map((snapshot) => snapshot.snapshotSequence)),
          );
      expect(yield* sequenceAfter(11, false)).toEqual(Option.none());
      expect(yield* sequenceAfter(11)).toEqual(Option.some(11));
      yield* cache.saveThread(environmentId, { snapshotSequence: 12, projection });
      expect(yield* sequenceAfter(11)).toEqual(Option.some(12));
      expect(yield* sequenceAfter(13)).toEqual(Option.some(13));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("a background save replaces a copy from before the server's backup was restored", () =>
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      const environmentId = EnvironmentId.make("thread-restored-backup");
      const projection = makeThreadProjectionFixture();
      yield* cache.saveThread(environmentId, {
        snapshotSequence: 500,
        eventLogId: "log-before-restore",
        projection,
      });
      const restored = { snapshotSequence: 100, eventLogId: "log-restored", projection };
      yield* cache.saveThreadIfNewer(environmentId, restored, () => true);
      const saved = yield* cache.loadThread(environmentId, projection.thread.id);
      expect(Option.map(saved, (snapshot) => snapshot.snapshotSequence)).toEqual(Option.some(100));
      yield* cache.clear(environmentId);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});
