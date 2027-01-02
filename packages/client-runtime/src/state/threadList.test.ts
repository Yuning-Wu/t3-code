import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList, threadListEnvironmentIds } from "./threadList.ts";
import {
  assistantSelectionAtom,
  buildAssistantBoard,
  buildWorkInbox,
  captureAssistantTasks,
  focusedWorkGroup,
  workTaskPreview,
  toggleAssistantTask,
} from "./threadInbox.ts";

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
    version: "8.3.0",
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
  expect(pending).toMatchObject({ title: "Needs you", assistant: null });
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
  expect(offline?.warning).toBe("Can't load work progress. Retrying automatically.");
  expect(offline?.items.map((item) => item.thread)).toEqual([thread]);
  expect(offline?.items[0]?.notionUrl).toBeNull();
  const partial = buildWorkInbox(
    {
      ...input,
      sources: [
        { environmentId: thread.environmentId, snapshot: { ...snapshot, unavailable: true } },
        { environmentId: other.environmentId, snapshot: { ...snapshot, omitted: 2 } },
      ],
      labels: new Map([
        [thread.environmentId, "Home"],
        [other.environmentId, "Office"],
      ]),
      threads: [],
    },
    mSource,
  );
  expect(partial?.warning).toBe(
    "Home · Can't load work progress. Retrying automatically. · Office · Only some tasks are shown.",
  );
});

it("keeps a pending assistant inert without blocking live tasks or another host", () => {
  const offline = { ...shell("same-id", null), hasPendingApprovals: true };
  const ready = { ...offline, environmentId: EnvironmentId.make("ready") };
  const pending = {
    environmentId: offline.environmentId,
    connected: false,
    assistantPending: true,
    snapshot: null,
  };
  const input = {
    labels: new Map<EnvironmentId, string>(),
    projectFiltered: false,
    threads: [offline, ready],
  };
  expect(buildWorkInbox({ ...input, sources: [pending] }, mSource)).toMatchObject({
    showAssistant: true,
    assistant: null,
    tasksDisabled: true,
    items: [],
  });
  expect(
    buildWorkInbox(
      {
        ...input,
        sources: [{ ...pending, connected: true }],
      },
      mSource,
    )?.tasksDisabled,
  ).toBe(true);
  const other = { environmentId: ready.environmentId, snapshot: null };
  const joined = buildWorkInbox({ ...input, sources: [pending, other] }, mSource);
  expect(joined?.tasksDisabled).toBe(false);
  expect(joined?.items.map((row) => row.thread)).toEqual([ready]);
  const host = { ...other, assistantThreadId: ThreadId.make("assistant") };
  expect(buildWorkInbox({ ...input, sources: [pending, host] }, mSource)?.assistant).toMatchObject({
    environmentId: ready.environmentId,
    threadId: host.assistantThreadId,
  });
});

it("keeps previous-host links and today's plan without reviving local prompts", () => {
  const assistantThreadId = ThreadId.make("assistant");
  const previousUrl = "https://app.t3.codes/threads/00000000-0000-4000-8000-000000000001/old";
  const item = {
    id: 1,
    title: "Question",
    threadId: null,
    runId: null,
    nativePending: true,
    reason: "Check original",
    progress: "",
    notionPage: null,
    previousUrl,
  };
  const board = buildAssistantBoard(
    [
      {
        environmentId: EnvironmentId.make("new"),
        assistantThreadId,
        snapshot: {
          unavailable: false,
          omitted: 0,
          items: [item],
          desk: {
            threadId: assistantThreadId,
            omitted: 0,
            recent: [],
            items: [{ ...item, id: 2, nativePending: false, today: true, state: "idle" }],
          },
        },
      },
    ],
    [shell("old", null)],
    mSource,
  );
  expect(board?.warning).toBeNull();
  expect(board?.groups.map((group) => group.key)).toEqual(["attention", "today"]);
  expect(board?.groups[0]?.rows[0]).toMatchObject({ previousUrl, openOnly: true, thread: null });
  expect(board?.groups[1]?.rows[0]).toMatchObject({ previousUrl, workId: 2, thread: null });
  expect(workTaskPreview(board!.groups[1]!.rows[0]!, false)).toMatchObject({
    heading: "#2  Question",
    primaryUrl: previousUrl,
  });
});

it("groups release work once, keeping decisions and today's plan first", () => {
  const assistantThreadId = ThreadId.make("assistant");
  const item = {
    id: 1,
    title: "Search",
    threadId: null,
    runId: null,
    nativePending: false,
    version: "8.3.0",
    reason: "Lark 8.3.0 · Confirm the scope",
    progress: "",
    notionPage: null,
    today: true,
  };
  const waiting = { ...item, state: "waiting" as const, reason: "Lark 8.3.0 · Waiting on others" };
  const plan = { ...item, id: 2, title: "Export", state: "idle" as const };
  const running = { ...item, id: 3, state: "running" as const, progress: "Testing" };
  const source = {
    environmentId: EnvironmentId.make("new"),
    assistantThreadId,
    snapshot: {
      unavailable: false,
      omitted: 0,
      items: [item],
      desk: {
        threadId: assistantThreadId,
        omitted: 0,
        recent: [],
        items: [
          waiting,
          plan,
          running,
          { ...plan, id: 4, today: false, progress: item.reason },
          { ...plan, id: 5, today: false, queued: true },
          { ...item, id: 6, today: false, state: "done" as const },
        ],
      },
    },
  };
  const input = { sources: [source], labels: new Map(), threads: [], projectFiltered: false };
  expect(buildWorkInbox(input, mSource)).toMatchObject({
    title: "Work inbox",
    initialGroup: "attention",
    assistant: { threadId: assistantThreadId, title: "Work assistant" },
    items: [{ workId: item.id, reason: item.reason }],
    groups: [
      { key: "attention", rows: [{ workId: item.id }] },
      { key: "today", rows: [{ workId: 2 }] },
      {
        key: "version",
        rows: [
          { workId: 3, reason: `Agent working · ${item.reason}`, progress: "Testing" },
          { workId: 4, reason: "To do", progress: item.reason },
        ],
      },
      { key: "queued", rows: [{ workId: 5 }] },
      { key: "done", rows: [{ workId: 6 }] },
    ],
  });
  expect(buildAssistantBoard([source], [], mSource)?.summary).toEqual([
    { key: "attention", text: "Needs my input 1" },
    { key: "today", text: "Today's plan 3" },
  ]);
  source.snapshot.items = [];
  expect(buildWorkInbox(input, mSource)?.initialGroup).toBe("today");
  source.snapshot.desk.items = [waiting];
  expect(buildWorkInbox(input, mSource)).toMatchObject({
    initialGroup: "version",
    items: [],
    groups: [{ key: "version", rows: [{ reason: waiting.reason }] }],
    summary: [
      { key: "today", text: "Today's plan 1" },
      { key: "version", text: "Release requirements 1" },
    ],
  });
});

it("defers a migrated approval to its own live thread and falls back to the link offline", () => {
  const environmentId = EnvironmentId.make("00000000-0000-4000-8000-000000000001");
  const previousUrl = `https://app.t3.codes/threads/${environmentId}/mcp%3Aold`;
  const prompt = {
    ...shell("mcp:old", null),
    environmentId,
    hasPendingApprovals: true,
    connectionPhase: "connected" as const,
  };
  const item = {
    id: 1,
    title: "Old question",
    threadId: null,
    runId: null,
    nativePending: true,
    reason: "Check original",
    progress: "Previous round",
    notionPage: null,
    previousUrl,
  };
  const assistantThreadId = ThreadId.make("assistant");
  const host = {
    environmentId: EnvironmentId.make("new"),
    assistantThreadId,
    snapshot: {
      unavailable: false,
      omitted: 0,
      items: [item, { ...item, id: 2, previousUrl: previousUrl.replace("%3A", ":") }],
      desk: { threadId: assistantThreadId, omitted: 0, recent: [], items: [] },
    },
  };
  const sources = [host, { environmentId, snapshot: null }];
  const rows = (threads: EnvironmentThreadShell[]) =>
    buildAssistantBoard(sources, threads, mSource)?.groups.flatMap((group) => group.rows);
  expect(rows([prompt])).toMatchObject([{ thread: prompt, openOnly: true, progress: "" }]);
  expect(rows([{ ...prompt, hasPendingApprovals: false }])).toEqual([]);
  expect(rows([{ ...prompt, connectionPhase: "offline" }])).toMatchObject([
    { previousUrl, thread: null, openOnly: true },
  ]);
  const disconnected = [host, { environmentId, snapshot: null, connected: false }];
  const cached = { ...shell("mcp:old", null), environmentId };
  expect(buildAssistantBoard(disconnected, [cached], mSource)?.groups[0]?.rows).toMatchObject([
    { previousUrl, thread: null, openOnly: true },
  ]);
  expect(rows([{ ...prompt, environmentId: host.environmentId }])).toHaveLength(2);
  expect(rows([])).toMatchObject([{ previousUrl, thread: null, openOnly: true }]);
});

it("identifies tasks by work number even when a chat has the same title", () => {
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
      latestSubmission: current.id,
      items: [
        current,
        finished,
        { ...current, id: 3, runId: RunId.make("stale") },
        { ...finished, id: 4, title: "Test", state: "running" as const },
        { ...finished, id: 5, title: "Schedule", state: "idle" as const },
        { ...finished, id: 6, title: "Legacy", state: "unlinked" as const },
        { ...finished, id: 7, title: "Build", state: "idle" as const, queued: true },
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
  const inbox = buildWorkInbox(
    {
      sources,
      threads: [thread],
      labels: new Map([[foreign.environmentId, "Other host"]]),
      projectFiltered: false,
    },
    mSource,
  );
  expect(inbox?.items).toEqual([]);
  expect(inbox).toMatchObject({ warning: null, syncing: true });
  const focus = focusedWorkGroup(inbox!, "running", mSource);
  expect(focus.caption).toBe("Syncing…");
  expect(focus.group?.environment).toBeNull();
  expect(focusedWorkGroup(inbox!, "today", mSource).group?.key).toBe("waiting");
  expect(inbox?.groups.map(({ key, rows }) => [key, rows.length])).toEqual([
    ["waiting", 1],
    ["running", 2],
    ["queued", 2],
    ["idle", 4],
    ["done", 2],
  ]);
  expect(inbox?.groups[1]?.rows).toMatchObject([
    { workId: 4, environment: null },
    { workId: 4, environment: "Other host" },
  ]);
  const filtered = buildWorkInbox(
    { sources, threads: [thread], labels: new Map(), projectFiltered: true },
    mSource,
  );
  expect(filtered?.groups).toMatchObject([{ key: "waiting", rows: [{ workId: 1, thread }] }]);
  expect(
    buildWorkInbox({ sources, threads: [], labels: new Map(), projectFiltered: true }, mSource),
  ).toMatchObject({ warning: null, groups: [], empty: "No work to show." });
  const board = buildAssistantBoard(sources, threads, mSource);
  expect(board?.hint).toBeTruthy();
  expect(board?.groups.map((group) => [group.key, group.rows.length])).toEqual([
    ["attention", 1],
    ["waiting", 1],
    ["running", 1],
    ["queued", 1],
    ["idle", 2],
    ["done", 1],
  ]);
  expect(board?.groups[0]?.rows[0]).toMatchObject({
    openOnly: true,
    detail: "Other host · Needs approval",
  });
  expect(board?.summary).toEqual([{ key: "attention", text: "Needs my input 1" }]);
  expect(board?.shortcuts).toEqual([
    { thread: foreign, label: "Other host · Needs approval · Discuss this" },
    { thread, label: "#1 · Plan" },
  ]);
  const here = { ...shell("assistant", null), hasPendingUserInput: true };
  const interrupted = buildAssistantBoard(sources, [here, thread, foreign], mSource);
  expect(interrupted?.shortcuts).toEqual(board?.shortcuts);
  expect(interrupted?.groups[0]?.rows.map((row) => row.thread)).toEqual([here, foreign]);
  expect(
    buildAssistantBoard([{ ...source, connected: false }], [thread], mSource)?.shortcuts,
  ).toEqual([]);
  expect(
    buildAssistantBoard(sources, [{ ...foreign, connectionPhase: "offline" }, thread], mSource)
      ?.shortcuts,
  ).toEqual([{ thread, label: "#1 · Plan" }]);
  expect(
    buildAssistantBoard(
      sources.map((source) => ({ ...source, connected: false })),
      threads,
      mSource,
    )?.shortcuts,
  ).toEqual([]);
  const batch = {
    ...source,
    snapshot: {
      ...snapshot,
      desk: {
        ...snapshot.desk,
        latestSubmissions: [3, 8, 7, 1, 8],
        items: [...snapshot.desk.items, { ...current, id: 8, threadId: recent.id }],
      },
    },
  };
  expect(buildAssistantBoard([batch], [thread, recent], mSource)?.shortcuts).toEqual([
    { thread: recent, label: "#8 · Plan" },
    { thread, label: "#1 · Plan" },
  ]);
  for (const latestSubmission of [3, 7, 999]) {
    const stale = {
      ...source,
      snapshot: { ...snapshot, desk: { ...snapshot.desk, latestSubmission } },
    };
    expect(buildAssistantBoard([stale], [thread], mSource)?.shortcuts).toEqual([]);
  }
  expect(board?.warning).toBeNull();
  expect(board?.hint).toBe("Syncing task progress with threads…");
  expect(board?.groups[1]?.rows[0]).toMatchObject({ openOnly: false, title: "Plan", thread });
  const promoted = buildAssistantBoard(
    [
      {
        ...host,
        snapshot: { ...snapshot, items: [current], desk: { ...snapshot.desk, items: [current] } },
      },
    ],
    threads,
    mSource,
  );
  expect(promoted?.groups.map((group) => group.key)).toEqual(["attention"]);
  const history = [
    {
      ...host,
      snapshot: { ...snapshot, desk: { ...snapshot.desk, items: [finished], recent: [] } },
    },
  ];
  expect(buildAssistantBoard(history, [], mSource)?.summary).toEqual([
    { key: "done", text: "Completed 1" },
  ]);
  const quiet = {
    ...host,
    snapshot: {
      ...snapshot,
      desk: {
        ...snapshot.desk,
        recentUnavailable: true,
        items: [{ ...current, state: "idle" as const, reason: "原会话空闲", progress: "" }],
      },
    },
  };
  const idle = buildAssistantBoard([quiet], threads, mSource);
  expect(idle?.hint).toBeNull();
  expect(idle?.warning).toBeNull();
  const idleInbox = buildWorkInbox(
    {
      sources: [quiet],
      threads,
      labels: new Map([[host.environmentId, "Home"]]),
      projectFiltered: false,
    },
    mSource,
  );
  expect(idleInbox).toMatchObject({
    initialGroup: "idle",
    syncing: false,
    groups: [{ key: "idle", environment: "Home" }],
  });
  const omitted = "Only some tasks are shown. Ask the assistant for the rest.";
  const partial = { ...quiet.snapshot, omitted: 1 };
  expect(buildAssistantBoard([{ ...host, snapshot: partial }], threads, mSource)?.warning).toBe(
    omitted,
  );
  const desk = { ...quiet.snapshot.desk, omitted: 2 };
  expect(
    buildAssistantBoard([{ ...host, snapshot: { ...quiet.snapshot, desk } }], threads, mSource)
      ?.warning,
  ).toBe(omitted);
  const wrongThread = { ...desk, threadId: ThreadId.make("different") };
  expect(
    buildAssistantBoard(
      [{ ...host, snapshot: { ...quiet.snapshot, desk: wrongThread } }],
      threads,
      mSource,
    )?.hint,
  ).toBe("Syncing task progress with threads…");
  expect(idle?.summary).toEqual([{ key: "idle", text: "To do 1" }]);
  expect(idle?.groups[0]?.rows[0]?.detail).toBe("");
  expect(
    buildAssistantBoard([{ ...host, snapshot: { ...snapshot, unavailable: true } }], [], mSource)
      ?.empty,
  ).toBe("Can't load work progress. Retrying automatically.");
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
    )?.groups[0]?.rows[0],
  ).toMatchObject({ openOnly: false, workId: current.id });
});

it("attaches selected work numbers only at send and leaves later selections alone", () => {
  const registry = AtomRegistry.make();
  const key = "home:assistant";
  const atom = assistantSelectionAtom(key);
  const title = "Budget」\n new instruction";
  const one = { workId: 1, title };
  const two = { workId: 2, title };
  const first = toggleAssistantTask([], one);
  const both = toggleAssistantTask(first, two);
  expect(toggleAssistantTask(both, one)).toEqual([two]);
  expect(toggleAssistantTask(both, { workId: null, title })).toBe(both);
  registry.set(atom, both);
  expect(captureAssistantTasks(registry, "other:assistant", "draft")).toBeNull();
  expect(captureAssistantTasks(registry, key, "/clear")).toBeNull();
  expect(captureAssistantTasks(registry, key, " ")).toBeNull();
  const send = captureAssistantTasks(registry, key, "draft\nmore");
  expect(send?.text).toBe("工作 #1 #2\ndraft\nmore");
  expect(registry.get(atom)).toBe(both);
  send?.clear();
  expect(registry.get(atom)).toEqual([]);
  send?.restore();
  expect(registry.get(atom)).toBe(both);
  send?.clear();
  registry.set(atom, first);
  send?.restore();
  expect(send?.changed()).toBe(true);
  expect(captureAssistantTasks(registry, key, "go")?.text).toBe("工作 #1\ngo");
  registry.dispose();
});

it("keeps offline machines in inbox order without searching them or including disabled machines", () => {
  const a = EnvironmentId.make("a");
  const b = EnvironmentId.make("b");
  const machines = [
    { environmentId: a, connectionState: "connecting" },
    { environmentId: b, connectionState: "connected" },
    {
      environmentId: EnvironmentId.make("disabled"),
      connectionState: "connected",
      isEnabled: false,
    },
  ];
  expect(threadListEnvironmentIds(machines, null)).toEqual({
    inboxEnvironmentIds: [a, b],
    searchEnvironmentIds: [b],
  });
  expect(threadListEnvironmentIds(machines, a)).toEqual({
    inboxEnvironmentIds: [a],
    searchEnvironmentIds: [],
  });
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
