import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqlite from "node:sqlite";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ThreadId, ProviderThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import {
  makeThread,
  makeProviderThread,
  threadCreatedEvent,
  providerThreadUpdatedEvent,
  TEST_PROVIDER_DRIVER,
  makeRun,
  runEvent,
} from "../../testkit/PersistenceFixtures.ts";
import { makePersistenceLayers } from "../../testkit/PersistenceLayers.ts";
import {
  makeCodexWorkspaceRefresh,
  readDesktopMoves,
  type DesktopMove,
} from "./codexWorkspaceRefresh.ts";
import { makeCodexWorkspaceSync } from "./codexWorkspaceSync.ts";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "sync test #" });
  const dir = path.join(home, ".codex");
  yield* fs.makeDirectory(dir);
  const open = (name: string) =>
    Effect.acquireRelease(
      Effect.sync(() => new NodeSqlite.DatabaseSync(path.join(dir, name))),
      (db) => Effect.sync(() => db.close()),
    );
  const db = yield* open("state_5.sqlite");
  const desktop = yield* open(".codex-global-state.sqlite");
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,position INTEGER,created_at_ms INTEGER,updated_at_ms INTEGER);
    CREATE TABLE project_roots(project_id TEXT,position INTEGER,path TEXT);
    CREATE TABLE threads(id TEXT PRIMARY KEY,project_id TEXT,cwd TEXT);
    INSERT INTO threads VALUES ('chat',NULL,'/recent'),('other',NULL,'/keep');
    INSERT INTO projects VALUES ('p','Same name',0,0,0);
    INSERT INTO project_roots VALUES ('p',0,'/existing');
  `);
  desktop.exec(`
    CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key));
    INSERT INTO settings VALUES
      ('global','electron-renderer-content-owner','"user"'),
      ('global','local-projects','{"desktop-p":{"rootPaths":["/existing"]}}'),
      ('global','project-order','["desktop-p"]'),
      ('global','projectless-thread-ids','["other","chat"]'),
      ('global','thread-project-assignments','{"keep":{"projectId":"x"}}'),
      ('global','electron-owner-value:thread-projectless-output-directories:user','{"chat":"/recent/outputs"}');
  `);
  const read = (key: string) =>
    JSON.parse(String(desktop.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value));
  const thread = () => db.prepare("SELECT project_id,cwd FROM threads WHERE id='chat'").get();
  const sync = yield* makeCodexWorkspaceSync.pipe(
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provideService(HostProcess.Platform, "darwin"),
  );
  const move = (cwd: string, projectName: string | null) => sync("chat", { cwd, projectName });
  return { home, path, db, desktop, move, read, thread, sync };
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("Codex workspace sync", (it) => {
  it.effect("reuses exact roots, creates missing projects once and restores Recent on return", () =>
    Effect.gen(function* () {
      const { db, path, move, read, thread } = yield* fixture;
      yield* move("/existing", "Different label");
      expect(thread()).toEqual({ project_id: "p", cwd: "/existing" });
      expect(read("thread-project-assignments").chat.projectId).toBe("desktop-p");
      expect(read("projectless-thread-ids")).toEqual(["other"]);
      expect(read("electron-owner-value:thread-projectless-output-directories:user")).toEqual({});
      yield* move("/new", "Same name");
      const created = thread();
      expect(created?.project_id).toEqual(expect.any(String));
      expect(created?.project_id).not.toBe("p");
      yield* move("/new", "Same name");
      expect(thread()).toEqual(created);
      expect(read("project-order")).toHaveLength(2);
      const sidebarId = read("thread-project-assignments").chat.projectId;
      expect(read("local-projects")[sidebarId].rootPaths).toEqual(["/new"]);
      expect(read("unified-sidebar-project-order-v1")).toContain("codex:project:" + sidebarId);
      yield* move("/existing", "Existing");
      expect(thread()?.project_id).toBe("p");
      yield* move("/loose", null);
      expect(thread()).toEqual({ project_id: null, cwd: "/loose" });
      expect(read("projectless-thread-ids")).toEqual(["other", "chat"]);
      expect(read("thread-project-assignments")).toEqual({ keep: { projectId: "x" } });
      expect(read("electron-owner-value:thread-projectless-output-directories:user").chat).toBe(
        path.join("/loose", "outputs"),
      );
      expect(db.prepare("SELECT cwd FROM threads WHERE id='other'").get()?.cwd).toBe("/keep");
    }),
  );
  it.effect("rolls back both databases on failure and skips unlinked threads", () =>
    Effect.gen(function* () {
      const { db, move, read, thread, sync } = yield* fixture;
      yield* sync(null, { cwd: "/new", projectName: "New" });
      yield* sync("unknown", { cwd: "/new", projectName: "New" });
      db.exec(
        "CREATE TRIGGER reject_move BEFORE UPDATE ON threads BEGIN SELECT RAISE(ABORT,'locked'); END",
      );
      expect((yield* Effect.result(move("/new", "New")))._tag).toBe("Failure");
      expect(thread()).toEqual({ project_id: null, cwd: "/recent" });
      expect(db.prepare("SELECT count(*) AS n FROM projects").get()?.n).toBe(1);
      expect(read("projectless-thread-ids")).toEqual(["other", "chat"]);
      expect(read("project-order")).toEqual(["desktop-p"]);
      db.exec("DROP TRIGGER reject_move; INSERT INTO project_roots VALUES ('other',0,'/existing')");
      expect((yield* Effect.result(move("/existing", "Existing")))._tag).toBe("Failure");
      expect(thread()?.project_id).toBeNull();
    }),
  );
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, makePersistenceLayers().layerAll))(
  "ChatGPT project refresh",
  (it) => {
    it.effect(
      "reads at startup and focus, and rechecks the latest destination when work ends",
      () =>
        Effect.gen(function* () {
          const { home, move, desktop } = yield* fixture;
          const sql = yield* SqlClient.SqlClient;
          const sink = yield* EventSink.EventSinkV2;
          const now = yield* DateTime.now;
          const id = ThreadId.make("local");
          const providerId = ProviderThreadId.make("native");
          const thread = makeThread(id, now, { activeProviderThreadId: providerId });
          const provider = makeProviderThread(id, providerId, now, {
            nativeThreadRef: { driver: TEST_PROVIDER_DRIVER, nativeId: "chat", strength: "strong" },
          });
          yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES(${thread.projectId}, 'T3', '/t3','[]','2026-01-01','2026-01-01')`;
          yield* sink.write({
            events: [
              threadCreatedEvent("thread", thread),
              providerThreadUpdatedEvent("provider", provider),
            ],
          });
          const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
          const seen = yield* Queue.unbounded<DesktopMove>();
          let busy = true;
          const worker = yield* makeCodexWorkspaceRefresh(
            { streamDomainEvents: Stream.fromQueue(events) },
            (source) =>
              Queue.offer(seen, source).pipe(
                Effect.as(busy ? ("unfinished-work" as const) : undefined),
              ),
          ).pipe(
            Effect.provideService(HostProcess.HomeDirectory, home),
            Effect.provideService(HostProcess.Platform, "darwin"),
          );
          yield* worker.start;
          expect((yield* Queue.take(seen)).destination).toBeNull();
          yield* move("/existing", "Existing");
          busy = false;
          yield* Queue.offer(
            events,
            runEvent("finished", "run.updated", makeRun(id, RunId.make("run"), now)),
          );
          expect((yield* Queue.take(seen)).destination?.root).toBe("/existing");
          yield* move("/new", "Same name");
          yield* worker.request;
          const latest = yield* Queue.take(seen);
          expect(latest.destination).toEqual({ root: "/new", name: "Same name" });
          expect(latest.threadId).toBe(id);
          desktop.exec(
            "UPDATE settings SET value='{\"chat\":\"ssh\"}' WHERE key='thread-project-membership-host-ids'",
          );
          expect(readDesktopMoves(home + "/.codex", [latest])).toEqual([]);
          desktop.exec(
            "DELETE FROM settings WHERE key IN ('thread-project-membership-host-ids','thread-project-assignments')",
          );
          expect(readDesktopMoves(home + "/.codex", [latest])[0]?.destination?.root).toBe("/new");
          yield* move("/unassigned", null);
          desktop.exec("DELETE FROM settings WHERE key='projectless-thread-ids'");
          expect(readDesktopMoves(home + "/.codex", [latest])).toEqual([]);
        }),
    );
  },
);
