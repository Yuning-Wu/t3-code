// oxlint-disable effecttsgo/global-timers -- Shelf placement timers run in web and native clients, outside an Effect runtime.
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorkInboxSnapshot } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M } from "gt-i18n";
import { resolveThreadRequest } from "./threadStatus.ts";
import {
  activeOrderKeyAt,
  sortActiveThreadsByOrderKey,
  type ActiveOrder,
  toSortableTimestamp,
} from "./threadSort.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

export const workInboxCopy = {
  tasksShort: msg("Tasks"),
  assistantShort: msg("Assistant"),
  syncing: msg("Syncing…"),
};

type InboxSource = {
  readonly environmentId: EnvironmentId;
  readonly label?: string | null;
  readonly connected?: boolean;
  readonly assistantThreadId?: ThreadId | null;
  /** Keep the disabled slot without making a cached id an actionable assistant. */
  readonly assistantPending?: boolean;
  readonly snapshot: WorkInboxSnapshot | null;
};

type WorkState = "today" | "version" | "running" | "queued" | "waiting" | "idle" | "done";

interface WorkInboxRow {
  readonly workId: number | null;
  readonly openOnly?: boolean;
  readonly today?: boolean;
  readonly key: string;
  readonly title: string;
  readonly environment: string | null;
  readonly reason: string;
  readonly progress: string;
  readonly notionUrl: string | null;
  readonly previousUrl?: string;
  readonly thread: EnvironmentThreadShell | null;
}

const requestLabels = {
  approval: msg("Needs approval"),
  input: msg("Needs your input"),
  action: msg("Needs you"),
  request: msg("Guest messages are waiting"),
};

const workWarnings = {
  unavailable: msg("Can't load work progress. Retrying automatically."),
  partial: msg("Only some tasks are shown."),
  more: msg("Only some tasks are shown. Ask the assistant for the rest."),
  syncing: msg("Syncing task progress with threads…"),
};

function currentDesk({ snapshot, assistantThreadId }: InboxSource) {
  return assistantThreadId &&
    !snapshot?.unavailable &&
    snapshot?.desk?.threadId === assistantThreadId
    ? snapshot.desk
    : undefined;
}

// WorkInboxSnapshot only accepts hosted links with either literal or escaped colons.
function previousTarget(url: string) {
  const parts = url.split("/");
  const threadId = parts.at(-1)!.replace(/%3a/gi, ":");
  return { threadId, key: JSON.stringify([parts.at(-2), threadId]) };
}

export function buildWorkInbox(
  input: {
    readonly sources: readonly InboxSource[];
    readonly threads: readonly EnvironmentThreadShell[];
    readonly labels: ReadonlyMap<EnvironmentId, string>;
    readonly projectFiltered: boolean;
  },
  m: M,
) {
  const rows = new Map<string, WorkInboxRow>();
  const warnings = new Set<string>();
  let syncing = false;
  const sources = new Map(input.sources.map((source) => [source.environmentId, source]));
  if (!sources.size) return null;
  const linked = new Set<string>();
  const previousPrompts = new Set<string>();
  for (const source of input.sources) {
    const { snapshot } = source;
    if (!snapshot || snapshot.unavailable) continue;
    for (const item of currentDesk(source)?.items ?? []) {
      if (item.threadId !== null) linked.add(item.threadId);
    }
    for (const item of snapshot.items) {
      if (item.threadId !== null) linked.add(item.threadId);
      if (item.nativePending && item.previousUrl) {
        const previous = previousTarget(item.previousUrl);
        linked.add(previous.threadId);
        previousPrompts.add(previous.key);
      }
    }
  }
  const targets = new Map<string, EnvironmentThreadShell>();
  for (const thread of input.threads) {
    const source = sources.get(thread.environmentId);
    if (!source || source.connected === false || source.assistantPending) continue;
    const request = resolveThreadRequest(thread);
    if (request === null && !linked.has(thread.id)) continue;
    const key = JSON.stringify([thread.environmentId, thread.id]);
    if (previousPrompts.has(key)) {
      // The old report has no run id. Only the live shell knows if a native prompt still exists.
      if (thread.connectionPhase && thread.connectionPhase !== "connected") continue;
      previousPrompts.delete(key);
    }
    if (thread.archivedAt || thread.deletedAt || thread.handoff?.state === "departed") continue;
    if (linked.has(thread.id)) targets.set(key, thread);
    if (request === null) continue;
    rows.set(key, {
      key,
      thread,
      openOnly: true,
      workId: null,
      title: thread.title,
      reason: m(requestLabels[request]),
      environment: input.labels.get(thread.environmentId) ?? null,
      progress: "",
      notionUrl: null,
    });
  }
  const statusLabels = {
    waiting: m(msg("Waiting on others")),
    running: m(msg("Agent working")),
    idle: m(msg("To do")),
  };
  const tasks: Record<WorkState, WorkInboxRow[]> = {
    today: [],
    version: [],
    running: [],
    queued: [],
    waiting: [],
    idle: [],
    done: [],
  };
  const matched = new Set<string>();
  for (const source of input.sources) {
    const { environmentId, snapshot, assistantThreadId } = source;
    if (!snapshot) continue;
    const environment = input.labels.get(environmentId) ?? null;
    const warn = (message: string) =>
      warnings.add([environment, message].filter(Boolean).join(" · "));
    if (snapshot.unavailable) {
      warn(m(workWarnings.unavailable));
      continue;
    }
    for (const item of snapshot.items) {
      const target = JSON.stringify([environmentId, item.threadId]);
      const thread = item.threadId === null ? null : targets.get(target);
      if (thread === undefined || (thread === null && input.projectFiltered)) continue;
      if (thread && (thread.latestRun?.runId ?? null) !== item.runId) continue;
      const notionUrl = item.notionPage ? `https://app.notion.com/p/${item.notionPage}` : null;
      // Without its live host, keep one read-only link per migrated prompt.
      if (
        item.nativePending &&
        item.previousUrl &&
        !previousPrompts.delete(previousTarget(item.previousUrl).key)
      )
        continue;
      // Native prompts can resolve before the next report. Never recreate them from a snapshot.
      if (item.nativePending && !item.previousUrl) {
        const prompt = rows.get(target);
        if (prompt) {
          // Several tasks may share a thread. Only attach details they agree on.
          const first = !matched.has(target);
          matched.add(target);
          rows.set(target, {
            ...prompt,
            notionUrl: first || prompt.notionUrl === notionUrl ? notionUrl : null,
            progress: first || prompt.progress === item.progress ? item.progress : "",
          });
        }
        continue;
      }
      const key = JSON.stringify([environmentId, item.id]);
      rows.set(key, {
        key,
        thread,
        environment,
        workId: item.nativePending ? null : item.id,
        ...(item.nativePending && { openOnly: true }),
        ...(item.previousUrl && { previousUrl: item.previousUrl }),
        ...(item.today && { today: true }),
        title: item.title,
        reason: item.reason,
        progress: item.progress,
        notionUrl,
      });
    }
    if (snapshot.omitted) warn(m(assistantThreadId ? workWarnings.more : workWarnings.partial));
    if (!assistantThreadId) continue;
    const desk = currentDesk(source);
    if (!desk) {
      if (!snapshot.omitted) syncing = true;
      continue;
    }
    const listed = new Set(snapshot.items.map((item) => item.id));
    for (const item of desk.items) {
      if (listed.has(item.id)) continue;
      const thread =
        item.threadId === null ? null : targets.get(JSON.stringify([environmentId, item.threadId]));
      if (input.projectFiltered && !thread) continue;
      if (thread && resolveThreadRequest(thread)) continue;
      if (thread === undefined || (thread && (thread.latestRun?.runId ?? null) !== item.runId)) {
        syncing = true;
        continue;
      }
      const state = item.state === "unlinked" ? "idle" : item.state;
      let group: WorkState =
        state !== "idle" ? state : item.queued ? "queued" : item.today ? "today" : "idle";
      let reason =
        item.progress.startsWith(item.reason) ||
        (item.state === "idle" && item.reason === "原会话空闲")
          ? ""
          : item.reason;
      if (
        item.version?.trim() &&
        (group === "running" || group === "waiting" || group === "idle")
      ) {
        const status = statusLabels[group];
        if (!item.reason.endsWith(status) && !item.progress.startsWith(status)) {
          reason = reason ? `${status} · ${reason}` : status;
        }
        group = "version";
      }
      listed.add(item.id);
      tasks[group].push({
        key: JSON.stringify([environmentId, item.id]),
        workId: item.id,
        ...(item.previousUrl && { previousUrl: item.previousUrl }),
        ...(item.today && { today: true }),
        title: item.title,
        thread,
        environment,
        reason,
        progress: item.progress,
        notionUrl: item.notionPage ? `https://app.notion.com/p/${item.notionPage}` : null,
      });
    }
    if (!snapshot.omitted && desk.omitted) warn(m(workWarnings.more));
  }
  const host = input.sources.find((source) => source.assistantThreadId);
  const assistant = host?.assistantThreadId
    ? {
        environmentId: host.environmentId,
        threadId: host.assistantThreadId,
        title: m(msg("Work assistant")),
      }
    : null;
  const showAssistant =
    assistant !== null || input.sources.some((source) => source.assistantPending);
  const empty = rows.size === 0 && warnings.size === 0;
  if (!showAssistant && empty) return null;
  const items = [...rows.values()];
  const needsYou = assistant ? m(msg("Needs my input")) : m(msg("Needs you"));
  const all = [
    { key: "attention", label: needsYou, rows: items },
    { key: "today", label: m(msg("Today's plan")), rows: tasks.today },
    { key: "version", label: m(msg("Release requirements")), rows: tasks.version },
    { key: "waiting", label: statusLabels.waiting, rows: tasks.waiting },
    { key: "running", label: statusLabels.running, rows: tasks.running },
    { key: "queued", label: m(msg("Queued")), rows: tasks.queued },
    { key: "idle", label: statusLabels.idle, rows: tasks.idle },
    { key: "done", label: m(msg("Completed")), rows: tasks.done },
  ] as const;
  const groups = all
    .filter((group) => group.rows.length > 0)
    .map((group) => {
      const environment = group.rows[0]?.environment ?? null;
      return {
        ...group,
        environment: group.rows.every((row) => row.environment === environment)
          ? environment
          : null,
      };
    });
  const first = groups[0];
  return {
    assistant,
    showAssistant,
    tasksDisabled: !assistant && empty,
    title: showAssistant ? m(msg("Work inbox")) : needsYou,
    empty: host?.snapshot ? m(msg("No work to show.")) : m(msg("Loading…")),
    failed: m(msg("Couldn't open the assistant. Try again.")),
    openLabel: m(msg("Open thread")),
    taskLabel: m(msg("Open in Notion")),
    syncing: syncing || (showAssistant && !assistant),
    warning: [...warnings].join(" · ") || null,
    items,
    groups,
    initialGroup: first?.key,
    // A planned task stays in its actionable group. Count it once in the plan summary too.
    summary: all.flatMap(({ key, label, rows }) => {
      if (key !== "today" && key !== first?.key && (first?.key === "attention" || key === "done"))
        return [];
      const count =
        key === "today"
          ? groups.reduce((total, group) => total + group.rows.filter((row) => row.today).length, 0)
          : rows.length;
      return count ? [{ key, text: `${label} ${count}` }] : [];
    }),
  };
}

export type WorkInbox = NonNullable<ReturnType<typeof buildWorkInbox>>;

/** A single focused group keeps the mobile inbox from pushing conversations off-screen. */
export function focusedWorkGroup(inbox: WorkInbox, selected: WorkInbox["initialGroup"], m: M) {
  const group = inbox.groups.find(({ key }) => key === selected) ?? inbox.groups[0];
  const context = [group?.environment, inbox.syncing && m(workInboxCopy.syncing)]
    .filter(Boolean)
    .join(" · ");
  return { group, caption: context || (!group && !inbox.warning ? inbox.empty : null) };
}

/** Prefer the live conversation. Fall back to a previous conversation, then the task page. */
export function workTaskPreview(row: WorkInboxRow, showEnvironment: boolean) {
  const { workId, title, reason, progress, thread, previousUrl, notionUrl } = row;
  return {
    heading: workId === null ? title : `#${workId}  ${title}`,
    summary: [showEnvironment && row.environment, reason, progress].filter(Boolean).join(" · "),
    primaryUrl: thread ? null : (previousUrl ?? notionUrl),
  };
}

export function assistantEnvironmentKey(
  environmentId: EnvironmentId,
  threads: readonly EnvironmentThreadShell[],
) {
  return JSON.stringify([
    ...new Set([environmentId, ...threads.map((thread) => thread.environmentId)]),
  ]);
}

type AssistantTask = { readonly workId: number; readonly title: string };

export const assistantSelectionAtom = Atom.family((_threadKey: string) =>
  Atom.make<readonly AssistantTask[]>([]).pipe(Atom.keepAlive),
);

export function toggleAssistantTask(
  tasks: readonly AssistantTask[],
  { workId, title }: Pick<WorkInboxRow, "workId" | "title">,
) {
  if (workId === null || !Number.isSafeInteger(workId) || workId <= 0) return tasks;
  return tasks.some((task) => task.workId === workId)
    ? tasks.filter((task) => task.workId !== workId)
    : [...tasks, { workId, title }];
}

// Titles come from outside the chat. Only stable work numbers accompany the user's own message.
export function captureAssistantTasks(
  registry: AtomRegistry.AtomRegistry,
  threadKey: string,
  text: string,
) {
  if (!text.trim() || text.trimStart().startsWith("/")) return null;
  const atom = assistantSelectionAtom(threadKey);
  const tasks = registry.get(atom);
  if (!tasks.length) return null;
  const cleared: readonly AssistantTask[] = [];
  return {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Swarm parses this fixed work-number prefix in every locale.
    text: `工作 ${tasks.map((task) => `#${task.workId}`).join(" ")}\n${text}`,
    changed: () => registry.get(atom) !== tasks,
    clear() {
      if (registry.get(atom) === tasks) registry.set(atom, cleared);
    },
    restore() {
      if (registry.get(atom) === cleared) registry.set(atom, tasks);
    },
  };
}

/** Rebuild from live native prompts and the current Swarm report every time either changes. */
export function buildAssistantBoard(
  sources: readonly InboxSource[],
  threads: readonly EnvironmentThreadShell[],
  m: M,
) {
  // The host is first in assistantEnvironmentKey. Other machines' native prompts stay local.
  const host = sources[0];
  if (!host?.assistantThreadId) return null;
  const labels = new Map<EnvironmentId, string>();
  const scoped: InboxSource[] = sources.map((source) => {
    if (source === host) return host;
    if (source.label) labels.set(source.environmentId, source.label);
    return { ...source, assistantThreadId: null, snapshot: null };
  });
  const inbox = buildWorkInbox({ sources: scoped, threads, labels, projectFiltered: false }, m);
  if (!inbox?.assistant) return null;
  const groups = inbox.groups.map((group) => ({
    ...group,
    rows: group.rows.map((row) => ({
      ...row,
      openOnly: row.openOnly || row.workId === null || !Number.isSafeInteger(row.workId),
      detail: [row.environment, row.reason, row.progress].filter(Boolean).join(" · "),
    })),
  }));
  // The current chat already presents its own prompt. Keep its row, but reserve shortcuts for other chats.
  const canLink = ({ thread }: WorkInboxRow) =>
    thread &&
    !(thread.environmentId === host.environmentId && thread.id === host.assistantThreadId) &&
    (!thread.connectionPhase || thread.connectionPhase === "connected") &&
    scoped.some(
      (source) => source.environmentId === thread.environmentId && source.connected !== false,
    );
  const desk = currentDesk(host);
  const latest = desk?.latestSubmissions ?? (desk?.latestSubmission ? [desk.latestSubmission] : []);
  const rows = groups.flatMap((group) => group.rows);
  const prompts = inbox.items.filter((row) => row.openOnly && canLink(row));
  const shortcuts: { thread: EnvironmentThreadShell; label: string }[] = [];
  const pending = prompts.filter(
    ({ thread }) =>
      thread?.environmentId === host.environmentId &&
      host.snapshot?.items.some(
        (item) => latest.includes(item.id) && item.nativePending && item.threadId === thread.id,
      ),
  );
  for (const prompt of pending.length ? pending : prompts.slice(0, 1)) {
    if (prompt.thread) {
      shortcuts.push({
        thread: prompt.thread,
        label: [prompt.environment, prompt.reason, prompt.title].filter(Boolean).join(" · "),
      });
    }
  }
  for (const id of latest) {
    const row = rows.find((item) => item.workId === id && canLink(item));
    if (row?.thread && !shortcuts.some(({ thread }) => thread === row.thread)) {
      shortcuts.push({ thread: row.thread, label: `#${id} · ${row.title}` });
    }
  }
  const { warning } = inbox;
  return {
    groups,
    shortcuts,
    summary: inbox.summary,
    overview: m(msg("Work overview")),
    remove: m(msg("Remove")),
    hint: inbox.syncing
      ? m(workWarnings.syncing)
      : rows.filter((row) => !row.openOnly).length > 1
        ? m(msg("Select one or more tasks, then type your message. The arrow opens the original."))
        : null,
    empty:
      warning ??
      (inbox.syncing
        ? m(workWarnings.syncing)
        : host.snapshot
          ? m(msg("Send a task to run in the background while you keep chatting."))
          : m(msg("Loading…"))),
    warning,
    openLabel: inbox.openLabel,
    taskLabel: inbox.taskLabel,
    title: inbox.assistant.title,
  };
}

type WorkingThreadInput = Pick<
  EnvironmentThreadShell,
  | "hasActionableProposedPlan"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "interactionMode"
  | "latestRun"
  | "runtime"
  | "remoteWorking"
>;

export function isThreadWorking(thread: WorkingThreadInput): boolean {
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return false;
  return isThreadRunWorking(thread);
}

/** Like `isThreadWorking`, but a pending guest request does not pause the run itself. */
export function isThreadRunWorking(thread: WorkingThreadInput): boolean {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return false;
  if (thread.pendingSubagentRequest != null) return false;
  if (thread.remoteWorking) return true;
  if (!threadRuntimeIsActive(thread.runtime) && thread.runtime?.status !== "idle") return false;
  const run = thread.latestRun;
  const runSettled =
    run !== null &&
    run.status !== "preparing" &&
    run.status !== "queued" &&
    run.status !== "starting" &&
    run.status !== "running" &&
    run.status !== "waiting" &&
    thread.runtime?.activeRunId !== run.runId;
  return !(thread.interactionMode === "plan" && thread.hasActionableProposedPlan && runSettled);
}

/**
 * A thread its own client is launching reads as preparing until its first run lands.
 * The server commits the thread before its run, so the list would otherwise place it twice.
 */
export function asLaunchingThread<T extends EnvironmentThreadShell>(thread: T): T {
  if (thread.latestRun !== null || thread.runtime !== null) return thread;
  return {
    ...thread,
    runtime: {
      status: "preparing",
      activeRunId: null,
      providerInstanceId: thread.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt: thread.updatedAt,
    },
  };
}

type InboxThreadInput = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "createdAt" | "unsettledAt" | "latestRun"
> &
  Partial<
    Pick<EnvironmentThreadShell, "activeOrderKey" | "activeOrderAt" | "archivedAt" | "group">
  >;

const ORDER_CLOCK_SKEW_MS = 60_000;

// Shells are immutable, so an unchanged row keeps its key while others stream updates.
const inboxKeys = new WeakMap<InboxThreadInput, { at: number | undefined; key: string }>();

function inboxThreadSortKey(thread: InboxThreadInput, observedReturnAt?: number): string {
  const cached = inboxKeys.get(thread);
  if (cached !== undefined && cached.at === observedReturnAt) return cached.key;
  const key = computeInboxThreadSortKey(thread, observedReturnAt);
  inboxKeys.set(thread, { at: observedReturnAt, key });
  return key;
}

function computeInboxThreadSortKey(thread: InboxThreadInput, observedReturnAt?: number): string {
  const returnedAt = Math.max(
    toSortableTimestamp(thread.createdAt) ?? 0,
    toSortableTimestamp(thread.unsettledAt ?? undefined) ?? 0,
    toSortableTimestamp(thread.latestRun?.requestedAt ?? undefined) ?? 0,
    toSortableTimestamp(thread.latestRun?.completedAt ?? undefined) ?? 0,
  );
  // The tracker drops an observed return when it sees a later move, so one still here is newer
  // than the move. Comparing it to the stamp would mix two clocks.
  return (
    (observedReturnAt === undefined ? arrangedInboxKey(thread, returnedAt) : null) ??
    activeOrderKeyAt(Math.max(returnedAt, observedReturnAt ?? 0))
  );
}

function arrangedInboxKey(thread: InboxThreadInput, returnedAt: number): string | null {
  const orderedAt = toSortableTimestamp(thread.activeOrderAt ?? undefined);
  // No stamp: saved before Working allowed moves, or by a server too old to stamp. Sort by return.
  if (thread.activeOrderKey == null || orderedAt === null || returnedAt > orderedAt) return null;
  // A midpoint above the first row can sort years into the future. A later return must beat it.
  // The margin keeps a drop above a fresh return in place when the two servers' clocks differ.
  const top = activeOrderKeyAt(orderedAt + ORDER_CLOCK_SKEW_MS);
  return thread.activeOrderKey < top ? top : thread.activeOrderKey;
}

/** Active order with the Working section on: a thread goes to the top when it returns. */
export function inboxActiveOrder<T extends InboxThreadInput>(
  observedReturnAt?: (thread: T) => number | undefined,
): ActiveOrder<T> {
  return {
    key: (thread) => inboxThreadSortKey(thread, observedReturnAt?.(thread)),
    arrangedKey: arrangedInboxKey,
    originAt: inboxOriginAt,
  };
}

// The run a group's first thread last returned from before the group formed, by thread and
// formation time. One entry per group seen, so it stays small.
const originReturns = new Map<string, number>();

// The shell keeps only the latest run, so a run after the group formed hides the earlier return.
// This client then uses the return it saw before. A client that never saw it uses the formation
// time: the latest place the thread could have had, and exact when it opened the child mid-run.
function inboxOriginAt(thread: InboxThreadInput, formedAt: number): number {
  const requestedAt = toSortableTimestamp(thread.latestRun?.requestedAt ?? undefined) ?? 0;
  const completedAt = toSortableTimestamp(thread.latestRun?.completedAt ?? undefined) ?? 0;
  const key = `${thread.environmentId}:${thread.id}:${formedAt}`;
  if (requestedAt > formedAt || completedAt > formedAt) return originReturns.get(key) ?? formedAt;
  const returnedAt = requestedAt > completedAt ? requestedAt : completedAt;
  if (formedAt !== Number.POSITIVE_INFINITY) originReturns.set(key, returnedAt);
  return returnedAt;
}

export function sortInboxThreadsByReturn<T extends InboxThreadInput>(
  threads: readonly T[],
  observedReturnAt?: (thread: T) => number | undefined,
  context?: readonly T[],
): T[] {
  return sortActiveThreadsByOrderKey(threads, inboxActiveOrder(observedReturnAt), context);
}

type WorkingSortInput = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "createdAt" | "latestRun" | "latestUserAuthoredMessageAt"
>;

export function sortWorkingThreadsBySend<T extends WorkingSortInput>(threads: readonly T[]): T[] {
  const timestamps = new Map(
    threads.map((thread) => [
      thread,
      Math.max(
        toSortableTimestamp(thread.createdAt) ?? 0,
        toSortableTimestamp(
          (thread.latestUserAuthoredMessageAt === undefined
            ? thread.latestRun?.requestedAt
            : thread.latestUserAuthoredMessageAt) ?? undefined,
        ) ?? 0,
      ),
    ]),
  );
  return sortNewestFirst(threads, timestamps);
}

function sortNewestFirst<T extends Pick<EnvironmentThreadShell, "id" | "environmentId">>(
  threads: readonly T[],
  timestamps: ReadonlyMap<T, number>,
): T[] {
  return [...threads].sort(
    (left, right) =>
      timestamps.get(right)! - timestamps.get(left)! ||
      left.id.localeCompare(right.id) ||
      left.environmentId.localeCompare(right.environmentId),
  );
}

type TrackedInboxThread = WorkingThreadInput &
  InboxThreadInput &
  Partial<
    Pick<
      EnvironmentThreadShell,
      | "archivedAt"
      | "deletedAt"
      | "pinnedAt"
      | "settledOverride"
      | "settledAt"
      | "snoozedAt"
      | "snoozedUntil"
      | "pendingGuestMessageCount"
    >
  >;

type ThreadKeyInput = Pick<EnvironmentThreadShell, "environmentId" | "id">;

/**
 * How long a thread that stopped working keeps reading as working. An orchestrator
 * run can end moments before its continuation starts, so clients wait this long
 * before treating the thread as done.
 */
const WORKING_EXIT_GRACE_MS = 2_000;

/**
 * A run that ended this long ago has no continuation about to start, so its thread gets no
 * grace. A client sees this for work that ended while it was closed or disconnected; the
 * margin is wide so a client clock that runs ahead of the server does not cancel the grace.
 */
const STALE_EXIT_MS = 60_000;

/**
 * Keep one at module scope so placement survives routes that unmount the list. Call
 * `observe` when the shells or the snapshot version change, or with null while the beta
 * is off. Its result stays fixed, so a list built from it can be cached.
 */
interface InboxTrackState {
  working: boolean;
  pending: { deadline: number; completedAt: number | null } | null;
  hasPlacement: boolean;
  archivedAt: string | null;
  deletedAt: string | null;
  pinnedAt: string | null;
  settledOverride: string | null;
  settledAt: string | null;
  snoozedAt: string | null;
  snoozedUntil: string | null;
  activeOrderKey: string | null;
  endedAtIso: string | null;
  endedAt: number | null;
  orderedAt: string | null;
  epoch: number;
}

const EMPTY_INBOX_RETURNS: ReadonlyMap<string, number> = new Map();

export function createInboxReturnTracker() {
  const keyOf = (thread: ThreadKeyInput) => `${thread.environmentId}:${thread.id}`;
  const states = new Map<string, InboxTrackState>();
  const returns = new Map<string, number>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;
  let observeEpoch = 0;
  let lastObservedWorking: ReadonlyMap<string, boolean> | null = null;
  let lastObservedReturns: ReadonlyMap<string, number> | null = null;
  let lastObserved: {
    readonly isWorking: (thread: WorkingThreadInput & ThreadKeyInput) => boolean;
    readonly returnedAt: (thread: ThreadKeyInput) => number | undefined;
  } | null = null;
  const now = () => {
    // oxlint-disable-next-line effecttsgo/global-date -- The grace deadline is wall-clock time shared by web and native clients.
    return Date.now();
  };
  const schedule = (knownNext?: number) => {
    let next = knownNext;
    if (next === undefined) {
      next = Infinity;
      for (const state of states.values()) {
        if (state.pending !== null && state.pending.deadline < next) next = state.pending.deadline;
      }
    }
    if (next === Infinity) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        const at = now();
        for (const [key, state] of states) {
          if (state.pending !== null && state.pending.deadline <= at) {
            state.working = false;
            returns.set(key, state.pending.completedAt ?? at);
            state.pending = null;
          }
        }
        lastObserved = null;
        lastObservedWorking = null;
        lastObservedReturns = null;
        schedule();
        version++;
        for (const listener of listeners) listener();
      },
      Math.max(0, next - now()),
    );
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => version,
    observe(threads: readonly TrackedInboxThread[] | null): {
      readonly isWorking: (thread: WorkingThreadInput & ThreadKeyInput) => boolean;
      readonly returnedAt: (thread: ThreadKeyInput) => number | undefined;
    } {
      if (threads === null) {
        clearTimeout(timer);
        timer = undefined;
        states.clear();
        returns.clear();
        lastObserved = null;
        lastObservedWorking = null;
        lastObservedReturns = null;
        return { isWorking: isThreadWorking, returnedAt: () => undefined };
      }
      observeEpoch += 1;
      const epoch = observeEpoch;
      const initialStateCount = states.size;
      let seenExisting = 0;
      let sawDuplicate = false;
      let workingChanged = false;
      let returnsChanged = false;
      let nextDeadline = Infinity;
      const at = now();
      let observedAt: string | undefined;
      for (let i = 0; i < threads.length; i += 1) {
        const thread = threads[i]!;
        const key = keyOf(thread);
        const previous = states.get(key);
        if (previous !== undefined) {
          if (previous.epoch === epoch) sawDuplicate = true;
          else seenExisting += 1;
        }
        const actual = isThreadWorking(thread);
        const hasPlacement = actual || previous?.working === true;
        const archivedAt = hasPlacement ? (thread.archivedAt ?? null) : null;
        const deletedAt = hasPlacement ? (thread.deletedAt ?? null) : null;
        const pinnedAt = hasPlacement ? (thread.pinnedAt ?? null) : null;
        const settledOverride = hasPlacement ? (thread.settledOverride ?? null) : null;
        const settledAt = hasPlacement ? (thread.settledAt ?? null) : null;
        const snoozedAt = hasPlacement ? (thread.snoozedAt ?? null) : null;
        const snoozedUntil = hasPlacement ? (thread.snoozedUntil ?? null) : null;
        const activeOrderKey = hasPlacement ? (thread.activeOrderKey ?? null) : null;
        const completedAtIso = thread.latestRun?.completedAt ?? null;
        const endedAt =
          previous !== undefined && previous.endedAtIso === completedAtIso
            ? previous.endedAt
            : toSortableTimestamp(completedAtIso ?? undefined);
        let pending: { deadline: number; completedAt: number | null } | null = null;
        let completedAt: number | null = null;
        if (!actual && previous?.working) {
          // Use the same completion time before and after reload. The grace delays display only.
          // Background work can return without a new completion, so keep its observed return time.
          completedAt =
            endedAt !== previous.endedAt ? endedAt : (previous.pending?.completedAt ?? null);
          const actionable =
            thread.hasPendingApprovals ||
            thread.hasPendingUserInput ||
            thread.pendingSubagentRequest != null ||
            (thread.pendingGuestMessageCount ?? 0) > 0 ||
            (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) ||
            thread.runtime?.lastError != null ||
            thread.latestRun?.status === "failed";
          const moved =
            !previous.hasPlacement ||
            previous.archivedAt !== archivedAt ||
            previous.deletedAt !== deletedAt ||
            previous.pinnedAt !== pinnedAt ||
            previous.settledOverride !== settledOverride ||
            previous.settledAt !== settledAt ||
            previous.snoozedAt !== snoozedAt ||
            previous.snoozedUntil !== snoozedUntil ||
            previous.activeOrderKey !== activeOrderKey;
          const excluded =
            thread.archivedAt != null ||
            thread.deletedAt != null ||
            thread.pinnedAt != null ||
            thread.settledOverride === "settled" ||
            effectiveSnoozed(thread, {
              // oxlint-disable-next-line effecttsgo/global-date -- Snooze checks compare wall-clock ISO times.
              now: (observedAt ??= new Date(at).toISOString()),
            });
          // A run end already seen while the thread kept working (background subagents) is not stale.
          const endedLongAgo =
            endedAt !== null && endedAt <= at - STALE_EXIT_MS && previous.endedAt !== endedAt;
          if (!actionable && !moved && !excluded && !endedLongAgo) {
            pending = {
              deadline: previous.pending?.deadline ?? at + WORKING_EXIT_GRACE_MS,
              completedAt,
            };
          }
        }
        const working = actual || (pending !== null && pending.deadline > at);
        if (previous?.working && !working) {
          const returnTime = completedAt ?? at;
          if (returns.get(key) !== returnTime) {
            returns.set(key, returnTime);
            returnsChanged = true;
          }
        }
        // A move seen after the return replaces it, whatever the client and server clocks say.
        const orderedAt = thread.activeOrderAt ?? null;
        if (previous !== undefined && previous.orderedAt !== orderedAt) {
          if (returns.delete(key)) returnsChanged = true;
        }
        const nextPending = working ? pending : null;
        if (nextPending !== null && nextPending.deadline < nextDeadline) {
          nextDeadline = nextPending.deadline;
        }
        if (previous === undefined) {
          workingChanged = true;
          states.set(key, {
            working,
            pending: nextPending,
            hasPlacement,
            archivedAt,
            deletedAt,
            pinnedAt,
            settledOverride,
            settledAt,
            snoozedAt,
            snoozedUntil,
            activeOrderKey,
            endedAtIso: completedAtIso,
            endedAt,
            orderedAt,
            epoch,
          });
        } else {
          if (previous.working !== working) workingChanged = true;
          previous.working = working;
          previous.pending = nextPending;
          previous.hasPlacement = hasPlacement;
          previous.archivedAt = archivedAt;
          previous.deletedAt = deletedAt;
          previous.pinnedAt = pinnedAt;
          previous.settledOverride = settledOverride;
          previous.settledAt = settledAt;
          previous.snoozedAt = snoozedAt;
          previous.snoozedUntil = snoozedUntil;
          previous.activeOrderKey = activeOrderKey;
          previous.endedAtIso = completedAtIso;
          previous.endedAt = endedAt;
          previous.orderedAt = orderedAt;
          previous.epoch = epoch;
        }
      }
      if (seenExisting < initialStateCount) {
        for (const [key, state] of states) {
          if (state.epoch !== epoch) {
            states.delete(key);
            workingChanged = true;
            if (returns.delete(key)) returnsChanged = true;
          }
        }
      }
      schedule(sawDuplicate ? undefined : nextDeadline);
      if (lastObserved !== null && !workingChanged && !returnsChanged) {
        return lastObserved;
      }
      const observedWorking =
        lastObservedWorking !== null && !workingChanged
          ? lastObservedWorking
          : (() => {
              const map = new Map<string, boolean>();
              for (const [key, state] of states) map.set(key, state.working);
              return map;
            })();
      const observedReturns =
        lastObservedReturns !== null && !returnsChanged
          ? lastObservedReturns
          : returns.size === 0
            ? EMPTY_INBOX_RETURNS
            : new Map(returns);
      lastObservedWorking = observedWorking;
      lastObservedReturns = observedReturns;
      lastObserved = {
        isWorking: (thread) => observedWorking.get(keyOf(thread)) ?? isThreadWorking(thread),
        returnedAt: (thread) => observedReturns.get(keyOf(thread)),
      };
      return lastObserved;
    },
    isWorking: (thread: WorkingThreadInput & ThreadKeyInput) =>
      states.get(keyOf(thread))?.working ?? isThreadWorking(thread),
    returnedAt: (thread: ThreadKeyInput) => returns.get(keyOf(thread)),
  };
}
