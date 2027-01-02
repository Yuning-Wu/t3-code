import { useAtom, useAtomValue } from "@effect/atom-react";
import { Link, useRouter } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  assistantEnvironmentKey,
  assistantSelectionAtom,
  buildAssistantBoard,
  toggleAssistantTask,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  ListChecksIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function WorkAssistantBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly welcome: boolean;
  readonly locked: boolean;
}) {
  const m = useMessages();
  const threads = useQuietThreadShells();
  const sources = useAtomValue(
    serverEnvironment.assistantBoardSources(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useAtom(assistantSelectionAtom(props.threadKey));
  const board = buildAssistantBoard(sources, threads, m);
  if (!board) return null;
  const { groups, warning, hint } = board;
  const hasTasks = groups.length > 0;
  if (!props.welcome && !hasTasks && !warning) return null;
  return (
    <section
      aria-label={board.overview}
      className={cn(
        "w-full scrollbar-gutter-both px-3 sm:px-6",
        props.welcome ? "max-h-full overflow-y-auto py-6" : "shrink-0 border-b border-border",
      )}
    >
      <div className="mx-auto max-w-3xl">
        {props.welcome ? (
          <div className="mb-4">
            <LayoutGridIcon className="mb-3 size-6 text-primary" aria-hidden />
            <h2 className="text-xl font-semibold tracking-tight">
              {hasTasks ? board.overview : board.title}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground" role="status">
              {hasTasks ? hint : board.empty}
            </p>
          </div>
        ) : hasTasks ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="group flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ListChecksIcon aria-hidden className="size-4 shrink-0" />
            <span className="shrink-0 font-semibold">{board.overview}</span>
            <span className="ms-auto flex min-w-0 flex-wrap justify-end gap-x-3 gap-y-0.5 py-1 text-end font-medium tabular-nums">
              {board.summary.map(({ key, text }) => (
                <span
                  key={key}
                  className={cn({
                    "text-warning-foreground": key === "attention",
                    "text-primary": key === "today",
                    "text-muted-foreground": key !== "attention" && key !== "today",
                  })}
                >
                  {text}
                </span>
              ))}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted-foreground group-hover:text-foreground motion-safe:transition-transform",
                expanded && "rotate-180",
              )}
            />
          </button>
        ) : null}
        {!props.welcome &&
          !expanded &&
          board.shortcuts.map(({ thread, label }) => (
            <Link
              key={JSON.stringify([thread.environmentId, thread.id])}
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
              className="flex min-h-10 items-center gap-2 rounded-md px-1 text-sm text-primary hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="truncate" dir="auto">
                {label}
              </span>
              <ArrowUpRightIcon aria-hidden className="size-4 shrink-0" />
            </Link>
          ))}
        {warning && (hasTasks || !props.welcome) && (
          <p role="status" className="py-2 text-sm text-warning-foreground">
            {warning}
          </p>
        )}
        {hasTasks && (props.welcome || expanded) && (
          <div
            className={cn(
              "space-y-2 pb-3",
              !props.welcome && "max-h-[min(45dvh,28rem)] overflow-y-auto overscroll-contain",
            )}
          >
            {!props.welcome && hint && (
              <p className="px-1 pb-1 text-sm text-muted-foreground">{hint}</p>
            )}
            {groups.map((group) => (
              <div key={group.key}>
                <h3 className="sticky top-0 z-10 flex items-center gap-2 bg-background px-2 py-2 text-sm font-semibold">
                  <span
                    aria-hidden
                    className={cn("size-2 rounded-full", {
                      "bg-warning-foreground": group.key === "attention",
                      "bg-primary": group.key === "running" || group.key === "today",
                      "bg-muted-foreground/70": group.key === "waiting" || group.key === "queued",
                      "border border-muted-foreground": group.key === "idle",
                      "bg-success-foreground": group.key === "done",
                    })}
                  />
                  {group.label}
                  <span className="rounded-md bg-muted px-1.5 text-xs font-medium leading-5 tabular-nums">
                    {group.rows.length}
                  </span>
                </h3>
                <ul className="divide-y divide-border/60">
                  {group.rows.map((row) => (
                    <TaskRow
                      key={row.key}
                      row={row}
                      openLabel={row.thread || row.previousUrl ? board.openLabel : board.taskLabel}
                      selected={selected.some((task) => task.workId === row.workId)}
                      locked={props.locked}
                      toggle={() => setSelected((current) => toggleAssistantTask(current, row))}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function WorkAssistantSelection({ threadKey }: { readonly threadKey: string }) {
  const m = useMessages();
  const [tasks, setTasks] = useAtom(assistantSelectionAtom(threadKey));
  if (!tasks.length) return null;
  return (
    <div
      className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto px-1 pb-2"
      aria-live="polite"
    >
      {tasks.map((task) => (
        <Button
          key={task.workId}
          size="sm-pill"
          variant="outline"
          aria-label={`${m(msg("Remove"))} #${task.workId} ${task.title}`}
          onClick={() => setTasks((current) => toggleAssistantTask(current, task))}
        >
          <span className="text-muted-foreground tabular-nums">{`#${task.workId}`}</span>
          <span className="max-w-[min(50vw,15rem)] truncate" dir={textDirection(task.title)}>
            {task.title}
          </span>
          <XIcon aria-hidden />
        </Button>
      ))}
    </div>
  );
}

type Board = NonNullable<ReturnType<typeof buildAssistantBoard>>;

function TaskRow({
  row,
  openLabel,
  selected,
  locked,
  toggle,
}: {
  readonly row: Board["groups"][number]["rows"][number];
  readonly openLabel: string;
  readonly selected: boolean;
  readonly locked: boolean;
  readonly toggle: () => void;
}) {
  const router = useRouter();
  const { thread, previousUrl, notionUrl, openOnly, workId, title, detail } = row;
  const openThread = thread
    ? () =>
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
        })
    : undefined;
  const href = previousUrl ?? notionUrl;
  const external = !thread && href ? { href, target: "_blank", rel: "noreferrer" } : null;
  const rowClass = cn(
    "flex min-h-12 min-w-0 flex-1 scroll-mt-10 items-start gap-2.5 rounded-lg px-2 py-2.5 text-start focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    selected ? "bg-primary/10" : "hover:bg-accent/60",
  );
  const content = (
    <>
      {!openOnly && (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-md border",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-muted-foreground/60",
          )}
        >
          {selected && <CheckIcon className="size-3.5" strokeWidth={3} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span
            dir={textDirection(title)}
            className="min-w-0 text-base font-medium leading-snug wrap-anywhere"
          >
            {title}
          </span>
          {workId !== null && (
            <span className="shrink-0 pt-0.5 text-xs leading-5 text-muted-foreground tabular-nums">{`#${workId}`}</span>
          )}
        </span>
        {detail && (
          <span
            dir="auto"
            className={cn(
              "mt-1 block text-sm leading-relaxed wrap-anywhere text-foreground/80",
              !selected && "line-clamp-2",
            )}
          >
            {detail}
          </span>
        )}
      </span>
      {openOnly && (thread || href) && (
        <ArrowUpRightIcon aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
      )}
    </>
  );
  return (
    <li className="flex items-center gap-1 py-0.5">
      {openOnly && external ? (
        <a {...external} className={rowClass}>
          {content}
        </a>
      ) : (
        <button
          type="button"
          className={rowClass}
          aria-pressed={openOnly ? undefined : selected}
          disabled={openOnly ? !thread : locked}
          onClick={openOnly ? openThread : toggle}
        >
          {content}
        </button>
      )}
      {!openOnly && (thread || external) && (
        <SharedTooltipTrigger
          label={openLabel}
          render={
            <Button
              variant="ghost"
              size="icon-xl"
              aria-label={`${openLabel} · ${title}`}
              {...(external ? { render: <a {...external} /> } : { onClick: openThread })}
            />
          }
        >
          <ArrowUpRightIcon aria-hidden />
        </SharedTooltipTrigger>
      )}
    </li>
  );
}
