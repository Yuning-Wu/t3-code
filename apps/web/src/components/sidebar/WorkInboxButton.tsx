import { useAtomValue } from "@effect/atom-react";
import { swarmCopy, swarmLinks } from "@t3tools/client-runtime/swarm-desk";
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
  NotebookTextIcon,
  RefreshCwIcon,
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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function SwarmLinks({ menu = false }: { readonly menu?: boolean }) {
  const m = useMessages();
  const [address] = useSwarmDesk();
  const links = swarmLinks(address);
  if (!links.length) return null;
  if (menu) {
    const label = m(swarmCopy.web);
    return (
      <Menu>
        <SharedTooltipTrigger
          label={label}
          render={
            <MenuTrigger
              render={<Button variant="ghost-muted" size="icon-sm" aria-label={label} />}
            />
          }
        >
          <ArrowUpRightIcon aria-hidden />
        </SharedTooltipTrigger>
        <MenuPopup align="end">
          {links.map((link) => (
            <MenuItem
              key={link.href}
              render={<a href={link.href} target="_blank" rel="noreferrer" />}
            >
              {m(link.label)}
              <ArrowUpRightIcon aria-hidden className="ms-auto" />
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-1 px-2">
      {links.map(({ href, label, shortLabel }) => (
        <Button
          key={href}
          variant="ghost"
          size="sm-touch"
          className="min-w-0 flex-1"
          aria-label={m(label)}
          render={<a href={href} target="_blank" rel="noreferrer" />}
        >
          <span className="truncate">{m(shortLabel)}</span>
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
  if (!inbox) return <SwarmLinks />;
  const { assistant } = inbox;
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
    <>
      {!assistant && <SwarmLinks />}
      <div className="mt-1 flex items-center gap-1 px-2">
        <InboxDialog inbox={inbox} onOpenThread={props.onOpenThread} />
        {assistant && (
          <>
            <Button
              variant={current ? "secondary" : "ghost-muted"}
              aria-current={current ? "page" : undefined}
              size="sm-touch"
              className="min-w-0 flex-1"
              disabled={opening}
              onClick={() => void openAssistant()}
            >
              <MessageCircleIcon aria-hidden />
              <span className="truncate">{m(swarmCopy.assistantShort)}</span>
            </Button>
            <SwarmLinks menu />
          </>
        )}
      </div>
      {assistant && failed && (
        <p role="alert" className="px-4 py-1 text-xs text-destructive">
          {inbox.failed}
        </p>
      )}
    </>
  );
}

interface InboxProps {
  readonly inbox: WorkInbox;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}

function InboxDialog({ inbox, onOpenThread }: InboxProps) {
  const m = useMessages();
  const { title, items, warning, assistant, syncing } = inbox;
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="ghost" size="sm-touch" className="min-w-0 flex-1" />}>
        {warning ? (
          <TriangleAlertIcon aria-label={warning} className="text-warning-foreground" />
        ) : syncing ? (
          <RefreshCwIcon aria-label={m(swarmCopy.syncing)} className="text-muted-foreground" />
        ) : (
          <InboxIcon aria-hidden className="text-primary" />
        )}
        <span className={assistant ? "truncate" : "flex-1 truncate text-start"}>
          {assistant ? m(swarmCopy.tasksShort) : title}
        </span>
        {items.length > 0 && <Badge variant="warning">{items.length}</Badge>}
        {!assistant && <ChevronRightIcon aria-hidden className="text-muted-foreground" />}
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {title}
            {syncing && (
              <span role="status" className="ms-2 text-xs font-normal text-muted-foreground">
                {m(swarmCopy.syncing)}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {warning && (
            <p role="status" className="pb-2 text-sm text-warning-foreground">
              {warning}
            </p>
          )}
          {!warning && !syncing && !inbox.groups.length && (
            <p role="status" className="text-sm text-muted-foreground">
              {inbox.empty}
            </p>
          )}
          <div className="divide-y divide-border/60">
            {inbox.groups.map((group) => {
              const list = (
                <InboxRows
                  key={group.key}
                  inbox={inbox}
                  group={group}
                  onOpenThread={onOpenThread}
                />
              );
              if (!assistant) return list;
              const attention = group.key === "attention";
              return (
                <Collapsible key={group.key} defaultOpen={group.key === inbox.initialGroup}>
                  <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 text-sm font-medium hover:text-primary data-panel-open:[&_svg]:rotate-90 sm:min-h-9">
                    <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
                    <span className={attention ? "text-warning-foreground" : undefined}>
                      {group.label}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {group.rows.length}
                    </span>
                    {group.environment && (
                      <bdi className="ms-auto max-w-1/3 truncate text-xs font-normal text-muted-foreground">
                        {group.environment}
                      </bdi>
                    )}
                  </CollapsibleTrigger>
                  <CollapsiblePanel animate={false}>{list}</CollapsiblePanel>
                </Collapsible>
              );
            })}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function InboxRows({
  inbox,
  group,
  onOpenThread,
}: InboxProps & { readonly group: WorkInbox["groups"][number] }) {
  return (
    <ul className="divide-y divide-border/50 pb-2">
      {group.rows.map(
        ({ key, title, workId, thread, environment, reason, progress, notionUrl, previousUrl }) => (
          <li key={key} className="flex items-start gap-2 py-2.5 first:pt-1 last:pb-0">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 dir={textDirection(title)} className="wrap-anywhere text-sm font-medium">
                {workId !== null && (
                  <span className="text-xs text-muted-foreground tabular-nums">{`#${workId} `}</span>
                )}
                {title}
              </h3>
              {environment && !(inbox.assistant && group.environment) && (
                <bdi className="block truncate text-xs text-muted-foreground">{environment}</bdi>
              )}
              {reason && (
                <p
                  dir={textDirection(reason)}
                  className="wrap-anywhere whitespace-pre-wrap text-sm"
                >
                  {reason}
                </p>
              )}
              {progress && (
                <p
                  dir={textDirection(progress)}
                  className="wrap-anywhere whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground"
                >
                  {progress}
                </p>
              )}
            </div>
            {(thread || previousUrl || notionUrl) && (
              <div className="flex shrink-0 gap-1">
                {thread && (
                  <SharedTooltipTrigger
                    label={inbox.openLabel}
                    render={
                      <DialogClose
                        render={<Button variant="ghost-muted" size="icon-sm" />}
                        aria-label={`${inbox.openLabel} · ${title}`}
                        onClick={() =>
                          onOpenThread(scopeThreadRef(thread.environmentId, thread.id))
                        }
                      />
                    }
                  >
                    <MessageCircleIcon aria-hidden />
                  </SharedTooltipTrigger>
                )}
                {previousUrl && (
                  <InboxLink href={previousUrl} label={inbox.openLabel} title={title} />
                )}
                {notionUrl && (
                  <InboxLink href={notionUrl} label={inbox.taskLabel} title={title} notion />
                )}
              </div>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

function InboxLink(props: { href: string; label: string; title: string; notion?: boolean }) {
  return (
    <SharedTooltipTrigger
      label={props.label}
      render={
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={`${props.label} · ${props.title}`}
          render={<a href={props.href} target="_blank" rel="noreferrer" />}
        />
      }
    >
      {props.notion ? <NotebookTextIcon aria-hidden /> : <ArrowUpRightIcon aria-hidden />}
    </SharedTooltipTrigger>
  );
}
