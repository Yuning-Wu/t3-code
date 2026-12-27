import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  assistantDraft,
  assistantEnvironmentKey,
  buildAssistantBoard,
  type AssistantTab,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { useQuietThreadShells } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";

export function WorkAssistantBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly onDiscuss: (text: string) => boolean;
}) {
  const m = useMessages();
  const router = useRouter();
  const threads = useQuietThreadShells();
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [tab, select] = useState<AssistantTab>("auto");
  const board = buildAssistantBoard(sources, threads, m, tab);
  if (!board) return null;
  const { selected } = board;
  const openThread = (thread: (typeof threads)[number]) =>
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  return (
    <section
      aria-label={board.title}
      className="shrink-0 border-b border-border/70 px-4 pb-2 sm:px-6"
    >
      <div className="mx-auto max-w-3xl">
        <div className="-mx-2 flex min-h-11 items-center overflow-x-auto py-1 sm:mx-0 sm:min-h-9 sm:gap-1">
          {board.groups.map((group) => (
            <Button
              key={group.key}
              variant={group === selected ? "secondary" : "ghost"}
              size="xs"
              aria-expanded={group === selected}
              onClick={() => select(group === selected ? null : group.key)}
            >
              {group.label}
              <span
                className={cn(
                  "text-xs tabular-nums text-muted-foreground",
                  group.key === "attention" && "text-warning-foreground",
                )}
              >
                {group.rows.length}
              </span>
              {selected === group && (
                <ChevronDownIcon aria-hidden className="hidden size-3 sm:block" />
              )}
            </Button>
          ))}
        </div>
        {board.warning && (
          <p role="status" className="pb-1 text-xs text-warning-foreground">
            {board.warning}
          </p>
        )}
        {selected && (
          <ul
            key={selected.key}
            className="max-h-[min(24dvh,13.5rem)] divide-y divide-border/60 overflow-y-auto overscroll-contain"
          >
            {selected.rows.map(({ key, openOnly, title, thread, notionUrl, reason, progress }) => (
              <li key={key} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={openOnly && !thread}
                  className="min-w-0 flex-1 rounded-md px-2 py-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => {
                    if (openOnly && thread) openThread(thread);
                    else if (!openOnly && props.onDiscuss(assistantDraft(title))) select(null);
                  }}
                >
                  <span dir="auto" className="block truncate text-sm font-medium">
                    {title}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground" dir="auto">
                    {[reason, progress].filter(Boolean).join(" · ")}
                  </span>
                </button>
                {thread ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={board.openLabel}
                    title={board.openLabel}
                    onClick={() => openThread(thread)}
                  >
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                ) : notionUrl ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    render={<a href={notionUrl} target="_blank" rel="noreferrer" />}
                    aria-label={board.taskLabel}
                    title={board.taskLabel}
                  >
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {(selected || !board.groups.length) && (
          <p className="px-2 pt-1 text-xs text-muted-foreground">{board.hint}</p>
        )}
      </div>
    </section>
  );
}
