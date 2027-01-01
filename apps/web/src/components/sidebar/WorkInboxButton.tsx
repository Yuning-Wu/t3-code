import { useAtomValue } from "@effect/atom-react";
import { swarmLinks } from "@t3tools/client-runtime/swarm-desk";
import { useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { buildWorkInbox, type WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  InboxIcon,
  MessageCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { useSwarmDesk } from "~/hooks/useSwarmDesk";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogClose,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";

export function SwarmLinks() {
  const m = useMessages();
  const [address] = useSwarmDesk();
  const links = swarmLinks(address);
  if (!links.length) return null;
  return (
    <div className="mt-1 flex items-center justify-between px-2">
      {links.map(({ href, label }) => (
        <Button
          key={href}
          variant="ghost"
          size="sm-touch"
          className="min-w-0"
          render={<a href={href} target="_blank" rel="noreferrer" />}
        >
          <span className="truncate">{m(label)}</span>
          <ArrowUpRightIcon aria-hidden className="text-muted-foreground" />
        </Button>
      ))}
    </div>
  );
}

export function WorkInboxButton(props: {
  readonly activeThread: ScopedThreadRef | null;
  readonly environmentIds: readonly EnvironmentId[];
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projectFiltered: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const m = useMessages();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = useAtomCommand(serverEnvironment.openWorkAssistant, { reportFailure: false });
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(JSON.stringify(props.environmentIds)),
  );
  const inbox = buildWorkInbox(
    {
      sources,
      threads: props.threads,
      labels: props.labels,
      projectFiltered: props.projectFiltered,
    },
    m,
  );
  if (!inbox) return null;
  const { title, items, warning, assistant } = inbox;
  const current =
    assistant &&
    props.activeThread?.environmentId === assistant.environmentId &&
    props.activeThread.threadId === assistant.threadId;
  const openAssistant = async () => {
    if (!assistant || opening) return;
    setOpening(true);
    setFailed(false);
    const result = await open({
      environmentId: assistant.environmentId,
      input: { threadId: assistant.threadId, title: assistant.title, source: "web" },
    });
    setOpening(false);
    if (result._tag === "Success")
      props.onOpenThread(scopeThreadRef(result.value.environmentId, result.value.threadId));
    else setFailed(true);
  };
  return (
    <div className="mt-1 px-2">
      <Dialog>
        <DialogTrigger render={<Button variant="ghost" size="sm-touch" className="w-full" />}>
          <InboxIcon aria-hidden className="text-primary" />
          <span className="flex-1 truncate text-start">{title}</span>
          {warning && (
            <TriangleAlertIcon aria-label={warning} className="text-warning-foreground" />
          )}
          {items.length > 0 && <Badge variant="warning">{items.length}</Badge>}
          <ChevronRightIcon aria-hidden className="text-muted-foreground" />
        </DialogTrigger>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {warning && (
              <p role="status" className="pb-2 text-sm text-warning-foreground">
                {warning}
              </p>
            )}
            {!warning && !inbox.groups.length && (
              <p role="status" className="text-sm text-muted-foreground">
                {inbox.empty}
              </p>
            )}
            <div className="divide-y divide-border">
              {inbox.groups.map((group) => {
                const list = (
                  <InboxRows
                    key={group.key}
                    inbox={inbox}
                    rows={group.rows}
                    onOpenThread={props.onOpenThread}
                  />
                );
                if (!assistant) return list;
                const attention = group.key === "attention";
                return (
                  <Collapsible key={group.key} defaultOpen={group.key === inbox.initialGroup}>
                    <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 text-sm font-medium hover:text-primary data-panel-open:[&_svg]:rotate-90">
                      <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
                      <span className={attention ? "text-warning-foreground" : undefined}>
                        {group.label}
                      </span>
                      <span className="ms-auto text-xs text-muted-foreground tabular-nums">
                        {group.rows.length}
                      </span>
                    </CollapsibleTrigger>
                    <CollapsiblePanel animate={false}>{list}</CollapsiblePanel>
                  </Collapsible>
                );
              })}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
      {assistant && (
        <Button
          variant={current ? "secondary" : "ghost-muted"}
          aria-current={current ? "page" : undefined}
          size="sm-touch"
          className="w-full"
          disabled={opening}
          onClick={() => void openAssistant()}
        >
          <MessageCircleIcon aria-hidden />
          <span className="flex-1 truncate text-start">{assistant.title}</span>
          <ChevronRightIcon aria-hidden />
        </Button>
      )}
      {assistant && failed && (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {inbox.failed}
        </p>
      )}
    </div>
  );
}

function InboxRows({
  inbox,
  rows,
  onOpenThread,
}: {
  readonly inbox: WorkInbox;
  readonly rows: WorkInbox["items"];
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  return (
    <ul className="divide-y divide-border pb-3">
      {rows.map(
        ({ key, title, workId, thread, environment, reason, progress, notionUrl, previousUrl }) => (
          <li key={key} className="flex flex-col gap-2 py-4 first:pt-1 last:pb-0">
            <div className="flex items-baseline justify-between gap-3">
              <h3 dir={textDirection(title)} className="wrap-anywhere text-sm font-medium">
                {workId !== null && (
                  <span className="text-xs text-muted-foreground tabular-nums">{`#${workId} `}</span>
                )}
                {title}
              </h3>
              {environment && (
                <bdi className="max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">
                  {environment}
                </bdi>
              )}
            </div>
            {reason && (
              <p dir={textDirection(reason)} className="wrap-anywhere whitespace-pre-wrap text-sm">
                {reason}
              </p>
            )}
            {progress && (
              <p
                dir={textDirection(progress)}
                className="wrap-anywhere whitespace-pre-wrap text-sm text-muted-foreground"
              >
                {progress}
              </p>
            )}
            {(thread || previousUrl || notionUrl) && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {thread && (
                  <DialogClose
                    render={<Button variant="outline" size="sm-touch" />}
                    onClick={() => onOpenThread(scopeThreadRef(thread.environmentId, thread.id))}
                  >
                    {inbox.openLabel}
                    <ChevronRightIcon aria-hidden />
                  </DialogClose>
                )}
                {previousUrl && (
                  <Button
                    variant="outline"
                    size="sm-touch"
                    render={<a href={previousUrl} target="_blank" rel="noreferrer" />}
                  >
                    {inbox.openLabel}
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                )}
                {notionUrl && (
                  <Button
                    variant="ghost"
                    size="sm-touch"
                    render={<a href={notionUrl} target="_blank" rel="noreferrer" />}
                  >
                    {inbox.taskLabel}
                    <ArrowUpRightIcon aria-hidden />
                  </Button>
                )}
              </div>
            )}
          </li>
        ),
      )}
    </ul>
  );
}
