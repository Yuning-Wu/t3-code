import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

interface Destination {
  readonly cwd: string;
  readonly projectName: string | null;
}

export function codexThreadId(records: {
  readonly thread: Pick<
    OrchestrationV2AppThread,
    "id" | "activeProviderThreadId" | "providerInstanceId"
  >;
  readonly providerThreads: ReadonlyArray<OrchestrationV2ProviderThread>;
}) {
  const { thread } = records;
  const active = records.providerThreads.find(
    (row) =>
      row.id === thread.activeProviderThreadId &&
      row.appThreadId === thread.id &&
      row.providerInstanceId === thread.providerInstanceId &&
      row.driver === "codex",
  );
  const ref = active?.nativeThreadRef;
  return ref?.driver === "codex" && ref.strength === "strong" ? ref.nativeId : null;
}

const json = Schema.fromJsonString(Schema.Unknown);
const object = Schema.Record(Schema.String, Schema.Unknown);
const strings = Schema.Array(Schema.String);
const projectShape = Schema.Struct({ rootPaths: strings });
const readObject = Schema.decodeUnknownSync(object);
const readId = Schema.decodeUnknownSync(Schema.NonEmptyString);
const readJson = Schema.decodeUnknownSync(json);
const writeJson = Schema.encodeSync(json);
const readProject = Schema.decodeUnknownSync(projectShape);
const readStrings = Schema.decodeUnknownSync(strings);

// Desktop keeps a separate project namespace. Only touch the local host and the current
// owner's sidebar. An unknown settings layout must abort the move on this side.
function updateMembership(
  db: NodeSqlite.DatabaseSync,
  input: Destination & {
    readonly id: string;
    readonly home: string;
    readonly now: number;
    readonly newProjectId: string;
    readonly newSidebarId: string;
    readonly outputs: string;
  },
) {
  const { id, cwd, projectName, now } = input;
  const select = db.prepare("SELECT value FROM desktop.settings WHERE scope=? AND key=?");
  const upsert = db.prepare(
    "INSERT INTO desktop.settings(scope,key,value) VALUES (?,?,?) ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value WHERE value<>excluded.value",
  );
  const read = (key: string, fallback?: unknown, scope = "global"): unknown => {
    const row = select.get(scope, key);
    if (!row) return fallback;
    return readJson(row.value);
  };
  const write = (key: string, value: unknown, scope = "global") =>
    upsert.run(scope, key, writeJson(value));
  const owner = readId(read("electron-renderer-content-owner"));
  const ownerKey = (name: string) => `electron-owner-value:${name}:${owner}`;
  const host = "local:" + input.home;
  const hosts = { ...readObject(read("thread-project-membership-host-ids", {})) };
  if (hosts[id] !== undefined && hosts[id] !== "local") throw new Error("Different host");
  const assignments = { ...readObject(read("thread-project-assignments", {})) };
  const recent = readStrings(read("projectless-thread-ids", [])).filter((item) => item !== id);
  const hintKey = ownerKey("thread-workspace-root-hints");
  const outputKey = ownerKey("thread-projectless-output-directories");
  const outputs = { ...readObject(read(outputKey, {})) };
  let projectId: string | null = null;
  if (projectName === null) {
    delete assignments[id];
    delete hosts[id];
    recent.push(id);
    outputs[id] = input.outputs;
  } else {
    const projects = { ...readObject(read("local-projects", {})) };
    const mappingKey = "app-server-project-id-by-legacy-project-id-by-host";
    const mappings = readObject(read(mappingKey, {}));
    const local = readObject(mappings[host] ?? {});
    const matches = Object.keys(projects).filter((key) =>
      readProject(projects[key]).rootPaths.includes(cwd),
    );
    const roots = db.prepare("SELECT DISTINCT project_id FROM project_roots WHERE path=?").all(cwd);
    if (matches.length > 1 || roots.length > 1) throw new Error("Ambiguous workspace");
    const sidebarId = matches[0] ?? input.newSidebarId;
    if (roots.length === 0) {
      projectId = input.newProjectId;
      db.prepare(
        "INSERT INTO projects(id,name,position,created_at_ms,updated_at_ms) SELECT ?,?,COALESCE(MAX(position),-1)+1,?,? FROM projects",
      ).run(projectId, projectName, now, now);
      db.prepare("INSERT INTO project_roots(project_id,position,path) VALUES (?,0,?)").run(
        projectId,
        cwd,
      );
    } else {
      projectId = readId(roots[0]!.project_id);
    }
    if (local[sidebarId] !== undefined && local[sidebarId] !== projectId)
      throw new Error("Conflicting project mapping");
    if (!matches.length) {
      projects[sidebarId] = {
        id: sidebarId,
        name: projectName,
        rootPaths: [cwd],
        createdAt: now,
        updatedAt: now,
      };
      write("local-projects", projects);
      write("project-order", [...readStrings(read("project-order", [])), sidebarId]);
      const scope = "electron-owner-atoms:" + owner;
      const orderKey = "unified-sidebar-project-order-v1";
      write(
        orderKey,
        [...readStrings(read(orderKey, [], scope)), "codex:project:" + sidebarId],
        scope,
      );
    }
    write(mappingKey, { ...mappings, [host]: { ...local, [sidebarId]: projectId } });
    assignments[id] = { projectKind: "local", projectId: sidebarId };
    hosts[id] = "local";
    delete outputs[id];
  }
  write("thread-project-assignments", assignments);
  write("thread-project-membership-host-ids", hosts);
  write("projectless-thread-ids", recent);
  write(hintKey, { ...readObject(read(hintKey, {})), [id]: cwd });
  write(outputKey, outputs);
  const migrationKey = ownerKey("app-server-projects-migration-by-host");
  const migrations = readObject(read(migrationKey, {}));
  const migration = readObject(migrations[host] ?? {});
  if (migration.pendingThreadAssignmentIds !== undefined) {
    const pending = readStrings(migration.pendingThreadAssignmentIds);
    if (pending.includes(id))
      write(migrationKey, {
        ...migrations,
        [host]: { ...migration, pendingThreadAssignmentIds: pending.filter((item) => item !== id) },
      });
  }
  if (
    db.prepare("UPDATE threads SET project_id=?,cwd=? WHERE id=?").run(projectId, cwd, id)
      .changes !== 1
  )
    throw new Error("Thread missing");
}

// A workspace move detaches the provider. Do not resume the conversation or launch a turn
// just to update its cwd. Keep both sets of local metadata in one short SQLite transaction.
export const makeCodexWorkspaceSync = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const home = path.join(yield* HostProcess.HomeDirectory, ".codex");
  const state = path.join(home, "state_5.sqlite");
  const sidebar = path.join(home, ".codex-global-state.sqlite");
  const random = yield* SecureRandom.SecureRandom;
  return Effect.fn("syncCodexWorkspace")(function* (id: string | null, destination: Destination) {
    if (!id || platform !== "darwin" || !(yield* fs.exists(sidebar))) return;
    if (!(yield* fs.exists(state)) || !path.isAbsolute(destination.cwd)) {
      return yield* new SyncError({ cause: "Unsupported Codex workspace" });
    }
    const input = {
      ...destination,
      id,
      home,
      now: yield* Clock.currentTimeMillis,
      newProjectId: yield* random.uuidV4(),
      newSidebarId: yield* random.uuidV4(),
      outputs: path.join(destination.cwd, "outputs"),
    };
    yield* Effect.try({
      try: () => {
        const db = new NodeSqlite.DatabaseSync(state);
        try {
          db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=200");
          db.prepare("ATTACH DATABASE ? AS desktop").run(
            NodeURL.pathToFileURL(sidebar).href + "?mode=rw",
          );
          db.exec("BEGIN IMMEDIATE");
          if (!db.prepare("SELECT 1 FROM threads WHERE id=?").get(id)) return;
          updateMembership(db, input);
          db.exec("COMMIT");
        } finally {
          // Closing an uncommitted connection rolls back both databases.
          db.close();
        }
      },
      catch: (cause) => new SyncError({ cause }),
    });
  });
});

class SyncError extends Schema.TaggedError<SyncError>()("CodexWorkspaceSyncError", {
  cause: Schema.Defect(),
}) {}
