import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isMovedThreadId,
  linkOriginIsFenced,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  ThreadHandoffError,
  type PeerLinkSummary,
  type PeerLinkThreadInput,
} from "@t3tools/contracts/peerLink";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import {
  type ClientHandoffDestinationProject,
  type ResolvedThreadHandoffOption,
  type ServerThreadHandoffOptionsData,
  resolveClientHandoffOptions,
  supportsClientThreadHandoff,
} from "../handoffRequest.ts";
import { resolveAssetUrl } from "./assetUrlMinter.ts";
import {
  lazyScopedThreadKeySet,
  parseScopedThreadKey,
  scopeThreadRef,
} from "../environment/scoped.ts";
import {
  followLinkedThread,
  keepLinkedThreadView,
  type LinkedThreadView,
} from "../linkedThread.ts";
import { request, subscribe } from "../rpc/client.ts";
import { type EnvironmentCatalogState, environmentTurnedOff } from "./connections.ts";
import { type EnvironmentThreadShell, threadRuntimeIsActive } from "./models.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "./session.ts";
import {
  createEnvironmentCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  followStreamInEnvironment,
} from "./runtime.ts";

/** The environment a client reads through, and the linked environment's thread it reads. */
export interface LinkedThreadViewTarget {
  readonly environmentId: EnvironmentId;
  readonly input: PeerLinkThreadInput;
}

const threadViewKey = ({ environmentId, input }: LinkedThreadViewTarget) =>
  JSON.stringify({
    environmentId,
    input: { environmentId: input.environmentId, threadId: input.threadId },
  });

export function createPeerLinkEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:peer-links:list",
    tag: WS_METHODS.peerLinksList,
    // Listing probes every linked environment, so a list stays fresh briefly.
    staleTimeMs: 10_000,
  });
  // Names only, for opening linked threads with thread read access; it probes nothing.
  const names = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:peer-links:names",
    tag: WS_METHODS.peerLinksNames,
    staleTimeMs: 10_000,
  });
  const refreshLinks = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
    Effect.sync(() => {
      registry.refresh(list({ environmentId, input: {} }));
      registry.refresh(names({ environmentId, input: {} }));
    });
  /**
   * What a view of the thread last showed. It outlives the subscription for a while, so coming
   * back to the view shows the thread at once while the stream starts again.
   */
  const lastThreadView = Atom.family((key: string) =>
    Atom.make<LinkedThreadView | null>(null).pipe(
      Atom.setIdleTTL(5 * 60_000),
      Atom.withLabel(`environment-data:peer-links:last-thread-view:${key}`),
    ),
  );
  /**
   * A linked environment's thread, streamed while a view reads it. The subscription ends with its
   * last reader, which closes the stream at the linked environment too.
   */
  const threadView = Atom.family((key: string) => {
    const { environmentId, input } = JSON.parse(key) as LinkedThreadViewTarget;
    const kept = lastThreadView(key);
    const stream = runtime
      .atom(({ registry }) =>
        followStreamInEnvironment(
          environmentId,
          Stream.suspend(() =>
            followLinkedThread({
              items: ({ acceptTextDeltas, ifSnapshotMatches }) =>
                subscribe(WS_METHODS.peerLinksSubscribeThread, {
                  ...input,
                  ifSnapshotMatches,
                  acceptCompactTurnItems: true,
                  acceptDedupedBodies: true,
                  ...(acceptTextDeltas ? { acceptTextDeltas: true } : {}),
                  acceptCompactItemBodies: true,
                }),
              historyPage: (cursor) =>
                request(WS_METHODS.peerLinksThreadHistoryPage, { ...input, cursor }),
              previous: registry.get(kept),
            }),
          ),
        ),
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-data:peer-links:thread-stream:${key}`));
    return Atom.readable(
      (get) => {
        const live = get(stream);
        if (AsyncResult.isSuccess(live)) {
          get.set(kept, keepLinkedThreadView(get.once(kept), live.value));
        }
        return live;
      },
      (refresh) => refresh(stream),
    ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-data:peer-links:thread-view:${key}`));
  });
  return {
    list,
    names,
    /**
     * Rereads `environmentId`'s link names when they lack one of `wanted`, however fresh they
     * are. Links made elsewhere (the CLI, another client, a batch) are not pushed, so a reader
     * that meets a machine the names lack asks once more; a read under way already answers it.
     */
    refreshNamesLacking: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      wanted: ReadonlyArray<EnvironmentId>,
    ) => {
      const atom = names({ environmentId, input: {} });
      const result = registry.get(atom);
      if (!AsyncResult.isSuccess(result) || result.waiting) return;
      const known = new Set(result.value.links.map((link) => link.environmentId));
      if (wanted.every((id) => known.has(id))) return;
      registry.refresh(atom);
    },
    link: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:link",
      tag: WS_METHODS.peerLinksLink,
      onSuccess: ({ environmentId }, registry) => refreshLinks(registry, environmentId),
    }),
    // Leaves the list alone: a batch refreshes it once, when it ends (`runLinkBatch`).
    linkInBatch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:link-in-batch",
      tag: WS_METHODS.peerLinksLink,
    }),
    unlink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:unlink",
      tag: WS_METHODS.peerLinksUnlink,
      onSuccess: ({ environmentId }, registry) => refreshLinks(registry, environmentId),
    }),
    threadView: (target: LinkedThreadViewTarget) => threadView(threadViewKey(target)),
    lastThreadView: (target: LinkedThreadViewTarget) => lastThreadView(threadViewKey(target)),
    /** One item of a linked environment's thread in full, for a row the reader opened. */
    threadItem: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:peer-links:thread-item",
      tag: WS_METHODS.peerLinksThreadItem,
      idleTtlMs: 0,
    }),
    /** Asks for a one-time pairing with a linked environment. Its answer is a credential: never cached. */
    pairClient: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:pair-client",
      tag: WS_METHODS.peerLinksPairClient,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.environmentId]),
      },
    }),
    /** Asks for a pairing code from a linked environment, to link another one there. Never cached. */
    pairLink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:pair-link",
      tag: WS_METHODS.peerLinksPairLink,
    }),
    // An agent's link card. One answer per card at a time.
    answerRequest: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:answer-request",
      tag: WS_METHODS.peerLinksAnswerRequest,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) =>
          JSON.stringify([environmentId, input.threadId, input.turnItemId]),
      },
      onSuccess: ({ environmentId }, registry) => refreshLinks(registry, environmentId),
    }),
  };
}

const isApplicationHandoffFailure = (
  error: unknown,
): error is { readonly _tag: "ThreadHandoffError"; readonly message: string } =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  error._tag === "ThreadHandoffError" &&
  "message" in error &&
  typeof error.message === "string";

/** Moving threads to linked or client-connected environments. */
export function createThreadHandoffEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const sessions = createEnvironmentSessionAtoms(runtime);
  const sameThread = {
    mode: "singleFlight" as const,
    key: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: { threadId: string };
    }) => JSON.stringify([target.environmentId, target.input.threadId]),
  };
  const adopt = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:adopt",
    tag: WS_METHODS.threadHandoffAdopt,
    concurrency: sameThread,
  });
  const options = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:thread-handoff:options",
    tag: WS_METHODS.threadHandoffOptions,
    // Each read asks every linked environment for a matching project.
    staleTimeMs: 15_000,
  });
  const exportPackage = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:export",
    tag: WS_METHODS.threadHandoffExport,
  });
  const importThread = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:import",
    tag: WS_METHODS.threadHandoffImport,
  });
  const complete = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:complete",
    tag: WS_METHODS.threadHandoffComplete,
  });
  const createUploadUrl = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:create-upload-url",
    tag: WS_METHODS.attachmentsCreateUploadUrl,
  });

  const inFlightClientRelays = new Set<string>();
  const readHttpBaseUrl = createEnvironmentCommand(runtime, {
    label: "environment-data:thread-handoff:http-base-url",
    execute: () =>
      Effect.flatMap(EnvironmentSupervisor.EnvironmentSupervisor, (supervisor) =>
        SubscriptionRef.get(supervisor.prepared),
      ).pipe(Effect.map((prepared) => Option.getOrNull(prepared)?.httpBaseUrl ?? null)),
  });

  const relayClientHandoff = (
    registry: AtomRegistry.AtomRegistry,
    input: {
      readonly sourceEnvironmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly handoffId: string;
      readonly destinationEnvironmentId: EnvironmentId;
    },
  ): Effect.Effect<void> => {
    const relayKey = `${input.sourceEnvironmentId}:${input.threadId}:${input.handoffId}`;
    return Effect.suspend(() => {
      if (inFlightClientRelays.has(relayKey)) return Effect.void;
      inFlightClientRelays.add(relayKey);
      return Effect.gen(function* () {
        const exported = yield* Effect.exit(
          exportPackage.run(registry, {
            environmentId: input.sourceEnvironmentId,
            input: { threadId: input.threadId, handoffId: input.handoffId },
          }),
        );
        if (Exit.isFailure(exported)) {
          const failure = Cause.squash(exported.cause);
          if (isApplicationHandoffFailure(failure)) {
            yield* complete
              .run(registry, {
                environmentId: input.sourceEnvironmentId,
                input: {
                  threadId: input.threadId,
                  handoffId: input.handoffId,
                  failure: failure.message,
                },
              })
              .pipe(Effect.ignore);
          }
          return;
        }

        let uploadedAttachmentId: string | undefined;
        const archive = exported.value.archive;
        if (archive !== null) {
          const [sourceBase, destBase] = yield* Effect.all([
            readHttpBaseUrl
              .run(registry, { environmentId: input.sourceEnvironmentId, input: undefined })
              .pipe(Effect.orElseSucceed(() => null)),
            readHttpBaseUrl
              .run(registry, { environmentId: input.destinationEnvironmentId, input: undefined })
              .pipe(Effect.orElseSucceed(() => null)),
          ]);
          if (!sourceBase || !destBase) return;
          const downloadUrl = resolveAssetUrl(sourceBase, archive.relativeUrl);
          if (!downloadUrl) return;
          const bytes = yield* Effect.gen(function* () {
            const client = yield* HttpClient.HttpClient;
            const response = yield* client.get(downloadUrl);
            if (response.status < 200 || response.status >= 300) {
              return yield* new ThreadHandoffError({
                reason: "failed",
                message: `Could not download handoff package (HTTP ${response.status}).`,
              });
            }
            const buffer = yield* response.arrayBuffer;
            return new Uint8Array(buffer);
          }).pipe(Effect.provide(FetchHttpClient.layer), Effect.option);
          if (Option.isNone(bytes)) return;

          const minted = yield* Effect.exit(
            createUploadUrl.run(registry, {
              environmentId: input.destinationEnvironmentId,
              input: {
                type: "file",
                name: archive.fileName,
                mimeType: archive.mimeType,
                sizeBytes: bytes.value.byteLength,
              },
            }),
          );
          if (Exit.isFailure(minted)) return;
          const uploadUrl = resolveAssetUrl(destBase, minted.value.relativeUrl);
          if (!uploadUrl) return;
          const uploaded = yield* Effect.gen(function* () {
            const client = yield* HttpClient.HttpClient;
            const response = yield* client.execute(
              HttpClientRequest.post(uploadUrl).pipe(
                HttpClientRequest.setBody(HttpBody.uint8Array(bytes.value, archive.mimeType)),
              ),
            );
            if (response.status < 200 || response.status >= 300) {
              const detail = (yield* response.text.pipe(Effect.orElseSucceed(() => ""))).trim();
              return yield* new ThreadHandoffError({
                reason: "failed",
                message: `Destination refused handoff upload (HTTP ${response.status})${detail === "" ? "." : `: ${detail.slice(0, 300)}`}`,
              });
            }
            return minted.value.attachmentId;
          }).pipe(Effect.provide(FetchHttpClient.layer), Effect.result);
          if (uploaded._tag === "Failure") {
            if (isApplicationHandoffFailure(uploaded.failure)) {
              yield* complete
                .run(registry, {
                  environmentId: input.sourceEnvironmentId,
                  input: {
                    threadId: input.threadId,
                    handoffId: input.handoffId,
                    failure: uploaded.failure.message,
                  },
                })
                .pipe(Effect.ignore);
            }
            return;
          }
          uploadedAttachmentId = uploaded.success;
        }

        const baseImport = exported.value.importInput;
        const importPayload =
          uploadedAttachmentId === undefined || archive === null
            ? baseImport
            : archive.kind === "scratch"
              ? { ...baseImport, scratch: uploadedAttachmentId }
              : baseImport.bundle === undefined
                ? baseImport
                : {
                    ...baseImport,
                    bundle: { ...baseImport.bundle, attachmentId: uploadedAttachmentId },
                  };

        const imported = yield* Effect.exit(
          importThread.run(registry, {
            environmentId: input.destinationEnvironmentId,
            input: importPayload,
          }),
        );
        if (Exit.isFailure(imported)) {
          const failure = Cause.squash(imported.cause);
          if (isApplicationHandoffFailure(failure)) {
            yield* complete
              .run(registry, {
                environmentId: input.sourceEnvironmentId,
                input: {
                  threadId: input.threadId,
                  handoffId: input.handoffId,
                  failure: failure.message,
                },
              })
              .pipe(Effect.ignore);
          }
          return;
        }

        yield* complete
          .run(registry, {
            environmentId: input.sourceEnvironmentId,
            input: {
              threadId: input.threadId,
              handoffId: input.handoffId,
              destinationThreadId: imported.value.threadId,
            },
          })
          .pipe(Effect.ignore);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            inFlightClientRelays.delete(relayKey);
          }),
        ),
      );
    });
  };

  const resolvedOptions = (deps: {
    readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
    readonly identitiesAtom: Atom.Atom<
      ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>
    >;
    readonly serverConfigAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
    readonly projectsAtom: Atom.Atom<
      ReadonlyArray<ClientHandoffDestinationProject & { readonly environmentId: EnvironmentId }>
    >;
  }) => {
    const family = Atom.family((key: string) => {
      const target = JSON.parse(key) as {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly threadId: ThreadId };
      };
      const baseAtom = options(target);
      return Atom.readable(
        (
          get,
        ): AsyncResult.AsyncResult<
          Omit<ServerThreadHandoffOptionsData, "options"> & {
            readonly options: ReadonlyArray<ResolvedThreadHandoffOption>;
          },
          unknown
        > => {
          const base = get(baseAtom);
          if (!AsyncResult.isSuccess(base)) return base;
          const source = get(deps.serverConfigAtom(target.environmentId));
          if (source === null) return AsyncResult.initial(true);
          if (!supportsClientThreadHandoff(source)) return base;
          const connected = new Set(get(deps.connectedEnvironmentIdsAtom));
          const labels = new Map(
            get(deps.identitiesAtom).map((item) => [item.environmentId, item.label] as const),
          );
          const allProjects = get(deps.projectsAtom);
          const projectsByEnv = new Map<EnvironmentId, Array<ClientHandoffDestinationProject>>();
          for (const project of allProjects) {
            if (!connected.has(project.environmentId)) continue;
            const list = projectsByEnv.get(project.environmentId);
            if (list) list.push(project);
            else projectsByEnv.set(project.environmentId, [project]);
          }
          const destinations = [...connected].map((environmentId) => {
            const config = get(deps.serverConfigAtom(environmentId));
            const supports = supportsClientThreadHandoff(config);
            const allowed = get(importThread.permissionAtom(environmentId));
            const pending =
              config === null ||
              (supports &&
                !allowed &&
                !sessionDeniesScope(
                  get(sessions.sessionStateAtom(environmentId)),
                  AuthOrchestrationOperateScope,
                ));
            return {
              environmentId,
              label: labels.get(environmentId) ?? environmentId,
              supportsClientHandoff: supports,
              canOperate: pending ? ("pending" as const) : allowed,
              projects: projectsByEnv.get(environmentId) ?? [],
            };
          });
          return AsyncResult.success(
            {
              ...base.value,
              options: resolveClientHandoffOptions({
                sourceEnvironmentId: target.environmentId,
                sourceSupportsClientHandoff: true,
                data: base.value,
                destinations,
              }),
            },
            { waiting: base.waiting },
          );
        },
        (refresh) => refresh(baseAtom),
      ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-data:thread-handoff:resolved:${key}`));
    });
    return (target: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId };
    }) =>
      family(
        JSON.stringify({
          environmentId: target.environmentId,
          input: { threadId: target.input.threadId },
        }),
      );
  };

  return {
    adopt,
    options,
    resolvedOptions,
    exportPackage,
    importThread,
    complete,
    relayClientHandoff,
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:thread-handoff:start",
      tag: WS_METHODS.threadHandoffStart,
      concurrency: sameThread,
      // The user who moved the thread makes it theirs where it landed, when this client has
      // its own connection there. Client-relayed moves start transferring as soon as departing.
      onSuccess: (target, registry, moved) =>
        moved.state === "departed"
          ? adopt
              .run(registry, {
                environmentId: moved.environmentId,
                input: { threadId: moved.threadId },
              })
              .pipe(Effect.ignore)
          : moved.state === "departing" && moved.viaClient === true
            ? relayClientHandoff(registry, {
                sourceEnvironmentId: target.environmentId,
                threadId: target.input.threadId,
                handoffId: moved.handoffId,
                destinationEnvironmentId: moved.environmentId,
              })
            : Effect.void,
    }),
    cancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:thread-handoff:cancel",
      tag: WS_METHODS.threadHandoffCancel,
      concurrency: sameThread,
    }),
  };
}

type ThreadHandoff = NonNullable<OrchestrationV2ThreadShell["handoff"]>;

/**
 * Whether a thread was moved here over a link below full access and nobody here has taken it
 * over yet: its agent may still change only what that link started.
 */
export const threadAwaitsAdoption = (thread: {
  readonly id: string;
  readonly linkOrigin?: OrchestrationV2ThreadShell["linkOrigin"] | null;
}): boolean =>
  isMovedThreadId(thread.id) && thread.linkOrigin != null && linkOriginIsFenced(thread.linkOrigin);

/**
 * Drives client-relayed moves once their turn ends (`pending -> departing`) or after a reconnect,
 * while both source and destination environments are connected and operable here.
 */
export function subscribeClientThreadHandoffs(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<Pick<EnvironmentThreadShell, "handoff"> | null>;
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly handoffEnvironment: Pick<
    ReturnType<typeof createThreadHandoffEnvironmentAtoms>,
    "relayClientHandoff" | "start" | "importThread"
  >;
}): () => void {
  const readyMovesAtom = Atom.make((get) => {
    const connected = new Set(get(input.connectedEnvironmentIdsAtom));
    if (connected.size < 2) return [];
    const moves: Array<{
      readonly sourceEnvironmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly handoffId: string;
      readonly destinationEnvironmentId: EnvironmentId;
    }> = [];
    for (const ref of get(input.threadRefsAtom)) {
      if (!connected.has(ref.environmentId)) continue;
      const handoff = get(input.threadShellAtom(ref))?.handoff;
      if (
        handoff?.state !== "departing" ||
        handoff.viaClient !== true ||
        !connected.has(handoff.environmentId) ||
        !get(input.handoffEnvironment.start.permissionAtom(ref.environmentId)) ||
        !get(input.handoffEnvironment.importThread.permissionAtom(handoff.environmentId))
      ) {
        continue;
      }
      moves.push({
        sourceEnvironmentId: ref.environmentId,
        threadId: ref.threadId,
        handoffId: handoff.handoffId,
        destinationEnvironmentId: handoff.environmentId,
      });
    }
    return moves;
  });
  return input.registry.subscribe(
    readyMovesAtom,
    (moves) => {
      for (const move of moves) {
        void Effect.runPromise(input.handoffEnvironment.relayClientHandoff(input.registry, move));
      }
    },
    { immediate: true },
  );
}

/**
 * Takes unsent drafts along when their thread moves to another machine. The thread continues
 * under a new key there and the copy left behind redirects to it, so a draft that stayed could
 * not be reached. A machine the user switched off is not followed, so its draft stays too.
 */
export function subscribeMovedThreadDrafts(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  /** Keys of drafts holding something the user wrote. */
  readonly draftKeysAtom: Atom.Atom<ReadonlyArray<string>>;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<Pick<EnvironmentThreadShell, "handoff"> | null>;
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  /** Leaves both drafts alone when `to` already has one of its own. */
  readonly move: (from: ScopedThreadRef, to: ScopedThreadRef) => void;
}): () => void {
  const threadKeysAtom = Atom.map(input.threadRefsAtom, lazyScopedThreadKeySet);
  const movesAtom = Atom.make((get) => {
    const threadKeys = get(threadKeysAtom);
    const moves: Array<readonly [ScopedThreadRef, ScopedThreadRef]> = [];
    for (const key of get(input.draftKeysAtom)) {
      const ref = parseScopedThreadKey(key);
      if (!ref || !threadKeys.has(key)) continue;
      const handoff = get(input.threadShellAtom(ref))?.handoff;
      if (
        handoff?.state !== "departed" ||
        environmentTurnedOff(get(input.catalogValueAtom), handoff.environmentId)
      ) {
        continue;
      }
      moves.push([ref, scopeThreadRef(handoff.environmentId, handoff.threadId)]);
    }
    return moves;
  });
  return input.registry.subscribe(
    movesAtom,
    (moves) => {
      for (const [from, to] of moves) input.move(from, to);
    },
    { immediate: true },
  );
}

/** A thread can start a move unless one is waiting, under way or done. */
export const threadCanStartHandoff = (handoff: ThreadHandoff | null | undefined): boolean =>
  handoff == null || handoff.state === "failed";

export const threadCanChangeProject = (
  thread: Pick<EnvironmentThreadShell, "lineage" | "handoff">,
): boolean =>
  thread.lineage.sideChat !== true &&
  thread.lineage.relationshipToParent !== "subagent" &&
  threadCanStartHandoff(thread.handoff);

/** Whether the host's thread shells say when a move is blocked, so `threadCanMoveNow` can be trusted. */
export const hostReportsMoveBlockers = (
  config: Pick<ServerConfig, "environment"> | null | undefined,
): boolean => config?.environment.capabilities.threadHandoffBlocked === true;

/** Whether ThreadHandoff.start would accept a move the user starts now; mirror its refusals. */
export const threadCanMoveNow = (
  thread: Pick<
    EnvironmentThreadShell,
    "handoff" | "runtime" | "source" | "archivedAt" | "pendingBackgroundTasks"
  >,
): boolean =>
  thread.archivedAt === null &&
  (thread.source.linkOrigin === undefined || !linkOriginIsFenced(thread.source.linkOrigin)) &&
  threadCanStartHandoff(thread.handoff) &&
  !threadRuntimeIsActive(thread.runtime) &&
  thread.source.handoffBlocked !== true &&
  !thread.pendingBackgroundTasks.some((task) => task.kind === "subagent");

/**
 * The machine a move starts on before the user picks: `preferred` while it can take the thread,
 * else the only one that can. Several with no preference leave the choice blank.
 */
export const defaultHandoffTarget = <
  Option extends {
    readonly environmentId: EnvironmentId;
    readonly reason: string | null;
    readonly projectSelectionRequired?: boolean;
  },
>(
  options: ReadonlyArray<Option>,
  preferred: EnvironmentId | null | undefined,
): Option | undefined => {
  const movable = options.filter(
    (option) => option.reason === null || option.projectSelectionRequired,
  );
  return (
    movable.find((option) => option.environmentId === preferred) ??
    (movable.length === 1 ? movable[0] : undefined)
  );
};

/** The copy left behind takes no messages once the move is under way. */
export const threadHandoffClosesComposer = (
  handoff: ThreadHandoff | null | undefined,
): handoff is Extract<ThreadHandoff, { state: "departing" | "departed" }> =>
  handoff?.state === "departing" || handoff?.state === "departed";

const EXPIRY_WARNING_DAYS = 5;

export type PeerLinkHealth =
  | { readonly kind: "reachable"; readonly expiresInDays: number | null }
  | { readonly kind: "unreachable"; readonly detail: string | null }
  | { readonly kind: "failing"; readonly detail: string }
  | { readonly kind: "expired" };

/**
 * Listing only checks that the peer answers, so a link whose last call failed
 * (the peer revoked it, say) is `failing` with the recorded reason; the next
 * successful call clears it.
 */
export function peerLinkHealth(link: PeerLinkSummary, now: DateTime.Utc): PeerLinkHealth {
  if (link.status === "expired" || DateTime.isLessThanOrEqualTo(link.expiresAt, now)) {
    return { kind: "expired" };
  }
  if (link.status === "unreachable") return { kind: "unreachable", detail: link.lastError };
  if (link.lastError !== null) return { kind: "failing", detail: link.lastError };
  const days = Math.ceil(Duration.toDays(DateTime.distance(now, link.expiresAt)));
  return { kind: "reachable", expiresInDays: days <= EXPIRY_WARNING_DAYS ? days : null };
}

/** A linked machine, and the environment that can get a pairing code from it. */
export interface LinkThroughRoute {
  readonly viaEnvironmentId: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly urls: ReadonlyArray<string>;
}

/**
 * The machines `sourceEnvironmentId` can link to without a pasted code: those another of the
 * client's environments reaches over a full-access link that answers. `hosts` are environments
 * the client is connected to and manages access on, the only ones it may ask.
 */
export function linkThroughRoutes(input: {
  /** Omitted when the client itself, rather than another server, is connecting. */
  readonly sourceEnvironmentId?: EnvironmentId;
  readonly hosts: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly links: ReadonlyArray<PeerLinkSummary>;
  }>;
  readonly now: DateTime.Utc;
}): ReadonlyMap<EnvironmentId, LinkThroughRoute> {
  const routes = new Map<EnvironmentId, LinkThroughRoute>();
  for (const host of input.hosts) {
    if (host.environmentId === input.sourceEnvironmentId) continue;
    for (const link of host.links) {
      if (
        link.environmentId === input.sourceEnvironmentId ||
        link.access !== "full-access" ||
        routes.has(link.environmentId) ||
        peerLinkHealth(link, input.now).kind !== "reachable"
      ) {
        continue;
      }
      routes.set(link.environmentId, {
        viaEnvironmentId: host.environmentId,
        environmentId: link.environmentId,
        label: link.label,
        urls: link.urls,
      });
    }
  }
  return routes;
}
