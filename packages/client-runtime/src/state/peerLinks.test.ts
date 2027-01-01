import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  PeerLinkThreadReadError,
  type PeerLinkSubscribeThreadInput,
  type PeerLinkSummary,
} from "@t3tools/contracts/peerLink";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as TestClock from "effect/testing/TestClock";
import * as Story from "../../testkit/story/Story.ts";
import { makeAtomRuntime } from "../../testkit/story/Runner.ts";
import { RelayConnectionTarget } from "../connection/model.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { EMPTY_RELAY_ENVIRONMENT_DISCOVERY_STATE } from "../relay/discovery.ts";
import { createLinkedDeviceImport } from "./linkedDevices.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type { LinkedThreadView } from "../linkedThread.ts";
import { resolveClientHandoffOptions } from "../handoffRequest.ts";
import type { RpcSession } from "../rpc/session.ts";
import { v2MessageRow, v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import { createPeerLinkEnvironmentAtoms, linkThroughRoutes } from "./peerLinks.ts";

// regression: #40544 earlier messages vanished when a linked thread's view opened again
it.effect(
  "keeps loaded messages when a linked thread retries and reopens on the same snapshot",
  () =>
    Effect.gen(function* () {
      const recent = v2MessageRow("Recent message", 2);
      const older = v2MessageRow("Earlier message", 1);
      const snapshot = (historyCursor: string): OrchestrationV2ThreadStreamItem => ({
        kind: "snapshot",
        snapshotSequence: 7,
        snapshotHash: "a".repeat(64),
        projection: { ...v2Projection, turnItems: [recent.item], visibleTurnItems: [recent] },
        historyCursor,
        hasMoreHistory: true,
      });
      const subscriptions = yield* Queue.unbounded<{
        ifSnapshotMatches: string | null | undefined;
        items: Queue.Queue<OrchestrationV2ThreadStreamItem, PeerLinkThreadReadError>;
        stopped: Deferred.Deferred<void>;
      }>();
      const requested: string[] = [];
      const client = {
        [WS_METHODS.peerLinksSubscribeThread]: ({
          ifSnapshotMatches,
        }: PeerLinkSubscribeThreadInput) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const items = yield* Queue.unbounded<
                OrchestrationV2ThreadStreamItem,
                PeerLinkThreadReadError
              >();
              const stopped = yield* Deferred.make<void>();
              yield* Effect.addFinalizer(() => Deferred.succeed(stopped, undefined));
              yield* Queue.offer(subscriptions, { ifSnapshotMatches, items, stopped });
              return Stream.fromQueue(items);
            }),
          ),
        [WS_METHODS.peerLinksThreadHistoryPage]: ({ cursor }: { cursor: string }) =>
          Effect.sync((): OrchestrationV2ThreadHistoryPage => {
            requested.push(cursor);
            return cursor === "before-recent"
              ? {
                  snapshotSequence: 7,
                  items: [older],
                  nextCursor: "before-earlier",
                  hasMoreHistory: true,
                }
              : { snapshotSequence: 7, items: [], nextCursor: null, hasMoreHistory: false };
          }),
      } as unknown as RpcSession["client"];
      const target = {
        environmentId: EnvironmentId.make("via"),
        input: { environmentId: EnvironmentId.make("linked"), threadId: v2ThreadId },
      };
      const supervisor = EnvironmentSupervisor.of({
        target: { environmentId: target.environmentId, label: "Via" },
        session: yield* SubscriptionRef.make(Option.some({ client })),
      } as unknown as EnvironmentSupervisor["Service"]);
      const environment = EnvironmentRegistry.of({
        followStream: (_id, stream) =>
          Stream.provideService(stream, EnvironmentSupervisor, supervisor),
      } as Pick<EnvironmentRegistry["Service"], "followStream"> as EnvironmentRegistry["Service"]);
      const links = createPeerLinkEnvironmentAtoms(
        Atom.runtime(Layer.succeed(EnvironmentRegistry, environment)),
      );
      const registry = yield* Effect.acquireRelease(
        Effect.sync(() => AtomRegistry.make()),
        (registry) => Effect.sync(() => registry.dispose()),
      );
      const views = yield* Queue.unbounded<LinkedThreadView>();
      const open = () =>
        registry.subscribe(links.threadView(target), (result) => {
          if (AsyncResult.isSuccess(result)) Queue.offerUnsafe(views, result.value);
        });
      const visibleMessages = (view: LinkedThreadView) =>
        view.thread.projection?.visibleTurnItems.map((row) => row.sourceItemId);

      const unmount = open();
      const first = yield* Queue.take(subscriptions);
      expect(first.ifSnapshotMatches).toBeNull();
      yield* Queue.offer(first.items, snapshot("before-recent"));
      (yield* Queue.take(views)).loadEarlier();
      yield* Queue.take(views); // Loading.
      expect(visibleMessages(yield* Queue.take(views))).toEqual([
        older.sourceItemId,
        recent.sourceItemId,
      ]);
      const unreachable = new PeerLinkThreadReadError({
        reason: "unreachable",
        label: "Linked",
        message: "The linked machine is temporarily unreachable.",
      });
      yield* Queue.fail(first.items, unreachable);
      expect((yield* Queue.take(views)).error).toBe(unreachable);

      registry.refresh(links.threadView(target));
      yield* TestClock.adjust(0);
      const retry = yield* Queue.poll(subscriptions);
      if (Option.isNone(retry)) throw new Error("Refresh did not start a new linked thread read");
      yield* Queue.offer(retry.value.items, snapshot("before-recent"));
      const recovered = yield* Queue.take(views).pipe(
        Effect.repeat({ until: (view) => view.error === null }),
      );
      expect(visibleMessages(recovered)).toEqual([older.sourceItemId, recent.sourceItemId]);

      unmount();
      yield* Deferred.await(retry.value.stopped);

      open();
      const reopened = yield* Queue.take(subscriptions);
      expect(reopened.ifSnapshotMatches).toBe("a".repeat(64));
      yield* Queue.offer(reopened.items, { kind: "synchronized" });
      const resumed = yield* Queue.take(views);
      expect(resumed.thread).toEqual(recovered.thread);
      expect(visibleMessages(resumed)).toEqual([older.sourceItemId, recent.sourceItemId]);
      // Paging goes on from where the closed view stopped, without reading the same page again.
      expect(resumed.thread.historyCursor).toBe("before-earlier");
      expect(requested).toEqual(["before-recent"]);

      // A snapshot of another window replaces the rows held for the old one.
      yield* Queue.offer(reopened.items, snapshot("new-window"));
      const refreshed = yield* Queue.take(views);
      expect(visibleMessages(refreshed)).toEqual([recent.sourceItemId]);
      expect(refreshed.thread.historyCursor).toBe("new-window");
    }).pipe(Effect.scoped),
);

const now = DateTime.makeUnsafe("2026-11-20T00:00:00.000Z");
const id = (value: string) => EnvironmentId.make(value);

const link = (target: string, overrides: Partial<PeerLinkSummary> = {}): PeerLinkSummary => ({
  environmentId: id(target),
  label: target,
  urls: [`https://${target}.example`],
  access: "full-access",
  status: "reachable",
  linkedAt: now,
  lastReachedAt: now,
  lastError: null,
  expiresAt: DateTime.makeUnsafe("2026-12-20T00:00:00.000Z"),
  ...overrides,
});

describe("linkThroughRoutes", () => {
  it("offers only machines another environment reaches over a full-access link that answers", () => {
    const routes = linkThroughRoutes({
      sourceEnvironmentId: id("source"),
      hosts: [
        { environmentId: id("source"), links: [link("own")] },
        {
          environmentId: id("via"),
          links: [
            link("open"),
            link("source"),
            link("supervised", { access: "approval-required" }),
            link("down", { status: "unreachable" }),
            link("lapsed", { expiresAt: now }),
          ],
        },
        { environmentId: id("later"), links: [link("open")] },
      ],
      now,
    });
    expect([...routes.values()]).toEqual([
      {
        viaEnvironmentId: id("via"),
        environmentId: id("open"),
        label: "open",
        urls: ["https://open.example"],
      },
    ]);
  });
});

describe("import from connected devices", () => {
  it.effect(
    "discovers only missing trusted machines and pairs the displayed selection once",
    () => {
      const hosts = ["one", "two", "three"].map((label) =>
        Story.Host.define(label, { label, httpBaseUrl: "https://" + label + ".example" }),
      );
      return Story.make({ name: "import-linked-devices", hosts })(
        Story.do(
          "connect two of three, despite another target answering with the wrong identity",
          (state) =>
            Effect.gen(function* () {
              const home = id("home");
              const calls: EnvironmentId[] = [];
              const runtime = yield* makeAtomRuntime(state);
              const peers = createPeerLinkEnvironmentAtoms(runtime);
              const pairClient = {
                ...peers.pairClient,
                run: (_registry, { input: { environmentId } }) =>
                  Effect.sync(() => {
                    calls.push(environmentId);
                    return {
                      ...link(environmentId),
                      type: "credential" as const,
                      credential: "pairing-code-1",
                      urls: [
                        "https://" +
                          (environmentId === "offline-here" ? "two" : environmentId) +
                          ".example",
                      ],
                    };
                  }),
              } satisfies typeof peers.pairClient;
              const source = {
                entry: {
                  enabled: true,
                  target: new RelayConnectionTarget({ environmentId: home, label: "Home" }),
                },
                connection: { phase: "connected" },
                serverConfig: {
                  environment: { capabilities: { peerLinks: true, linkClientPairing: true } },
                },
              } as EnvironmentPresentation;
              const saved = Atom.make(
                new Map([
                  [home, source],
                  [id("saved"), { ...source, entry: { ...source.entry, enabled: false } }],
                ]),
              );
              const available = ["saved", "offline-here", "one", "two", "three"].map((name) =>
                link(name, { expiresAt: DateTime.makeUnsafe("2099-01-01") }),
              );
              const importer = createLinkedDeviceImport(
                runtime,
                { ...peers, pairClient },
                saved,
                Atom.make(EMPTY_RELAY_ENVIRONMENT_DISCOVERY_STATE),
              );
              const registry = AtomRegistry.make({
                initialValues: [
                  [peers.pairClient.permissionAtom(home), true, { skipInitialRun: true }],
                  [
                    createEnvironmentSessionAtoms(runtime).sessionStateValueAtom(home),
                    { authenticated: true, permissions: ["access:read", "access:write"] },
                    { skipInitialRun: true },
                  ],
                  [
                    peers.list({ environmentId: home, input: {} }),
                    AsyncResult.success({ links: available }),
                    { skipInitialRun: true },
                  ],
                ],
              });
              try {
                registry.mount(importer.stateAtom);
                const read = () => registry.get(importer.stateAtom);
                expect(read().rows.map((r) => r.label)).toEqual([
                  "offline-here",
                  "one",
                  "two",
                  "three",
                ]);
                expect(calls).toEqual([]);
                importer.toggle(registry, id("two"));
                const rows = read().rows;
                expect(read().selectedCount).toBe(3);
                const connecting = importer.connectSelected(registry, rows);
                expect(read().busy).toBe(true);
                yield* Effect.promise(() => importer.connectSelected(registry, rows));
                yield* Effect.promise(() => connecting);
                expect(calls).toEqual(["offline-here", "one", "three"]);
                expect([...(yield* SubscriptionRef.get(state.registry().entries)).keys()]).toEqual([
                  "one",
                  "three",
                ]);
                expect(read().busy).toBe(false);
                expect(
                  read()
                    .rows.filter((r) => r.failed)
                    .map((r) => r.label),
                ).toEqual(["offline-here"]);
              } finally {
                registry.dispose();
              }
            }),
        ),
      );
    },
  );
});

describe("resolveClientHandoffOptions", () => {
  it("does not offer a supervised shortcut while the destination session is loading", () => {
    const option = {
      environmentId: id("home"),
      label: "Home",
      access: "approval-required" as const,
      projectId: null,
      reason: null,
    };
    const resolve = (canOperate: boolean | "pending") =>
      resolveClientHandoffOptions({
        sourceEnvironmentId: id("agent"),
        sourceSupportsClientHandoff: true,
        data: { scratch: true, options: [option] },
        destinations: [{ ...option, canOperate, supportsClientHandoff: true, projects: [] }],
      });
    expect(resolve("pending")).toEqual([]);
    expect(resolve(true)).toMatchObject([{ viaClient: true, environmentId: id("home") }]);
    expect(resolve(false)).toEqual([option]);
  });

  const repoKey = "github.com/acme/handoff-app";
  const destProject = {
    id: ProjectId.make("project:thinkbook"),
    title: "handoff-app",
    workspaceRoot: "D:\\projects\\handoff-app",
    repositoryIdentity: { canonicalKey: repoKey },
  };

  it("relays to unlinked or supervised connected machines while keeping healthy full-access peer links direct", () => {
    const resolved = resolveClientHandoffOptions({
      sourceEnvironmentId: id("agent"),
      sourceSupportsClientHandoff: true,
      data: {
        repositoryCanonicalKey: repoKey,
        notMovableReason: null,
        options: [
          {
            environmentId: id("mac"),
            label: "Mac",
            access: "approval-required",
            projectId: ProjectId.make("project:mac-peer"),
            reason: null,
          },
          {
            environmentId: id("vps"),
            label: "VPS",
            access: "full-access",
            projectId: ProjectId.make("project:vps"),
            reason: null,
          },
        ],
      },
      destinations: [
        {
          environmentId: id("mac"),
          label: "Mac",
          supportsClientHandoff: true,
          canOperate: true,
          projects: [
            {
              ...destProject,
              id: ProjectId.make("project:mac-direct"),
            },
          ],
        },
        {
          environmentId: id("thinkbook"),
          label: "ThinkBook",
          supportsClientHandoff: true,
          canOperate: true,
          projects: [destProject],
        },
        {
          environmentId: id("vps"),
          label: "VPS",
          supportsClientHandoff: true,
          canOperate: true,
          projects: [],
        },
      ],
    });

    expect(resolved).toEqual([
      {
        environmentId: id("mac"),
        label: "Mac",
        viaClient: true,
        projectId: ProjectId.make("project:mac-direct"),
        reason: null,
      },
      {
        environmentId: id("vps"),
        label: "VPS",
        access: "full-access",
        projectId: ProjectId.make("project:vps"),
        reason: null,
      },
      {
        environmentId: id("thinkbook"),
        label: "ThinkBook",
        viaClient: true,
        projectId: ProjectId.make("project:thinkbook"),
        reason: null,
      },
    ]);
  });
});
