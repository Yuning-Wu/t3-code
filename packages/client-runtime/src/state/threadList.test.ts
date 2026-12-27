import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";
import { buildWorkInbox } from "./threadInbox.ts";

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
