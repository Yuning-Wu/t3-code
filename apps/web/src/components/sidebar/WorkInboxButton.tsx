import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { buildWorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon, InboxIcon, TriangleAlertIcon } from "lucide-react";

import { serverEnvironment } from "~/state/server";
import { textDirection } from "~/textDirection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";

export function WorkInboxButton(props: {
  readonly environmentIds: readonly EnvironmentId[];
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projectFiltered: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
}) {
  const m = useMessages();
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
  const { title, items, warning } = inbox;
  return (
    <Dialog>
      <div className="mt-1 px-2">
        <DialogTrigger render={<Button variant="ghost" size="sm-touch" className="w-full" />}>
          <InboxIcon aria-hidden />
          <span className="flex-1 truncate text-start">{title}</span>
          {warning && (
            <TriangleAlertIcon aria-label={warning} className="text-warning-foreground" />
          )}
          {items.length > 0 && <Badge variant="warning">{items.length}</Badge>}
          <ChevronRightIcon aria-hidden className="text-muted-foreground" />
        </DialogTrigger>
      </div>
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
          <ul className="divide-y divide-border">
            {items.map(({ key, title, thread, environment, reason, progress, notionUrl }) => (
              <li key={key} className="flex flex-col gap-2 py-4 first:pt-1 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 dir={textDirection(title)} className="wrap-anywhere text-sm font-medium">
                    {title}
                  </h3>
                  {environment && (
                    <bdi className="max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">
                      {environment}
                    </bdi>
                  )}
                </div>
                <p
                  dir={textDirection(reason)}
                  className="wrap-anywhere whitespace-pre-wrap text-sm"
                >
                  {reason}
                </p>
                {progress && (
                  <p
                    dir={textDirection(progress)}
                    className="wrap-anywhere whitespace-pre-wrap text-sm text-muted-foreground"
                  >
                    {progress}
                  </p>
                )}
                {(thread || notionUrl) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {thread && (
                      <DialogClose
                        render={<Button variant="outline" size="sm-touch" />}
                        onClick={() =>
                          props.onOpenThread(scopeThreadRef(thread.environmentId, thread.id))
                        }
                      >
                        {inbox.openLabel}
                        <ChevronRightIcon aria-hidden />
                      </DialogClose>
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
            ))}
          </ul>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
