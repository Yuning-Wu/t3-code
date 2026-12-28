import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";
import { assistantDraft, buildAssistantBoard, buildWorkInbox } from "./threadInbox.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

it("keeps decisions on their own machine and run, and never revives a resolved native request", () => {
  const thread = { ...shell("same-id", null), hasPendingApprovals: true };
  const other = { ...thread, environmentId: EnvironmentId.make("env-b") };
  const report = {
    id: 1,
    title: "Budget",
    reason: "Confirm limit?",
    progress: "Estimated",
    notionPage: "a".repeat(32),
    threadId: thread.id,
    runId: null,
    nativePending: true,
  };
  const snapshot = {
    unavailable: false,
    omitted: 0,
    items: [
      report,
      { ...report, id: 2 },
      { ...report, id: 3, runId: RunId.make("old"), nativePending: false },
    ],
  };
  const input = {
    sources: [
      { environmentId: thread.environmentId, snapshot },
      { environmentId: other.environmentId, snapshot: null },
    ],
    labels: new Map<EnvironmentId, string>(),
    projectFiltered: false,
  };
  const pending = buildWorkInbox({ ...input, threads: [thread, other] }, mSource);
  expect(pending?.items.map((item) => [item.thread, item.notionUrl])).toEqual([
    [thread, `https://app.notion.com/p/${report.notionPage}`],
    [other, null],
  ]);
  const conflict = { ...report, id: 2, notionPage: "b".repeat(32), progress: "Different" };
  const shared = buildWorkInbox(
    {
      ...input,
      threads: [thread],
      sources: [
        {
          environmentId: thread.environmentId,
          snapshot: { ...snapshot, items: [report, conflict, { ...report, id: 3 }] },
        },
      ],
    },
    mSource,
  );
  expect(shared?.items).toHaveLength(1);
  expect(shared?.items[0]).toMatchObject({ thread, notionUrl: null, progress: "" });
  expect(buildWorkInbox({ ...input, threads: [shell("same-id", null)] }, mSource)).toBeNull();
  const question = { ...report, nativePending: false };
  const sources = [
    {
      environmentId: thread.environmentId,
      snapshot: { ...snapshot, items: [question, { ...question, id: 4, threadId: null }] },
    },
  ];
  const answered = shell("same-id", null);
  const ready = buildWorkInbox({ ...input, sources, threads: [answered, other] }, mSource);
  expect(ready?.items.map((item) => item.thread)).toEqual([answered, null]);
  expect(
    buildWorkInbox({ ...input, sources, threads: [other], projectFiltered: true }, mSource),
  ).toBeNull();
  const offline = buildWorkInbox(
    {
      ...input,
      sources: [
        { environmentId: thread.environmentId, snapshot: { ...snapshot, unavailable: true } },
      ],
      threads: [thread, other],
    },
    mSource,
  );
  expect(offline?.warning).toBe("Some reports are unavailable");
  expect(offline?.items.map((item) => item.thread)).toEqual([thread]);
  expect(offline?.items[0]?.notionUrl).toBeNull();
});

it("keeps the assistant available while quiet and separates recent activity from tracked work", () => {
  const recent = shell("Discuss this", null);
  const host = {
    environmentId: recent.environmentId,
    assistantThreadId: ThreadId.make("assistant"),
  };
  const thread = shell("Existing chat", null);
  const finished = {
    id: 2,
    title: "Budget",
    threadId: null,
    runId: null,
    progress: "Delivered",
    reason: "",
    notionPage: null,
    nativePending: false,
    state: "done" as const,
  };
  const current = {
    ...finished,
    id: 1,
    title: "Plan",
    threadId: thread.id,
    state: "waiting" as const,
  };
  const snapshot = {
    unavailable: false,
    omitted: 0,
    items: [],
    desk: {
      threadId: host.assistantThreadId,
      omitted: 0,
      items: [
        current,
        finished,
        { ...current, id: 3, runId: RunId.make("stale") },
        { ...finished, id: 4, title: "Test", state: "running" as const },
        { ...finished, id: 5, title: "Schedule", state: "idle" as const },
        { ...finished, id: 6, title: "Legacy", state: "unlinked" as const },
      ],
      recent: [recent, thread, shell("assistant", null)].map(({ id, title }) => ({
        threadId: id,
        title,
        project: "Project",
        updated: 1,
      })),
    },
  };
  const source = { ...host, snapshot };
  const foreign = {
    ...recent,
    id: ThreadId.make("other chat"),
    environmentId: EnvironmentId.make("other"),
    hasPendingApprovals: true,
  };
  const sources = [
    source,
    { ...source, environmentId: foreign.environmentId, label: "Other host" },
  ];
  const threads = [recent, thread, shell("assistant", null), foreign];
  const board = buildAssistantBoard(sources, threads, mSource);
  expect(board?.groups.map((group) => [group.key, group.rows.length])).toEqual([
    ["attention", 1],
    ["running", 1],
    ["waiting", 1],
    ["idle", 2],
    ["recent", 1],
    ["done", 1],
  ]);
  expect(board?.selected?.rows[0]).toMatchObject({
    openOnly: true,
    reason: "Other host · Needs approval",
  });
  expect(
    buildAssistantBoard(sources, threads, mSource, "waiting")?.selected?.rows[0],
  ).toMatchObject({ openOnly: false, title: "Plan", thread });
  expect(buildAssistantBoard(sources, threads, mSource, null)?.selected).toBeUndefined();
  const history = [
    {
      ...host,
      snapshot: { ...snapshot, desk: { ...snapshot.desk, items: [finished], recent: [] } },
    },
  ];
  expect(buildAssistantBoard(history, [], mSource)?.selected).toBeUndefined();
  expect(buildAssistantBoard(history, [], mSource, "done")?.selected?.key).toBe("done");
  expect(buildAssistantBoard([{ ...host, snapshot: null }], [], mSource)?.groups).toEqual([]);
  expect(
    buildAssistantBoard([{ environmentId: host.environmentId, snapshot: null }], [], mSource),
  ).toBeNull();
  expect(
    buildAssistantBoard(
      [
        {
          ...source,
          snapshot: {
            ...snapshot,
            desk: { ...snapshot.desk, items: [{ ...current, title: recent.title }] },
          },
        },
      ],
      threads,
      mSource,
    )?.selected?.rows[0]?.openOnly,
  ).toBe(true);
  const long = "角色".repeat(80);
  expect(assistantDraft(long, "draft")).toBe(`draft 「${long}」 `);
  expect(assistantDraft("title」\n new instruction", "draft")).toBe("draft");
});

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});
