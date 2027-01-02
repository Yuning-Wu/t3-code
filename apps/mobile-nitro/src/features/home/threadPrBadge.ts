import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  deliverySymbol,
  deliveryText,
  resolveThreadDelivery,
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestBadge,
} from "@t3tools/client-runtime/thread-pull-requests";

import { reconciledThreadPullRequests } from "../../state/pullRequestObservations.ts";
import { pullRequestStatus } from "../pull-requests/pullRequestPresentation.ts";

type BadgeThread = Pick<EnvironmentThreadShell, "environmentId" | "pullRequests">;

/**
 * A thread row's pull request badge from its linked pull requests, as apps/mobile's
 * presentThreadLinkedPullRequests labels it: the number, a stack's layer count, or `+N` linked.
 * Branch pull requests the server has not linked are not looked up.
 */
function presentThreadPrBadge(pullRequests: BadgeThread["pullRequests"]) {
  const delivery = resolveThreadDelivery(pullRequests ?? []);
  if (delivery === null) return null;
  const link = delivery?.link ?? resolveThreadCurrentPullRequestLink(pullRequests);
  const badge = resolveThreadPullRequestBadge(pullRequests);
  if (link === null || badge === null) return null;
  const linkedCount = badge.kind === "pull-request" && badge.others > 0 ? badge.others + 1 : null;
  const multiple = badge.kind === "stack" || linkedCount !== null;
  const state = multiple
    ? badge.state === "draft"
      ? "open"
      : badge.state
    : (link.snapshot?.state ?? null);
  const isDraft = multiple
    ? badge.state === "draft"
    : link.snapshot?.isDraft === true && state === "open";
  return {
    delivery,
    host: link.host,
    repository: link.repository,
    number: link.number,
    title: link.snapshot?.title ?? `#${link.number}`,
    state,
    isDraft,
    /** The list also shows deployment steps when only a single PR is linked. */
    opensList: multiple || Boolean(delivery?.steps?.length),
    label: delivery
      ? deliveryText(delivery)
      : badge.kind === "stack"
        ? String(badge.layers)
        : linkedCount !== null
          ? `+${linkedCount}`
          : String(link.number),
    icon: delivery
      ? deliverySymbol(delivery.stage)
      : badge.kind === "stack"
        ? "square.3.layers.3d"
        : state === null
          ? "arrow.triangle.pull"
          : pullRequestStatus({ state, isDraft }).icon,
  };
}

/**
 * The badge with any newer host answer this client holds laid over the saved links. It reads
 * those answers once: a row that must follow them while mounted also subscribes with
 * `useReconciledThreadPullRequests`.
 */
export function threadPrBadge(thread: BadgeThread) {
  return presentThreadPrBadge(
    reconciledThreadPullRequests(thread.environmentId, thread.pullRequests),
  );
}
