import type { PullRequestSummary } from "@t3tools/contracts/pullRequest";
import type { ReleaseScope, ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  companionReleaseStatus,
  visibleThreadPullRequests,
} from "@t3tools/shared/threadPullRequests";
import { msg, type M } from "gt-i18n";
import { graphemeCutIndex } from "@t3tools/shared/String";
import {
  makeThreadPullRequests,
  pullRequestListLines,
  type PullRequestListLine,
} from "@t3tools/source-control-core/shared/threadPullRequests";

import { sourceControlClients } from "./sourceControlClients.ts";

export {
  threadPullRequestSearchTerms,
  visibleThreadPullRequests,
} from "@t3tools/shared/threadPullRequests";
export {
  pullRequestListLines,
  type PullRequestListLine,
  type ThreadCurrentPullRequest,
  type ThreadPullRequestBadge,
  type ThreadPullRequestChain,
} from "@t3tools/source-control-core/shared/threadPullRequests";

export const {
  normalizeThreadPullRequestKey,
  legacyThreadPullRequestKey,
  threadPullRequestKeysEqual,
  threadPullRequestKeyOf,
  resolveThreadCurrentPullRequest,
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestChains,
  resolveThreadPullRequestBadge,
  threadPullRequestsOf,
  isThreadPullRequestDismissed,
  applyThreadPullRequestLinkUpdate,
} = makeThreadPullRequests(sourceControlClients);

export interface ThreadDelivery {
  readonly link: ThreadPullRequestLink;
  readonly stage: "testing" | "pending" | "deployed" | null;
  readonly attention: boolean;
  readonly steps?: ReadonlyArray<{ name: string; status: ReleaseScope["production"] }>;
  readonly otherLinks?: number;
}

const deliveryLabels = {
  testing: msg("Ready for testing"),
  pending: msg("Awaiting release"),
  deployed: msg("Deployed"),
  attention: msg("Needs attention"),
};

export function deliveryLabel({ link, stage, attention }: ThreadDelivery, resolve: M) {
  const title = resolve(deliveryLabels[stage ?? "attention"]);
  return [title, stage && attention ? resolve(deliveryLabels.attention) : "", `#${link.number}`]
    .filter(Boolean)
    .join(" ");
}

export function deliveryText(delivery: ThreadDelivery) {
  return delivery.otherLinks
    ? `${delivery.link.number} +${delivery.otherLinks}`
    : String(delivery.link.number);
}

export function deliveryStepLabels(delivery: ThreadDelivery, resolve: M) {
  return (
    delivery.steps?.map(({ name, status }) => ({
      name,
      status,
      label: resolve(deliveryLabels[status === "failed" ? "attention" : status]),
    })) ?? []
  );
}

export function deliverySymbol(stage: ThreadDelivery["stage"]) {
  switch (stage) {
    case "pending":
    case null:
      return "arrow.triangle.pull";
    case "testing":
    case "deployed":
      return "arrow.triangle.merge";
  }
}

const deliveryPriority = { testing: 1, pending: 2, deployed: 3 };

/** Undefined keeps the standard PR badge. Null leaves work in progress unmarked.
 * The newest PR identifies the round. Only an exact source match can advance its stage. */
export function resolveThreadDelivery(
  links: ReadonlyArray<ThreadPullRequestLink>,
): ThreadDelivery | null | undefined {
  const visible = visibleThreadPullRequests(links);
  const first = visible[0];
  if (!first) return undefined;
  if (visible.some((link) => link.host !== first.host || link.stack || link.source === "stack"))
    return undefined;
  const repos = new Set(visible.map((link) => link.repository.toLowerCase()));
  if (repos.size === 1) return resolveRepositoryDelivery(visible);
  // PR numbers are local to a repository. Only a single release that explicitly
  // references the other linked PRs may represent a mixed thread.
  const roots = visible.filter((link) => {
    const scope = link.snapshot?.releaseScope;
    return (
      scope &&
      link.snapshot?.baseBranch === "main" &&
      visible.every(
        (other) =>
          other.repository.toLowerCase() === link.repository.toLowerCase() ||
          ((!other.snapshot || other.snapshot.baseBranch === "main") &&
            scope.companions.some(
              (ref) =>
                ref.repository.toLowerCase() === other.repository.toLowerCase() &&
                ref.number === other.number,
            )),
      )
    );
  });
  if (roots.length !== 1) return undefined;
  const root = roots[0]!;
  const release = resolveRepositoryDelivery(
    visible.filter((link) => link.repository.toLowerCase() === root.repository.toLowerCase()),
    visible,
  );
  return release?.link === root ? { ...release, otherLinks: visible.length - 1 } : undefined;
}

function resolveRepositoryDelivery(
  visible: ReadonlyArray<ThreadPullRequestLink>,
  all = visible,
): ThreadDelivery | null | undefined {
  let current: ThreadPullRequestLink | undefined;
  let tracked = false;
  for (const link of visible) {
    const s = link.snapshot;
    if (!s) continue;
    if (s.baseBranch !== "dev" && s.baseBranch !== "main") {
      if (s.state === "open") return undefined;
      continue;
    }
    if (s.baseBranch === "dev" || s.delivery || s.releaseReady || s.releaseScope) tracked = true;
    if (s.state === "closed") continue;
    if (!current || link.number > current.number) current = link;
  }
  if (!tracked) return undefined;
  const head = current?.snapshot;
  if (!current || !head) return null;

  const source = head.headRepositoryNameWithOwner?.toLowerCase();
  const canMatch = source && head.headSha && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(head.headSha);
  let selected = current;
  let stage: ThreadDelivery["stage"] = null;
  let attention = false;
  for (const link of visible) {
    const s = link.snapshot;
    if (!s || s.state === "closed" || (s.baseBranch !== "main" && s.baseBranch !== "dev")) continue;
    if (
      link !== current &&
      (!canMatch ||
        s.headSha !== head.headSha ||
        s.headBranch !== head.headBranch ||
        s.headRepositoryNameWithOwner?.toLowerCase() !== source)
    )
      continue;

    attention ||=
      s.delivery === "failed" ||
      (s.state === "open" && (s.checksState === "failing" || s.mergeability === "conflicting"));
    let candidate: ThreadDelivery["stage"] = null;
    if (s.baseBranch === "main" && (s.state === "merged" || (s.releaseReady && !s.isDraft))) {
      candidate = s.state === "merged" && s.delivery === "deployed" ? "deployed" : "pending";
    } else if (s.baseBranch === "dev" && s.state === "merged") {
      candidate = "testing";
    }
    if (
      candidate &&
      (!stage ||
        deliveryPriority[candidate] > deliveryPriority[stage] ||
        (candidate === stage && link.number > selected.number))
    ) {
      selected = link;
      stage = candidate;
    }
  }
  const scope = selected.snapshot?.releaseScope;
  if (!scope || (stage !== "pending" && stage !== "deployed"))
    return stage || attention ? { link: selected, stage, attention } : null;

  const steps: Array<{ name: string; status: ReleaseScope["production"] }> = [];
  for (const ref of scope.companions) {
    const related = all.find(
      (link) =>
        link.repository.toLowerCase() === ref.repository.toLowerCase() &&
        link.number === ref.number,
    );
    const shortName = ref.repository.split("/").at(-1);
    const name = scope.companions.some(
      (other) =>
        other !== ref &&
        other.repository.split("/").at(-1) === shortName &&
        other.number === ref.number,
    )
      ? ref.repository
      : shortName;
    steps.push({
      name: `${name} #${ref.number}`,
      status: related ? companionReleaseStatus(related.snapshot) : (ref.status ?? "pending"),
    });
  }
  steps.push(...scope.services);
  if (steps.length)
    steps.unshift({
      name: `#${selected.number}`,
      status: selected.snapshot?.delivery === "failed" ? "failed" : stage,
    });
  attention ||=
    scope.incomplete ||
    scope.production === "failed" ||
    steps.some((step) => step.status === "failed");
  if (attention || steps.some((step) => step.status !== "deployed")) stage = "pending";
  return { link: selected, stage, attention, ...(steps.length ? { steps } : {}) };
}

type ProjectThread = Parameters<typeof threadPullRequestsOf>[0] & { readonly projectId: string };

const linkedKeysByThreads = new WeakMap<object, ReadonlySet<string>>();
const branchPullRequestKeys = new WeakMap<object, string | null>();

/** Lets an array whose rows carry the same links reuse an index built for another. */
export function shareBranchPullRequestLinks(
  from: ReadonlyArray<ProjectThread>,
  to: ReadonlyArray<ProjectThread>,
) {
  const linked = linkedKeysByThreads.get(from);
  if (linked !== undefined && !linkedKeysByThreads.has(to)) linkedKeysByThreads.set(to, linked);
}

/**
 * Threads in a project's own checkout all sit on its branch, so each finds the branch's open pull
 * request. Once one of them links it (stack layers are derived), the others leave it to that thread.
 */
export function isBranchPullRequestLinkedElsewhere(
  threads: ReadonlyArray<ProjectThread>,
  thread: ProjectThread & { readonly worktreePath: string | null },
  pr: { readonly url: string; readonly number: number },
): boolean {
  let linked = linkedKeysByThreads.get(threads);
  if (linked === undefined) {
    const keys = new Set<string>();
    for (const other of threads) {
      for (const link of threadPullRequestsOf(other)) {
        if (link.source === "stack" || link.source === "stack-dismissed") continue;
        keys.add(`${other.projectId}#${link.number}`);
        keys.add(`${other.projectId} ${threadPullRequestKeyOf(link)}`);
      }
    }
    linkedKeysByThreads.set(threads, (linked = keys));
  }
  // The number alone rules out most branch pull requests without parsing their URLs.
  if (thread.worktreePath !== null || !linked.has(`${thread.projectId}#${pr.number}`)) return false;
  let key = branchPullRequestKeys.get(pr);
  if (key === undefined) {
    const parsed = sourceControlClients.parseChangeRequestUrl(pr.url)?.link;
    branchPullRequestKeys.set(pr, (key = parsed ? threadPullRequestKeyOf(parsed) : null));
  }
  return (
    key !== null &&
    linked.has(`${thread.projectId} ${key}`) &&
    !threadPullRequestsOf(thread).some((link) => threadPullRequestKeyOf(link) === key)
  );
}

export type PullRequestRankStatus = Pick<
  PullRequestSummary,
  "state" | "mergeability" | "reviewDecision" | "checksState" | "isDraft"
>;

export function pullRequestAuthorPriority(entry: PullRequestRankStatus) {
  if (entry.state !== "open") return 6;
  if (entry.mergeability === "conflicting") return 0;
  if (entry.reviewDecision === "changes-requested") return 1;
  if (entry.checksState === "failing") return 2;
  if (entry.isDraft) return 3;
  if (entry.checksState === "passing" && entry.reviewDecision === "approved") return 5;
  return 4;
}

export function pullRequestMergeReadinessTier(entry: PullRequestRankStatus) {
  if (entry.mergeability === "conflicting") return 4;
  if (entry.state !== "open") return 3;
  if (entry.isDraft) return 2;
  if (entry.checksState === "passing" && entry.reviewDecision === "approved") return 0;
  if (entry.checksState === "passing") return 1;
  return 2;
}

export const LINKED_PULL_REQUEST_SORTS = ["ready", "blocked", "updated", "number"] as const;
export type LinkedPullRequestSort = (typeof LINKED_PULL_REQUEST_SORTS)[number];

const UNSYNCED_PULL_REQUEST = { state: "open" } as const;

export function sortPullRequestListLines(
  lines: ReadonlyArray<PullRequestListLine>,
  sort: LinkedPullRequestSort,
  statusOf: (link: ThreadPullRequestLink) => PullRequestRankStatus | null = (link) => link.snapshot,
): ReadonlyArray<PullRequestListLine> {
  if (sort === "updated") return lines;
  const rankOf = ({ link }: PullRequestListLine) =>
    sort === "number"
      ? link.number
      : (sort === "blocked" ? pullRequestAuthorPriority : pullRequestMergeReadinessTier)(
          statusOf(link) ?? UNSYNCED_PULL_REQUEST,
        );
  const stacks: Array<Array<PullRequestListLine>> = [];
  for (const line of lines) {
    const stack = stacks[stacks.length - 1];
    if (stack?.[0]?.chainKey === line.chainKey) stack.push(line);
    else stacks.push([line]);
  }
  return stacks
    .map((stack, index) => ({
      stack,
      index,
      rank: Math.min(...stack.map(rankOf)),
      repository: sort === "number" ? `${stack[0]?.link.host}/${stack[0]?.link.repository}` : "",
    }))
    .sort(
      (left, right) =>
        (left.repository < right.repository ? -1 : left.repository > right.repository ? 1 : 0) ||
        left.rank - right.rank ||
        left.index - right.index,
    )
    .flatMap(({ stack }) => stack);
}

const MAX_INLINE_LINKED_PULL_REQUESTS = 3;
export const MAX_LINKED_PR_SUBTITLE_LENGTH = 44;

export type LinkedPullRequestMenuIcon =
  | "arrow.triangle.pull"
  | "arrow.triangle.merge"
  | "xmark.circle"
  | "pencil.circle";

export interface InlineLinkedPullRequestsPlan {
  readonly inline: ReadonlyArray<PullRequestListLine>;
  readonly openCount: number;
  readonly totalCount: number;
  readonly hasOverflow: boolean;
  readonly quickActionDuplicatesLinkedPr: boolean;
}

function isOpenThreadPullRequestLink(link: ThreadPullRequestLink): boolean {
  return link.snapshot === null || link.snapshot.state === "open";
}

export function openFirstPullRequestListLines(
  links: ReadonlyArray<ThreadPullRequestLink>,
): ReadonlyArray<PullRequestListLine> {
  const chains = resolveThreadPullRequestChains(links);
  const open = chains.filter((chain) => chain.layers.some(isOpenThreadPullRequestLink));
  const done = chains.filter((chain) => !chain.layers.some(isOpenThreadPullRequestLink));
  return [...pullRequestListLines(open), ...pullRequestListLines(done)];
}

export function selectInlineLinkedPullRequests(
  links: ReadonlyArray<ThreadPullRequestLink>,
  gitStatusPrUrl: string | null,
  quickActionKind: string,
  maxInline = MAX_INLINE_LINKED_PULL_REQUESTS,
): InlineLinkedPullRequestsPlan {
  const lines = openFirstPullRequestListLines(links);
  const open = lines.filter((line) => isOpenThreadPullRequestLink(line.link));
  const inline = [
    ...open,
    ...lines.filter((line) => !isOpenThreadPullRequestLink(line.link)),
  ].slice(0, maxInline);
  const quickActionDuplicatesLinkedPr =
    quickActionKind === "open_pr" &&
    gitStatusPrUrl !== null &&
    inline.some((line) => sourceControlClients.isSameChangeRequest(line.link.url, gitStatusPrUrl));
  return {
    inline,
    openCount: open.length,
    totalCount: lines.length,
    hasOverflow: lines.length > inline.length,
    quickActionDuplicatesLinkedPr,
  };
}

export function linkedPullRequestMenuIcon(link: ThreadPullRequestLink): LinkedPullRequestMenuIcon {
  const snapshot = link.snapshot;
  if (snapshot === null) return "arrow.triangle.pull";
  if (snapshot.state === "merged") return "arrow.triangle.merge";
  if (snapshot.state === "closed") return "xmark.circle";
  return snapshot.isDraft ? "pencil.circle" : "arrow.triangle.pull";
}

export function linkedPullRequestMenuTitle(link: ThreadPullRequestLink): string {
  const { shortLabel } = (
    sourceControlClients.findByChangeRequestUrl(link.url) ?? sourceControlClients.get(undefined)
  ).changeRequest;
  return `${shortLabel} #${link.number}`;
}

export function truncateEnd(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength <= 0) {
    return "";
  }
  const limit = maxLength - 1;
  // Two extra units keep the code point at the cut whole.
  const characters = Array.from(value.slice(0, limit + 2));
  let end = 0;
  for (let units = characters[0]!.length; units <= limit; units += characters[end]!.length)
    end += 1;
  return `${characters.slice(0, graphemeCutIndex(characters, end)).join("").trimEnd()}…`;
}
