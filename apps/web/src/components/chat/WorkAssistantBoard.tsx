import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  assistantDraft,
  assistantEnvironmentKey,
  buildAssistantBoard,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, LayoutGridIcon, ListChecksIcon } from "lucide-react";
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
  readonly welcome: boolean;
  readonly onDiscuss: (text: string) => boolean;
}) {
  const m = useMessages();
  const threads = useQuietThreadShells();
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [expanded, setExpanded] = useState(false);
  const board = buildAssistantBoard(sources, threads, m);
  if (!board) return null;
  const { groups, warning, hint } = board;
  const hasTasks = groups.length > 0;
  if (!props.welcome && !hasTasks && !warning) return null;
  return (
    <section
      aria-label={board.overview}
      className={cn(
        "w-full scrollbar-gutter-both px-4 sm:px-6",
        props.welcome ? "max-h-full overflow-y-auto py-6" : "shrink-0 border-b border-border/60",
      )}
    >
      <div className={cn("mx-auto", props.welcome ? "max-w-xl" : "max-w-3xl")}>
        {props.welcome ? (
          <div className="mb-5">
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
            className="group flex min-h-11 w-full items-center gap-2 rounded-md text-start text-sm focus-visible:outline-2 focus-visible:outline-ring sm:min-h-10"
          >
            <ListChecksIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate font-medium">{board.overview}</span>
            <span
              className={cn(
                "ms-auto truncate text-xs tabular-nums",
                board.needsInput ? "text-warning-foreground" : "text-muted-foreground",
              )}
            >
              {expanded ? null : board.summary}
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
        {warning && (hasTasks || !props.welcome) && (
          <p role="status" className="py-2 text-xs text-warning-foreground">
            {warning}
          </p>
        )}
        {hasTasks && (props.welcome || expanded) && (
          <div
            className={cn(
              "space-y-3 pb-3",
              !props.welcome && "max-h-[min(50dvh,26rem)] overflow-y-auto overscroll-contain",
            )}
          >
            {!props.welcome && hint && <p className="text-xs text-muted-foreground">{hint}</p>}
            {groups.map((group) => (
              <div key={group.key}>
                <h3
                  className={cn(
                    "flex items-center gap-2 py-1 text-xs font-medium",
                    group.key === "attention" ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 rounded-full", {
                      "bg-warning-foreground": group.key === "attention",
                      "bg-primary": group.key === "running",
                      "bg-muted-foreground/60": group.key === "waiting",
                      "border border-muted-foreground/70": group.key === "idle",
                      "bg-success-foreground": group.key === "done",
                    })}
                  />
                  {group.label}
                  <span className="tabular-nums opacity-75">{group.rows.length}</span>
                </h3>
                <ul className="divide-y divide-border/50">
                  {group.rows.map((row) => (
                    <TaskRow
                      key={row.key}
                      row={row}
                      openLabel={row.thread ? board.openLabel : board.taskLabel}
                      discuss={() => {
                        if (props.onDiscuss(assistantDraft(row.title))) setExpanded(false);
                      }}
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

type Board = NonNullable<ReturnType<typeof buildAssistantBoard>>;

function TaskRow({
  row,
  openLabel,
  discuss,
}: {
  readonly row: Board["groups"][number]["rows"][number];
  readonly openLabel: string;
  readonly discuss: () => void;
}) {
  const router = useRouter();
  const { thread, notionUrl, openOnly, title, detail } = row;
  const openThread = thread
    ? () =>
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
        })
    : undefined;
  const rowClass =
    "flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md py-2 pe-2 text-start hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span dir={textDirection(title)} className="block truncate text-sm font-medium">
          {title}
        </span>
        {detail && (
          <span
            dir="auto"
            className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground"
          >
            {detail}
          </span>
        )}
      </span>
      {openOnly && (thread || notionUrl) && (
        <ArrowUpRightIcon aria-hidden className="size-4 text-muted-foreground" />
      )}
    </>
  );
  const external =
    !thread && notionUrl ? { href: notionUrl, target: "_blank", rel: "noreferrer" } : null;
  return (
    <li className="flex items-center gap-2">
      <SharedTooltipTrigger
        label={openOnly && (thread || external) ? openLabel : title}
        render={
          openOnly && external ? (
            <a {...external} className={rowClass} />
          ) : (
            <button
              type="button"
              className={rowClass}
              disabled={openOnly && !thread}
              onClick={openOnly ? openThread : discuss}
            />
          )
        }
      >
        {content}
      </SharedTooltipTrigger>
      {!openOnly && (thread || external) && (
        <SharedTooltipTrigger
          label={openLabel}
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={openLabel}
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
