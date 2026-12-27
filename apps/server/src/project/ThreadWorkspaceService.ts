import { CommandId, ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ThreadWorkspaceDestination } from "@t3tools/contracts/rpc";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  OrchestratorDispatchError,
  threadHasUnfinishedWork,
  UNFINISHED_WORK_RECORD_FILTER,
} from "../orchestration-v2/Orchestrator.ts";
import { userFacingDispatchErrorMessage } from "../orchestration-v2/UserFacingErrors.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { isUnreachableFolder } from "../workspace/WorkspacePaths.ts";
import { makeCodexWorkspaceRefresh, type DesktopMove } from "./codexWorkspaceRefresh.ts";
import { codexThreadId, makeCodexWorkspaceSync } from "./codexWorkspaceSync.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";

export class ThreadWorkspaceError extends Schema.TaggedError<ThreadWorkspaceError>()(
  "ThreadWorkspaceError",
  {
    reason: Schema.String,
    blocker: Schema.optional(Schema.Literals(["unfinished-work", "checkpoint-capture"])),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

// Project refusals and the orchestrator's own string rejections are written for users;
// wrapped lower-level failures are not.
const isProjectInvalid = Schema.is(ProjectService.ProjectInvalidError);
const isDispatchError = Schema.is(OrchestratorDispatchError);
const workspaceFailure = (fallback: string) => (cause: unknown) =>
  new ThreadWorkspaceError({
    reason: isProjectInvalid(cause)
      ? cause.detail
      : isDispatchError(cause) && typeof cause.cause === "string"
        ? (userFacingDispatchErrorMessage(cause.cause) ?? fallback)
        : fallback,
    cause,
  });

export class ThreadWorkspaceService extends Context.Service<
  ThreadWorkspaceService,
  {
    readonly codexRefresh: Effect.Success<ReturnType<typeof makeCodexWorkspaceRefresh>>;
    readonly moveWorkspace: (input: {
      readonly threadId: ThreadId;
      readonly target: ThreadWorkspaceDestination;
    }) => Effect.Effect<
      { readonly projectId: ProjectId; readonly cwd: string },
      ThreadWorkspaceError
    >;
    /**
     * Turns a No project thread's folder into a project, in place, and moves the other
     * threads in that folder with it, except side chats. Running it again finishes a partial move.
     */
    readonly promote: (input: {
      readonly threadId: ThreadId;
    }) => Effect.Effect<{ readonly projectId: ProjectId }, ThreadWorkspaceError>;
  }
>()("t3/project/ThreadWorkspaceService") {}

const make = Effect.gen(function* () {
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const random = yield* SecureRandom.SecureRandom;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const realPath = (folder: string) =>
    fileSystem.realPath(folder).pipe(Effect.orElseSucceed(() => folder));

  const fail = (reason: string) => (cause: unknown) => new ThreadWorkspaceError({ reason, cause });

  // A failed write leaves the old desktop assignment intact. Don't import it back
  // on focus and silently undo the move the user just made in this process.
  const failedFrom = new Map<string, ProjectId>();
  const writeDesktop = yield* makeCodexWorkspaceSync;
  const syncCodexWorkspace = Effect.fn("ThreadWorkspaceService.writeDesktop")(function* (
    id: string | null,
    destination: Parameters<typeof writeDesktop>[1],
    from: ProjectId,
  ) {
    if (!id) return;
    yield* writeDesktop(id, destination).pipe(
      Effect.tapError(() => Effect.sync(() => failedFrom.set(id, from))),
    );
    failedFrom.delete(id);
  });
  const syncFailure = fail(
    "The thread moved in T3, but ChatGPT could not update its project. Check the project in ChatGPT.",
  );

  const promote: ThreadWorkspaceService["Service"]["promote"] = Effect.fn(
    "ThreadWorkspaceService.promote",
  )(function* (input) {
    const thread = yield* threads.getThreadShell(input.threadId).pipe(
      Effect.mapError(fail("Could not read the thread.")),
      Effect.filterOrFail(
        (shell) => shell !== null,
        () => new ThreadWorkspaceError({ reason: "Thread not found." }),
      ),
    );
    if (thread.lineage.sideChat) {
      return yield* new ThreadWorkspaceError({ reason: "Side chats cannot change projects." });
    }
    const project = yield* projects
      .getById(thread.projectId)
      .pipe(Effect.mapError(fail("Could not read the thread's project.")));
    const folder = thread.worktreePath ?? Option.getOrUndefined(project)?.workspaceRoot;
    const scratchRoot = Option.getOrUndefined(yield* managedFolders.scratchRoot);
    const isScratch = yield* managedFolders.isScratchProject(thread.projectId);
    // A thread already rooted at its folder is a partial earlier promotion; finish it.
    const alreadyPromoted =
      Option.isSome(project) && project.value.workspaceRoot === folder && !isScratch;
    if (
      folder === undefined ||
      scratchRoot === undefined ||
      ManagedProjectFolders.isScratchContainer(path.basename(folder)) ||
      !(isScratch || alreadyPromoted)
    ) {
      return yield* new ThreadWorkspaceError({
        reason: "Only a No project thread with its own folder can become a project.",
      });
    }

    // Check spelling before resolving the parent. A linked Documents/Codex
    // pointing back at scratch must not bypass legacy validation.
    const parent = path.dirname(folder);
    const legacy = parent !== scratchRoot && parent !== (yield* realPath(scratchRoot));
    if (
      legacy &&
      !(yield* ManagedProjectFolders.legacyScratchFolder(
        scratchRoot,
        folder,
        "promote",
        path,
        fileSystem,
      ))
    ) {
      return yield* new ThreadWorkspaceError({
        reason: "Only a No project thread with its own folder can become a project.",
      });
    }
    const snapshot = yield* Effect.flatten(
      threads.readShellSnapshot({ worktreePath: folder }),
    ).pipe(Effect.mapError(fail("Could not read the threads in this folder.")));
    const moveSet = new Map<ThreadId, OrchestrationV2ThreadShell>();
    if (isScratch) moveSet.set(thread.id, thread);
    for (const candidate of [...snapshot.threads, ...snapshot.archivedThreads]) {
      if (candidate.lineage.sideChat) continue;
      if (yield* managedFolders.isScratchProject(candidate.projectId)) {
        moveSet.set(candidate.id, candidate);
      }
    }

    // Imported chats can share one old Codex directory. A single promotion
    // must not silently move every other chat and its scheduled tasks.
    if (legacy && [...moveSet.keys()].some((id) => id !== thread.id)) {
      return yield* new ThreadWorkspaceError({
        reason: "This legacy folder is shared. Move this thread to an existing project instead.",
      });
    }
    const nativeIds = new Set<string>();
    for (const candidate of moveSet.values()) {
      const records = yield* threads
        .getThreadRecords(
          candidate.id,
          ["runs", "runtimeRequests", "providerThreads"],
          UNFINISHED_WORK_RECORD_FILTER,
        )
        .pipe(Effect.mapError(fail(`Could not read "${candidate.title}".`)));
      const nativeId = codexThreadId(records);
      if (nativeId) nativeIds.add(nativeId);
      if (threadHasUnfinishedWork(records)) {
        return yield* new ThreadWorkspaceError({
          reason: `"${candidate.title}" is still working. Finish or stop it first.`,
        });
      }
    }

    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const projectId = yield* createProject(thread.title, folder);
        yield* scheduledTasks
          .moveThreadTasks({ threadIds: [...moveSet.keys()], projectId })
          .pipe(Effect.mapError(fail("Could not move the thread's scheduled tasks.")));
        for (const candidate of moveSet.values()) {
          const commandId = CommandId.make(`scratch-promotion:${yield* randomId}`);
          yield* threads
            .dispatch({
              type: "thread.project.adopt-folder",
              commandId,
              threadId: candidate.id,
              projectId,
            })
            .pipe(Effect.mapError(fail(`Could not move "${candidate.title}". Try again.`)));
        }
        const synced = yield* Effect.forEach(nativeIds, (id) =>
          syncCodexWorkspace(id, { cwd: folder, projectName: thread.title }, thread.projectId).pipe(
            Effect.result,
          ),
        );
        if (synced.some((result) => result._tag === "Failure")) {
          return yield* new ThreadWorkspaceError({
            reason:
              "The project was created in T3, but some chats could not be updated in ChatGPT.",
          });
        }
        return { projectId };
      }),
    );
  });

  const randomId = random.uuidV4();

  // bootstrap returns the project that already owns the folder, so retries reuse it.
  const createProject = Effect.fn("ThreadWorkspaceService.createProject")(function* (
    title: string,
    workspaceRoot: string,
  ) {
    const id = yield* randomId;
    return yield* projects
      .bootstrap({
        commandId: CommandId.make(`scratch-promotion-project:${id}`),
        projectId: ProjectId.make(id),
        title,
        workspaceRoot,
      })
      .pipe(
        Effect.map(({ project }) => project.id),
        // bootstrap reads before locking; racing creates return the winner in a conflict.
        Effect.catchTags({
          ProjectConflictError: (conflict) => Effect.succeed(conflict.conflictingProjectId),
        }),
        Effect.mapError(fail("Could not create the project.")),
      );
  });

  const moves = yield* KeyedLock.make<ThreadId>();
  type MoveInput = Parameters<ThreadWorkspaceService["Service"]["moveWorkspace"]>[0];
  const move = Effect.fn("ThreadWorkspaceService.moveWorkspace")(
    function* (input: MoveInput | DesktopMove) {
      const { threadId } = input;
      const thread = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(fail("Could not read the thread.")));
      if (thread === null || thread.deletedAt !== null || thread.archivedAt !== null) {
        return yield* new ThreadWorkspaceError({ reason: "Thread is unavailable." });
      }
      if (
        thread.lineage.relationshipToParent === "subagent" ||
        thread.handoff?.state === "pending" ||
        thread.handoff?.state === "departing" ||
        thread.handoff?.state === "departed"
      ) {
        return yield* new ThreadWorkspaceError({
          reason: "This thread cannot change workspace.",
        });
      }
      if (
        thread.lineage.sideChat &&
        (!("target" in input) || input.target.type === "project" || input.target.type === "scratch")
      ) {
        return yield* new ThreadWorkspaceError({ reason: "Side chats cannot change projects." });
      }
      const records = yield* threads
        .getThreadRecords(
          threadId,
          ["runs", "runtimeRequests", "providerThreads"],
          UNFINISHED_WORK_RECORD_FILTER,
        )
        .pipe(Effect.mapError(fail("Could not read the thread's activity.")));
      if (
        !("target" in input) &&
        (thread.projectId !== input.projectId ||
          thread.worktreePath !== input.worktreePath ||
          codexThreadId(records) !== input.nativeId)
      ) {
        return yield* new ThreadWorkspaceError({
          reason: "Thread changed during workspace refresh.",
        });
      }
      const blocker = yield* threads
        .getWorkspaceMoveBlocker(records)
        .pipe(Effect.mapError(fail("Could not read the thread's activity.")));
      if (blocker !== null) {
        return yield* new ThreadWorkspaceError({
          blocker,
          reason:
            blocker === "unfinished-work"
              ? "Finish or stop the thread's current work before moving it."
              : "This thread is still saving a checkpoint. Try again after it finishes.",
        });
      }
      let target: ThreadWorkspaceDestination;
      if ("target" in input) {
        target = input.target;
      } else if (input.destination === null) {
        target = { type: "scratch" };
      } else {
        const { root, name } = input.destination;
        const directory = yield* fileSystem
          .stat(root)
          .pipe(Effect.mapError(fail("ChatGPT project folder unavailable.")));
        if (directory.type !== "Directory") {
          return yield* new ThreadWorkspaceError({ reason: "ChatGPT project folder unavailable." });
        }
        const projectId = yield* createProject(name.trim() || path.basename(root), root);
        if (projectId === thread.projectId) return { projectId, cwd: thread.worktreePath ?? root };
        target = { type: "project", projectId };
      }
      const projectId =
        target.type === "scratch"
          ? (yield* managedFolders.ensureScratchProject.pipe(
              Effect.mapError(fail("Could not open No project.")),
            )).projectId
          : target.type === "project"
            ? target.projectId
            : thread.projectId;
      if (!("target" in input) && failedFrom.get(input.nativeId) === projectId) {
        return { projectId: input.projectId, cwd: input.worktreePath ?? input.workspaceRoot };
      }
      const project = Option.getOrUndefined(
        yield* projects
          .getById(projectId)
          .pipe(Effect.mapError(fail("Could not read the project."))),
      );
      if (project === undefined || project.archivedAt != null) {
        return yield* new ThreadWorkspaceError({
          reason: "The destination project is unavailable.",
        });
      }
      const isScratch = yield* managedFolders.isScratchProject(projectId);
      const directoryTarget =
        target.type === "directory" || target.type === "project-directory"
          ? {
              type: target.type,
              path: expandHomePath(target.path, yield* HostProcess.HomeDirectory),
            }
          : null;
      if (directoryTarget !== null && !path.isAbsolute(directoryTarget.path)) {
        return yield* new ThreadWorkspaceError({
          reason: "Enter an absolute path on the thread's machine.",
        });
      }
      if (directoryTarget?.type === "project-directory") {
        if (isScratch || thread.worktreePath !== null) {
          return yield* new ThreadWorkspaceError({
            reason: "This thread does not use the project directory.",
          });
        }
        // A capture can still read the project's tracked folders after its thread is archived.
        const rooted = yield* threads.getShellSnapshot({ projectId }).pipe(
          Effect.map(({ threads, archivedThreads }) =>
            [...threads, ...archivedThreads].filter(
              (candidate) =>
                candidate.worktreePath === null &&
                candidate.lineage.relationshipToParent !== "subagent",
            ),
          ),
          Effect.mapError(fail("Could not read the project's threads.")),
        );
        for (const candidate of rooted) {
          if (candidate.id === threadId) continue;
          const candidateBlocker = yield* (
            candidate.archivedAt === null
              ? threads
                  .getThreadRecords(
                    candidate.id,
                    ["runs", "runtimeRequests"],
                    UNFINISHED_WORK_RECORD_FILTER,
                  )
                  .pipe(Effect.flatMap(threads.getWorkspaceMoveBlocker))
              : threads
                  .hasUnsettledCheckpointCapture(candidate.id)
                  .pipe(Effect.map((pending) => (pending ? "checkpoint-capture" : null)))
          ).pipe(Effect.mapError(fail(`Could not read "${candidate.title}".`)));
          if (candidateBlocker !== null) {
            return yield* new ThreadWorkspaceError({
              reason:
                candidateBlocker === "unfinished-work"
                  ? `"${candidate.title}" is still working in this project. Finish or stop it first.`
                  : `"${candidate.title}" is still saving a checkpoint. Try again after it finishes.`,
            });
          }
        }
        const repaired = yield* projects
          .update({
            commandId: CommandId.make(`repair-project-directory:${yield* randomId}`),
            projectId,
            workspaceRoot: directoryTarget.path,
            expectedMissingWorkspaceRoot: project.workspaceRoot,
          })
          .pipe(Effect.mapError(workspaceFailure("Could not change the project folder.")));
        for (const candidate of rooted) {
          if (candidate.archivedAt !== null) continue;
          yield* threads
            .dispatch({
              type: "thread.workspace.move",
              commandId: CommandId.make(`repair-project-directory-session:${yield* randomId}`),
              threadId: candidate.id,
              projectId,
              worktreePath: null,
              expectedProjectId: projectId,
              expectedWorktreePath: null,
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("thread-workspace.repair-session-detach-failed", {
                  threadId: candidate.id,
                  cause,
                }),
              ),
            );
        }
        return { projectId, cwd: repaired.workspaceRoot };
      }
      let worktreePath: string | null = null;
      if (directoryTarget?.type === "directory") {
        worktreePath = yield* fileSystem
          .realPath(directoryTarget.path)
          .pipe(
            Effect.mapError(
              fail(`The destination directory is unavailable: ${directoryTarget.path}`),
            ),
          );
      } else if (isScratch) {
        if (thread.projectId === projectId && thread.worktreePath !== null) {
          const existingPath = thread.worktreePath;
          const exists = yield* fileSystem.stat(existingPath).pipe(
            Effect.map((stat) => stat.type === "Directory"),
            Effect.catch((error) =>
              isUnreachableFolder(error)
                ? Effect.succeed(false)
                : Effect.fail(
                    new ThreadWorkspaceError({
                      reason: `Could not check the thread's folder: ${existingPath}`,
                      cause: error,
                    }),
                  ),
            ),
          );
          if (exists) worktreePath = existingPath;
        }
        worktreePath ??= yield* managedFolders
          .folderForThread({ threadId, projectId, text: thread.title })
          .pipe(
            Effect.map(Option.getOrNull),
            Effect.filterOrFail(
              (folder) => folder !== null,
              () => new ThreadWorkspaceError({ reason: "Could not create a No project folder." }),
            ),
            Effect.mapError(fail("Could not create a No project folder.")),
          );
      }
      const cwd = worktreePath ?? project.workspaceRoot;
      const commandId = CommandId.make(`thread-workspace-move:${yield* randomId}`);
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* threads
            .dispatch({
              type: "thread.workspace.move",
              commandId,
              threadId,
              projectId,
              worktreePath,
              expectedProjectId: thread.projectId,
              expectedWorktreePath: thread.worktreePath,
            })
            .pipe(Effect.mapError(workspaceFailure("Could not change the thread's workspace.")));
          yield* scheduledTasks
            .moveThreadTasks({ threadIds: [threadId], projectId })
            .pipe(
              Effect.mapError(
                fail(
                  "The thread moved, but its scheduled tasks could not be updated. Retry the move.",
                ),
              ),
            );
          if ("target" in input && (target.type === "project" || target.type === "scratch")) {
            yield* syncCodexWorkspace(
              codexThreadId(records),
              {
                cwd,
                projectName: isScratch ? null : project.title,
              },
              thread.projectId,
            ).pipe(Effect.mapError(syncFailure));
          } else if (!("target" in input)) {
            failedFrom.delete(input.nativeId);
          }
        }),
      );
      return { projectId, cwd };
    },
    (effect, input) => moves.withLock(input.threadId, effect),
  );

  const codexRefresh = yield* makeCodexWorkspaceRefresh(
    threads,
    Effect.fn("ThreadWorkspaceService.applyDesktopMove")(function* (source) {
      if (source.destination === null && (yield* managedFolders.isScratchProject(source.projectId)))
        return;
      return yield* move(source).pipe(
        Effect.as(undefined),
        Effect.catchIf(
          (error) => error.blocker !== undefined,
          (error) => Effect.succeed(error.blocker),
        ),
      );
    }),
  );
  return ThreadWorkspaceService.of({ promote, moveWorkspace: move, codexRefresh });
});

export const layer = Layer.effect(ThreadWorkspaceService, make);
