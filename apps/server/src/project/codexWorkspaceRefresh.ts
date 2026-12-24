import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import type { ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import type { ThreadWorkspaceError } from "./ThreadWorkspaceService.ts";
import type * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

interface Link {
  readonly threadId: ThreadId;
  readonly nativeId: string;
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly worktreePath: string | null;
}

class DesktopReadError extends Schema.TaggedError<DesktopReadError>()("DesktopReadError", {
  cause: Schema.Defect(),
}) {}

export interface DesktopMove extends Link {
  readonly destination: { readonly root: string; readonly name: string } | null;
}

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const object = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));
const strings = Schema.decodeUnknownSync(Schema.Array(Schema.String));
const assignment = Schema.decodeUnknownOption(
  Schema.Struct({
    projectKind: Schema.Literal("local"),
    projectId: Schema.NonEmptyString,
  }),
);
const project = Schema.decodeUnknownOption(
  Schema.Struct({
    name: Schema.optional(Schema.String),
    rootPaths: Schema.Array(Schema.NonEmptyString),
  }),
);

// Recent is an explicit assignment. A missing entry is normal for threads started in T3.
export function readDesktopMoves(home: string, links: readonly Link[]) {
  const db = new NodeSqlite.DatabaseSync(home + "/.codex-global-state.sqlite", { readOnly: true });
  try {
    db.prepare("ATTACH DATABASE ? AS native").run(
      NodeURL.pathToFileURL(home + "/state_5.sqlite").href + "?mode=ro",
    );
    db.exec("PRAGMA query_only=ON; BEGIN");
    const setting = db.prepare("SELECT value FROM settings WHERE scope='global' AND key=?");
    const read = (key: string, fallback: unknown) => {
      const row = setting.get(key);
      return row ? readJson(row.value) : fallback;
    };
    const recent = new Set(strings(read("projectless-thread-ids", [])));
    const assignments = object(read("thread-project-assignments", {}));
    const hosts = object(read("thread-project-membership-host-ids", {}));
    const projects = object(read("local-projects", {}));
    const native = db.prepare(`
      SELECT p.name, r.path FROM native.threads t
      LEFT JOIN native.projects p ON p.id=t.project_id
      LEFT JOIN native.project_roots r ON r.project_id=p.id
      WHERE t.id=?
    `);
    const moves: DesktopMove[] = [];
    for (const link of links) {
      const id = link.nativeId;
      if (hosts[id] !== undefined && hosts[id] !== "local") continue;
      const rows = native.all(id);
      if (!rows.length) continue;
      if (recent.has(id)) {
        if (assignments[id] === undefined) moves.push({ ...link, destination: null });
        continue;
      }
      let root, name;
      if (assignments[id] !== undefined) {
        const ref = assignment(assignments[id]);
        if (ref._tag === "None") continue;
        const entry = project(projects[ref.value.projectId]);
        if (entry._tag === "None" || entry.value.rootPaths.length !== 1) continue;
        root = entry.value.rootPaths[0];
        name = entry.value.name;
      } else if (rows.length === 1) {
        root = rows[0]?.path;
        name = rows[0]?.name;
      }
      if (typeof root !== "string" || !root.startsWith("/") || root === link.workspaceRoot)
        continue;
      moves.push({ ...link, destination: { root, name: typeof name === "string" ? name : "" } });
    }
    return moves;
  } finally {
    db.close();
  }
}

export const makeCodexWorkspaceRefresh = Effect.fn("makeCodexWorkspaceRefresh")(function* (
  threads: Pick<ThreadManagementService.ThreadManagementService["Service"], "streamDomainEvents">,
  apply: (
    move: DesktopMove,
  ) => Effect.Effect<"unfinished-work" | "checkpoint-capture" | undefined, ThreadWorkspaceError>,
) {
  const platform = yield* HostProcess.Platform;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const home = path.join(yield* HostProcess.HomeDirectory, ".codex");
  const wake = yield* Queue.sliding<void>(1);
  const request = Queue.offer(wake, undefined).pipe(Effect.asVoid);
  const start = Effect.gen(function* () {
    if (platform !== "darwin") return;
    const sql = yield* SqlClient.SqlClient;
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const scope = yield* Effect.scope;
    const pending = new Set<ThreadId>();
    const captures = new Set<string>();
    // Watch before checking activity so that a run finishing during the scan is not missed.
    yield* threads.streamDomainEvents.pipe(
      Stream.runForEach((event) =>
        ((event.type === "run.updated" &&
          ["completed", "interrupted", "failed", "cancelled", "rolled_back"].includes(
            event.payload.status,
          )) ||
          (event.type === "runtime-request.updated" && event.payload.status !== "pending")) &&
        pending.has(event.threadId)
          ? request
          : Effect.void,
      ),
      Effect.catchCause(() => Effect.logWarning("Codex workspace event stream stopped")),
      Effect.forkScoped({ startImmediately: true }),
    );
    const refresh = Effect.gen(function* () {
      if (
        !(yield* fs.exists(path.join(home, ".codex-global-state.sqlite"))) ||
        !(yield* fs.exists(path.join(home, "state_5.sqlite")))
      )
        return;
      const links = yield* sql<Link>`
        SELECT t.thread_id AS threadId, t.project_id AS projectId, pr.workspace_root AS workspaceRoot,
          json_extract(t.payload_json,'$.worktreePath') AS worktreePath,
          json_extract(p.payload_json,'$.nativeThreadRef.nativeId') AS nativeId
        FROM orchestration_v2_projection_threads t
        JOIN orchestration_v2_projection_provider_threads p
          ON p.provider_thread_id=t.active_provider_thread_id AND p.thread_id=t.thread_id
          AND p.provider_instance_id=t.provider_instance_id
        JOIN projection_projects pr ON pr.project_id=t.project_id
        WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND p.driver='codex'
          AND json_extract(p.payload_json,'$.nativeThreadRef.driver')='codex'
          AND json_extract(p.payload_json,'$.nativeThreadRef.strength')='strong'
      `;
      const moves = yield* Effect.try({
        try: () => readDesktopMoves(home, links),
        catch: (cause) => new DesktopReadError({ cause }),
      });
      pending.clear();
      for (const move of moves) {
        const id = move.threadId;
        pending.add(id);
        const result = yield* Effect.result(apply(move));
        if (result._tag === "Failure" || result.success === undefined) {
          if (result._tag === "Failure")
            yield* Effect.logWarning("Could not apply Codex workspace", { threadId: id });
          pending.delete(id);
          continue;
        }
        if (result.success === "unfinished-work") continue;
        // Checkpoint completion can follow the last run event. Wait on its outbox signal.
        const saving = yield* sql<{ effect_id: string }>`
          SELECT effect_id FROM orchestration_v2_effect_outbox WHERE thread_id=${id}
            AND effect_type='checkpoint.capture' AND status IN ('pending','running')
        `;
        if (!saving.length) yield* request;
        for (const { effect_id } of saving) {
          if (captures.has(effect_id)) continue;
          captures.add(effect_id);
          yield* outbox
            .awaitSettled(effect_id)
            .pipe(
              Effect.andThen(request),
              Effect.ignore,
              Effect.ensuring(Effect.sync(() => captures.delete(effect_id))),
              Effect.forkIn(scope),
            );
        }
      }
    });
    yield* request;
    yield* Queue.take(wake).pipe(
      Effect.andThen(
        refresh.pipe(
          Effect.catchCause(() => Effect.logWarning("Could not refresh Codex workspaces")),
        ),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
  });
  return { request, start };
});
