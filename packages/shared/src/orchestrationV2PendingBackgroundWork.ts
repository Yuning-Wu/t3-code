import { type ThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  isOrchestrationV2WorkActive,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { resolveT3McpToolId } from "./t3McpToolPresentation.ts";

const BACKGROUND_TURN_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  "command_execution",
  "dynamic_tool",
  "subagent",
]);

// Plans and text streams can stay open across tool calls without executing work.
const EXECUTION_TURN_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  ...BACKGROUND_TURN_ITEM_TYPES,
  "file_change",
  "file_search",
  "web_search",
  "compaction",
]);

// waiting is completed work awaiting checkpoints. rolled_back passes rollbackEndedBackgroundWork first.
const SETTLED_FOR_BACKGROUND_WAIT_RUN_STATUSES = new Set<OrchestrationV2Run["status"]>([
  "cancelled",
  "completed",
  "failed",
  "interrupted",
  "rolled_back",
  "waiting",
]);

export type PendingBackgroundWorkTask = OrchestrationV2PendingBackgroundTask;

export function turnItemUpdateCanEndBackgroundWork(
  item: Pick<OrchestrationV2TurnItem, "type" | "status">,
): boolean {
  return BACKGROUND_TURN_ITEM_TYPES.has(item.type) && !isOrchestrationV2WorkActive(item.status);
}

const T3_TOOL_CALL_PROXY_PATTERN = /^(?:(?:mcp[-_]{1,2})?t3[-_ ]?code(?:__|[-_.:/ ]))?tool_call$/iu;

type ItemFields = "type" | "runId" | "status";
type WaitItem =
  | Pick<
      Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
      ItemFields | "toolName" | "input" | "startedAt"
    >
  | Pick<Extract<OrchestrationV2TurnItem, { type: "subagent" }>, ItemFields | "origin">
  | Pick<Exclude<OrchestrationV2TurnItem, { type: "dynamic_tool" | "subagent" }>, ItemFields>;

const NOT_WAITING = { blockedOnThreadWait: false, waitUntil: null } as const;

export function nativeWaitKind(tool: string | null) {
  switch (tool) {
    case "clock.sleep":
    case "schedule":
      return "timer";
    case "collaboration.wait_agent":
    case "swarm_wait":
    case "Wait for swarm board":
      return "agents";
    default:
      return null;
  }
}

/** Also used by the shell stream, which skips ordinary updates to child transcripts. */
export function resolveWaitDynamicTool(toolName: string | null, input: unknown) {
  if (toolName === null) return null;
  const proxy = T3_TOOL_CALL_PROXY_PATTERN.test(toolName) && Predicate.isObject(input);
  const name = proxy ? Reflect.get(input, "name") : toolName;
  if (typeof name !== "string") return null;
  const args = proxy ? Reflect.get(input, "arguments") : input;
  const kind = nativeWaitKind(name);
  if (kind !== null) return { kind, name, args };
  const tool = resolveT3McpToolId(name);
  if (
    tool === "t3_thread_wait" ||
    tool === "preview_wait_for" ||
    (tool === "delegate_task" && Predicate.isObject(args) && Reflect.get(args, "mode") === "wait")
  )
    return { kind: "tool" as const, name, args };
  return null;
}

function timerDeadline(tool: string, input: unknown, startedAt: DateTime.Utc | null) {
  if (startedAt == null || !Predicate.isObject(input)) return null;
  const value = Reflect.get(input, tool === "clock.sleep" ? "duration_ms" : "DurationSeconds");
  if (typeof value !== "number" || value <= 0) return null;
  const ms = startedAt.epochMilliseconds + value * (tool === "clock.sleep" ? 1 : 1_000);
  return Option.getOrNull(DateTime.make(ms));
}

// A wait is still an interruptible run. Never hide concurrent foreground work
// behind it, or infer a wake from a wall clock, a command string or an idle gap.
export function deriveThreadWait(input: {
  readonly activeRun: Pick<OrchestrationV2Run, "id" | "status"> | null;
  readonly turnItems: ReadonlyArray<WaitItem>;
}): { readonly blockedOnThreadWait: boolean; readonly waitUntil: string | null } {
  if (input.activeRun?.status !== "running") return NOT_WAITING;
  let hasWait = false;
  let wakeAt: DateTime.Utc | null = null;
  for (let i = input.turnItems.length - 1; i >= 0; i--) {
    const item = input.turnItems[i]!;
    if (
      item.runId !== input.activeRun.id ||
      !EXECUTION_TURN_ITEM_TYPES.has(item.type) ||
      (item.status !== "running" && item.status !== "waiting") ||
      // App-owned rows track the child, including the child a blocking delegate is waiting for.
      (item.type === "subagent" && item.origin === "app_owned")
    ) {
      continue;
    }
    if (item.type === "subagent") {
      hasWait = true;
      continue;
    }
    if (item.type !== "dynamic_tool") return NOT_WAITING;
    const wait = resolveWaitDynamicTool(item.toolName, item.input);
    if (wait === null) return NOT_WAITING;
    if (wait.kind === "timer") {
      const deadline = timerDeadline(wait.name, wait.args, item.startedAt);
      if (deadline !== null && (wakeAt === null || DateTime.isLessThan(deadline, wakeAt)))
        wakeAt = deadline;
    }
    hasWait = true;
  }
  return hasWait
    ? {
        blockedOnThreadWait: true,
        waitUntil: wakeAt === null ? null : DateTime.formatIso(wakeAt),
      }
    : NOT_WAITING;
}

/** A provider instance's background subagent outlives its run and still calls tools. */
export function hasPendingBackgroundSubagent(
  tasks: ReadonlyArray<PendingBackgroundWorkTask> | undefined,
  providerInstanceId: OrchestrationV2ProviderThread["providerInstanceId"] | undefined,
): boolean {
  return (
    tasks?.some(
      (task) => task.kind === "subagent" && task.providerInstanceId === providerInstanceId,
    ) ?? false
  );
}

export function backgroundWorkHoldsCompletion(
  tasks: ReadonlyArray<Pick<PendingBackgroundWorkTask, "kind" | "awaited">>,
): boolean {
  return tasks.some(taskHoldsCompletion);
}

export function taskHoldsCompletion(task: Pick<PendingBackgroundWorkTask, "kind" | "awaited">) {
  return task.awaited === true || backgroundWorkKindHoldsCompletion(task.kind);
}

/** A merge watch keeps reporting after CI settles. Only pending or unread checks delay user input. */
export function backgroundWorkHoldsQueue(
  tasks: ReadonlyArray<Pick<PendingBackgroundWorkTask, "taskId" | "kind" | "awaited">>,
  pullRequests: ReadonlyArray<PendingBackgroundWorkPullRequest> | undefined,
): boolean {
  return tasks.some((task) => {
    if (!taskHoldsCompletion(task)) return false;
    if (task.kind !== "monitor" || !isPullRequestWatchTask(task)) return true;
    const link = pullRequests?.find((pr) => pullRequestWatchTaskId(pr) === task.taskId);
    return link?.watch?.checksPending !== false;
  });
}

/** The agent waits on work only a person can finish, such as a sign-in link, so the thread asks for input. */
export function backgroundWorkNeedsUserAction(
  tasks: ReadonlyArray<Pick<PendingBackgroundWorkTask, "needsUserAction">>,
): boolean {
  return tasks.some((task) => task.needsUserAction === true);
}

// Commands and monitors are as often a dev server or its watchdog as a wait, so they hold
// only when the agent marks them awaited.
function backgroundWorkKindHoldsCompletion(kind: PendingBackgroundWorkTask["kind"]): boolean {
  switch (kind) {
    case "command":
    case "monitor":
      return false;
    case "subagent":
    case "background_task":
      return true;
  }
}

const PULL_REQUEST_WATCH_TASK_ID = "pull-request-watch:";

export const isPullRequestWatchTask = (task: Pick<PendingBackgroundWorkTask, "taskId">) =>
  task.taskId.startsWith(PULL_REQUEST_WATCH_TASK_ID);

/**
 * A monitor wakes the agent once per line, so a progress wake run's completion waits for the
 * monitor to end. A pull request watch wakes only on news and holds while its checks run.
 */
export function monitorHoldsWakeCompletion(
  thread: Pick<OrchestrationV2ThreadShell, "latestRunBackgroundWake" | "pendingBackgroundTasks">,
): boolean {
  return (
    thread.latestRunBackgroundWake === true &&
    (thread.pendingBackgroundTasks ?? []).some(
      (task) => task.kind === "monitor" && !isPullRequestWatchTask(task),
    )
  );
}

type PendingBackgroundWorkRun = Pick<OrchestrationV2Run, "id" | "ordinal" | "status">;

type PendingBackgroundWorkPullRequest = Pick<
  ThreadPullRequestLink,
  "host" | "repository" | "number" | "url" | "source" | "watch"
> & {
  readonly snapshot: Pick<NonNullable<ThreadPullRequestLink["snapshot"]>, "state"> | null;
};

type PendingBackgroundWorkProviderThread = Pick<
  OrchestrationV2ProviderThread,
  "id" | "pendingBackgroundTasks" | "rollbackKeptBackgroundWork"
> & { readonly providerInstanceId?: OrchestrationV2ProviderThread["providerInstanceId"] };

type PendingBackgroundWorkTurnItem = {
  readonly id: OrchestrationV2TurnItem["id"] | string;
  readonly type: OrchestrationV2TurnItem["type"];
  readonly status: OrchestrationV2TurnItem["status"];
  readonly title: string | null;
  /** Shell readers join the owner, even when its provider thread belongs to a child app thread. */
  readonly owningProviderInstanceId?: OrchestrationV2ProviderThread["providerInstanceId"];
  readonly runId?: OrchestrationV2Run["id"] | string | null;
  readonly nativeItemRef?: {
    readonly nativeId: string | null;
  } | null;
  readonly input?: unknown;
  readonly monitor?: boolean | undefined;
  readonly prompt?: string | undefined;
  readonly childThreadId?: ThreadId | null;
  readonly remoteChild?: { readonly environmentId: string; readonly threadId: string } | undefined;
  readonly origin?: string;
  readonly subagentId?: string;
};

/** Follow-ups sent to one child thread, here or on a linked environment, are one agent. */
function subagentChildKey(item: PendingBackgroundWorkTurnItem): string | null {
  if (item.childThreadId != null) return item.childThreadId;
  const remote = item.remoteChild;
  return remote === undefined ? null : `${remote.environmentId}:${remote.threadId}`;
}

function isPersistentDynamicToolInput(input: unknown): boolean {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return false;
  }
  return Reflect.get(input, "persistent") === true;
}

const GENERIC_BACKGROUND_COMMAND_LABELS = new Set([
  "ran command",
  "run command",
  "running command",
  "command",
]);

/** Provider placeholder titles that carry no command name (for example ACP's "Ran command"). */
export function isGenericBackgroundCommandLabel(value: string): boolean {
  return GENERIC_BACKGROUND_COMMAND_LABELS.has(
    value
      .trim()
      .replace(/[.!?]+$/u, "")
      .toLowerCase(),
  );
}

function descriptionFromTurnItem(item: PendingBackgroundWorkTurnItem): string | undefined {
  if (typeof item.title === "string") {
    const title = item.title.trim();
    if (
      title.length > 0 &&
      !(item.type === "command_execution" && isGenericBackgroundCommandLabel(title))
    ) {
      return title;
    }
  }
  if (item.type === "command_execution" && typeof item.input === "string") {
    const command = item.input.trim();
    return command.length > 0 && !isGenericBackgroundCommandLabel(command) ? command : undefined;
  }
  if (item.type === "dynamic_tool") {
    const toolName = Reflect.get(item, "toolName");
    if (typeof toolName === "string" && toolName.trim().length > 0) {
      return toolName.trim();
    }
  }
  if (item.type === "subagent" && typeof item.prompt === "string") {
    const prompt = item.prompt.trim();
    return prompt.length > 0 ? prompt : undefined;
  }
  return undefined;
}

function pendingTaskFromTurnItem(
  taskId: string,
  item: PendingBackgroundWorkTurnItem,
): PendingBackgroundWorkTask {
  const description = descriptionFromTurnItem(item);
  const named = {
    taskId,
    ...(item.runId == null ? {} : { runId: RunId.make(item.runId) }),
    ...(description === undefined ? {} : { description }),
    // Clients find the turn item by this key when the task id is not the item's.
    ...(taskId === (item.nativeItemRef?.nativeId || String(item.id))
      ? {}
      : { nativeItemId: String(item.id) }),
  };
  switch (item.type) {
    case "subagent":
      return {
        ...named,
        kind: "subagent",
        ...(item.owningProviderInstanceId === undefined
          ? {}
          : { providerInstanceId: item.owningProviderInstanceId }),
        ...(item.childThreadId == null ? {} : { childThreadId: item.childThreadId }),
      };
    case "command_execution":
      return { ...named, kind: item.monitor === true ? "monitor" : "command" };
    default:
      return { ...named, kind: "background_task" };
  }
}

function nativeTaskIdFromTurnItem(item: PendingBackgroundWorkTurnItem): string {
  // A delegated task is addressed by its task id, the one task_status and task_cancel take.
  if (item.type === "subagent" && item.origin === "app_owned" && item.subagentId) {
    return item.subagentId;
  }
  const nativeId = item.nativeItemRef?.nativeId;
  if (typeof nativeId === "string" && nativeId.length > 0) {
    return nativeId;
  }
  return String(item.id);
}

/** Items Stop ends, without the pending list's settled-run gate. */
export function pendingBackgroundTurnItems<Item extends PendingBackgroundWorkTurnItem>(input: {
  readonly turnItems: ReadonlyArray<Item>;
  readonly runs?: ReadonlyArray<PendingBackgroundWorkRun>;
}): ReadonlyArray<Item> {
  const rolledBackRunIds = new Set(
    (input.runs ?? []).filter((run) => run.status === "rolled_back").map((run) => String(run.id)),
  );
  return input.turnItems.filter(
    (item) =>
      BACKGROUND_TURN_ITEM_TYPES.has(item.type) &&
      isOrchestrationV2WorkActive(item.status) &&
      !(item.type === "dynamic_tool" && isPersistentDynamicToolInput(item.input)) &&
      (item.runId === undefined ||
        item.runId === null ||
        !rolledBackRunIds.has(String(item.runId))),
  );
}

/** Rosters are not run-tied, so after a rollback only the provider can say its work still runs. */
function rollbackEndedBackgroundWork(input: {
  readonly latestRun?: PendingBackgroundWorkRun | null | undefined;
  readonly providerThreads: ReadonlyArray<PendingBackgroundWorkProviderThread>;
  readonly activeProviderThreadId?: string | null;
}): boolean {
  return (
    input.latestRun?.status === "rolled_back" &&
    input.providerThreads.find((thread) => thread.id === input.activeProviderThreadId)
      ?.rollbackKeptBackgroundWork !== true
  );
}

export function derivePendingBackgroundWork(input: {
  readonly latestRun: PendingBackgroundWorkRun | null | undefined;
  readonly providerThreads: ReadonlyArray<PendingBackgroundWorkProviderThread>;
  readonly turnItems: ReadonlyArray<PendingBackgroundWorkTurnItem>;
  readonly activeProviderThreadId?: string | null;
  readonly hasActiveRun?: boolean;
  /** Excludes rolled-back runs; optional only when the caller already filtered them, as SQL shell reads do. */
  readonly runs?: ReadonlyArray<PendingBackgroundWorkRun>;
  readonly pullRequests?: ReadonlyArray<PendingBackgroundWorkPullRequest> | undefined;
}): ReadonlyArray<PendingBackgroundWorkTask> {
  const hasActiveRun =
    input.hasActiveRun ??
    input.runs?.some(
      (run) => run.status === "preparing" || run.status === "starting" || run.status === "running",
    ) ??
    false;
  if (hasActiveRun) {
    return [];
  }
  // A rewind leaves the thread's pull request watches in place.
  if (input.latestRun == null || rollbackEndedBackgroundWork(input)) {
    return pullRequestWatchTasks(input.pullRequests);
  }
  if (!SETTLED_FOR_BACKGROUND_WAIT_RUN_STATUSES.has(input.latestRun.status)) {
    return [];
  }

  const byTaskId = new Map<string, PendingBackgroundWorkTask>();

  const providerThreads =
    input.activeProviderThreadId === undefined || input.activeProviderThreadId === null
      ? input.providerThreads
      : input.providerThreads.filter((thread) => thread.id === input.activeProviderThreadId);

  for (const providerThread of providerThreads) {
    for (const task of providerThread.pendingBackgroundTasks ?? []) {
      if (task.taskId.length === 0) {
        continue;
      }
      const existing = byTaskId.get(task.taskId);
      if (existing !== undefined) {
        if (
          existing.kind === "subagent" &&
          task.kind === "subagent" &&
          existing.childThreadId === undefined &&
          task.childThreadId != null
        ) {
          byTaskId.set(task.taskId, { ...existing, childThreadId: task.childThreadId });
        }
        continue;
      }
      const { description: rawDescription, ...named } = task;
      const description = rawDescription?.trim();
      byTaskId.set(task.taskId, {
        ...named,
        ...(task.kind === "subagent"
          ? { providerInstanceId: providerThread.providerInstanceId }
          : {}),
        ...(description === undefined || description.length === 0 ? {} : { description }),
      });
    }
  }

  const remoteChildKeyByTaskId = new Map<string, string>();
  for (const item of pendingBackgroundTurnItems(input)) {
    const taskId = nativeTaskIdFromTurnItem(item);
    const existing = byTaskId.get(taskId);
    if (existing !== undefined) {
      if (
        existing.kind === "subagent" &&
        item.type === "subagent" &&
        existing.childThreadId === undefined &&
        !remoteChildKeyByTaskId.has(taskId)
      ) {
        if (item.childThreadId != null) {
          byTaskId.set(taskId, { ...existing, childThreadId: item.childThreadId });
        } else {
          const childKey = subagentChildKey(item);
          if (childKey !== null) {
            remoteChildKeyByTaskId.set(taskId, childKey);
          }
        }
      }
      continue;
    }

    byTaskId.set(taskId, pendingTaskFromTurnItem(taskId, item));
    const childKey = item.type === "subagent" ? subagentChildKey(item) : null;
    if (childKey !== null && item.childThreadId == null) {
      remoteChildKeyByTaskId.set(taskId, childKey);
    }
  }

  for (const task of pullRequestWatchTasks(input.pullRequests)) byTaskId.set(task.taskId, task);

  // Follow-up tasks can share a child thread; the pending list counts agents, not messages.
  const childKeys = new Set<string>();
  return Array.from(byTaskId.values()).filter((task) => {
    if (task.kind !== "subagent") return true;
    const childKey = task.childThreadId ?? remoteChildKeyByTaskId.get(task.taskId);
    if (childKey === undefined) return true;
    if (childKeys.has(childKey)) return false;
    childKeys.add(childKey);
    return true;
  });
}

/** Active subagents currently running on a thread, whether or not the parent run is still active. */
export function deriveRunningSubagentCount(input: {
  readonly latestRun?: PendingBackgroundWorkRun | null | undefined;
  readonly providerThreads: ReadonlyArray<PendingBackgroundWorkProviderThread>;
  readonly turnItems: ReadonlyArray<PendingBackgroundWorkTurnItem>;
  readonly activeProviderThreadId?: string | null;
  /** Excludes rolled-back runs; optional only when the caller already filtered them, as SQL shell reads do. */
  readonly runs?: ReadonlyArray<PendingBackgroundWorkRun>;
}): number {
  if (rollbackEndedBackgroundWork(input)) {
    return 0;
  }

  const byTaskId = new Map<string, string | null>();
  const providerThreads =
    input.activeProviderThreadId === undefined || input.activeProviderThreadId === null
      ? input.providerThreads
      : input.providerThreads.filter((thread) => thread.id === input.activeProviderThreadId);

  for (const providerThread of providerThreads) {
    for (const task of providerThread.pendingBackgroundTasks ?? []) {
      if (task.kind !== "subagent" || task.taskId.length === 0) {
        continue;
      }
      const existing = byTaskId.get(task.taskId);
      if (existing === undefined) {
        byTaskId.set(task.taskId, task.childThreadId ?? null);
      } else if (existing === null && task.childThreadId != null) {
        byTaskId.set(task.taskId, task.childThreadId);
      }
    }
  }

  for (const item of pendingBackgroundTurnItems(input)) {
    if (item.type !== "subagent") {
      continue;
    }
    const taskId = nativeTaskIdFromTurnItem(item);
    const existing = byTaskId.get(taskId);
    const childKey = subagentChildKey(item);
    if (existing === undefined || (existing === null && childKey !== null)) {
      byTaskId.set(taskId, childKey);
    }
  }

  const childKeys = new Set<string>();
  let count = 0;
  for (const childKey of byTaskId.values()) {
    if (childKey !== null) {
      if (childKeys.has(childKey)) continue;
      childKeys.add(childKey);
    }
    count += 1;
  }
  return count;
}

export function pullRequestWatchTaskId(
  link: Pick<ThreadPullRequestLink, "host" | "repository" | "number">,
) {
  return `${PULL_REQUEST_WATCH_TASK_ID}${link.host.toLowerCase()}/${link.repository.toLowerCase()}#${link.number}`;
}

function pullRequestWatchTasks(
  pullRequests: ReadonlyArray<PendingBackgroundWorkPullRequest> | undefined,
): Array<PendingBackgroundWorkTask> {
  return (pullRequests ?? []).flatMap((link) =>
    link.watch === undefined || link.source === "stack-dismissed"
      ? []
      : [
          {
            // Links store their normalized identity, and this id only has to be unique within the
            // thread, so it reads those fields instead of parsing the URL.
            taskId: pullRequestWatchTaskId(link),
            description: `Watching pull request #${link.number}`,
            kind: "monitor" as const,
            // Once every check finished, a person moves the PR next: the watch stays on but holds
            // nothing, unless the agent said it acts on the PR itself. A merged PR's watch holds
            // until its read wakes the agent, so settling on merge waits.
            ...(link.watch.checksPending === false &&
            link.watch.until !== "merged" &&
            link.snapshot?.state !== "merged"
              ? {}
              : { awaited: true as const }),
          },
        ],
  );
}
