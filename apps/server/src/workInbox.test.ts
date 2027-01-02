import { assert, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { WorkInboxSnapshot } from "@t3tools/contracts/server";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeSnapshots } from "./workInbox.ts";

const assistant = ThreadId.make("assistant");
const linked = ThreadId.make("linked");
const other = ThreadId.make("other");
const item = {
  id: 1,
  title: "task",
  reason: "",
  progress: "",
  threadId: linked,
  runId: RunId.make("old"),
  nativePending: false,
  notionPage: null,
};
const initial: WorkInboxSnapshot = {
  unavailable: false,
  omitted: 0,
  items: [],
  desk: { threadId: assistant, omitted: 0, items: [{ ...item, state: "idle" }], recent: [] },
};

type Change = Pick<OrchestrationV2DomainEvent, "type" | "threadId">;

it.effect("shares one coalesced read for linked runs and tracks the latest inbox membership", () =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<Change>();
    const emitted = yield* Queue.unbounded<WorkInboxSnapshot>();
    let current = initial;
    let reads = 0;
    const snapshots = yield* makeSnapshots(
      Effect.sync(() => {
        reads++;
        return current;
      }),
      Stream.fromQueue(events),
      assistant,
    );
    assert.equal(reads, 0);
    const consumer = yield* snapshots.pipe(
      Stream.runForEach((value) => Queue.offer(emitted, value)),
      Effect.forkScoped,
    );
    assert.deepStrictEqual(yield* Queue.take(emitted), initial);
    yield* Stream.runHead(snapshots);
    yield* Queue.offer(events, { type: "run.created", threadId: other });
    yield* Queue.offer(events, { type: "provider-turn.updated", threadId: linked });
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 1);

    current = {
      ...initial,
      items: [{ ...item, id: 2, threadId: other }],
      desk: {
        ...initial.desk!,
        items: [{ ...item, runId: RunId.make("new"), state: "running" }],
      },
    };
    yield* Queue.offer(events, { type: "run.created", threadId: linked });
    yield* Queue.offer(events, { type: "run.updated", threadId: linked });
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 2);
    assert.deepStrictEqual(yield* Queue.clear(emitted), [current]);

    yield* Queue.offer(events, { type: "runtime-request.updated", threadId: other });
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 3);
    assert.deepStrictEqual(yield* Queue.clear(emitted), []);
    current = { ...initial, desk: { ...initial.desk!, items: [] } };
    yield* Queue.offer(events, { type: "run.updated", threadId: assistant });
    yield* TestClock.adjust("1 second");
    assert.deepStrictEqual(yield* Queue.clear(emitted), [current]);
    yield* Queue.offer(events, { type: "run.updated", threadId: linked });
    yield* TestClock.adjust("29 seconds");
    assert.equal(reads, 4);
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 5);
    yield* Fiber.interrupt(consumer);
    yield* TestClock.adjust("1 minute");
    assert.equal(reads, 5);
  }).pipe(Effect.scoped),
);

it.effect("keeps one pending refresh while an inbox read is in flight", () =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<Change>();
    const first = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let reads = 0;
    const snapshots = yield* makeSnapshots(
      Effect.gen(function* () {
        reads++;
        if (reads === 1) yield* Deferred.await(first);
        if (reads === 2) {
          yield* Deferred.await(release);
          return { ...initial, items: [{ ...item, threadId: other }] };
        }
        return initial;
      }),
      Stream.fromQueue(events),
      assistant,
    );
    yield* snapshots.pipe(Stream.runDrain, Effect.forkScoped);
    yield* TestClock.adjust(0);
    yield* Queue.offer(events, { type: "run.created", threadId: linked });
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 1);
    yield* Deferred.succeed(first, undefined);
    yield* TestClock.adjust("1 second");
    // The second read is about to reveal a link that the first snapshot did not have.
    yield* Queue.offer(events, { type: "run.updated", threadId: other });
    yield* Queue.offer(events, { type: "runtime-request.updated", threadId: other });
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 2);
    yield* Deferred.succeed(release, undefined);
    yield* TestClock.adjust("1 second");
    assert.equal(reads, 3);
  }).pipe(Effect.scoped),
);
