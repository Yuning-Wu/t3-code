import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  linkedPullRequestMenuTitle,
  openFirstPullRequestListLines,
  selectInlineLinkedPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import { describe, expect, it } from "vite-plus/test";

import { PullRequestGlyph } from "../features/pull-requests/pullRequestGlyphs";
import {
  linkedPullRequestMenuIcon,
  linkedPullRequestMenuSubtitle,
} from "../features/threads/ThreadGitControls.logic";
import {
  presentThreadLinkedPullRequests,
  resolveThreadPrBadgeAction,
  resolveThreadPrSource,
} from "./thread-pr-presentation";

function linkedPr(
  number: number,
  overrides: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "t3tools/t3code",
    number,
    url: `https://github.com/t3tools/t3code/pull/${number}`,
    source: "manual",
    linkedAt: "2026-09-08T00:00:00.000Z",
    stack: null,
    snapshot: {
      state: "open",
      title: `Change ${number}`,
      headBranch: `change-${number}`,
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-09-08T00:00:00.000Z",
    },
    ...overrides,
  };
}

describe("resolveThreadPrSource compatibility", () => {
  const legacyRef = {
    projectId: ProjectId.make("project"),
    repository: "t3tools/t3code",
    number: 1,
    url: "https://github.com/t3tools/t3code/pull/1",
  };
  const branchRef = { ...legacyRef, number: 2, url: "https://github.com/t3tools/t3code/pull/2" };

  it("hides the development branch fallback and only shows the last release number", () => {
    const dev = linkedPr(3, { snapshot: { ...linkedPr(3).snapshot!, baseBranch: "dev" } });
    const thread = {
      pullRequests: [dev],
      linkedPullRequest: legacyRef,
      branchPullRequest: branchRef,
    };
    expect(resolveThreadPrSource(thread, true)).toEqual({
      linkedPresentation: null,
      pullRequestRef: null,
    });
    const live = linkedPr(4, {
      snapshot: { ...linkedPr(4).snapshot!, state: "merged", delivery: "deployed" },
    });
    expect(resolveThreadPrSource({ ...thread, pullRequests: [dev, live] }, true)).toMatchObject({
      linkedPresentation: { label: "4", accessibilityLabel: "Deployed #4", others: 1 },
      pullRequestRef: null,
    });
  });

  it("uses snapshots without polling once the server config loads", () => {
    expect(
      resolveThreadPrSource(
        { pullRequests: [linkedPr(3)], linkedPullRequest: legacyRef, branchPullRequest: branchRef },
        true,
      ),
    ).toMatchObject({ linkedPresentation: { number: 3 }, pullRequestRef: null });
  });

  it("keeps a release's number and opens the deployment steps even without other links", () => {
    const head = {
      ...linkedPr(4423).snapshot!,
      headSha: "a".repeat(40),
      headRepositoryNameWithOwner: "t3tools/t3code",
    };
    const monitor = linkedPr(91, {
      repository: "t3tools/monitor",
      url: "https://github.com/t3tools/monitor/pull/91",
    });
    const main = linkedPr(4423, {
      snapshot: {
        ...head,
        releaseReady: true,
        releaseScope: {
          services: [{ name: "Grafana", status: "pending" }],
          companions: [{ repository: monitor.repository, number: monitor.number }],
          production: "pending",
          incomplete: false,
        },
      },
    });
    const dev = linkedPr(4428, { snapshot: { ...head, baseBranch: "dev" } });
    const badge = presentThreadLinkedPullRequests([dev, monitor, main])!;
    expect(badge.label).toBe("4423 +2");
    expect(badge.accessibilityLabel).toContain("Grafana Awaiting release");
    expect(badge.accessibilityLabel).toContain("monitor #91");
    expect(resolveThreadPrBadgeAction(badge).kind).toBe("list");
    expect(resolveThreadPrBadgeAction(presentThreadLinkedPullRequests([main])!).kind).toBe("list");
    expect(resolveThreadPrBadgeAction(presentThreadLinkedPullRequests([monitor])!).kind).toBe(
      "open",
    );
  });

  it("does not revive a removed modern link from the compatibility reference", () => {
    expect(
      resolveThreadPrSource(
        { pullRequests: [], linkedPullRequest: legacyRef, branchPullRequest: branchRef },
        true,
      ),
    ).toEqual({ linkedPresentation: null, pullRequestRef: branchRef });
  });
});

describe("git menu linked pull requests", () => {
  it("caps inline items at three, counts open PRs, and suppresses a duplicate open_pr quick action", () => {
    const links = [
      linkedPr(10),
      linkedPr(11, {
        snapshot: {
          state: "open",
          title: "Draft work",
          headBranch: "change-11",
          baseBranch: "main",
          isDraft: true,
          updatedAt: null,
          syncedAt: "2026-09-08T00:00:00.000Z",
        },
      }),
      linkedPr(12, {
        snapshot: {
          state: "merged",
          title: "Merged change",
          headBranch: "change-12",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: "2026-09-08T00:00:00.000Z",
        },
      }),
      linkedPr(13, {
        snapshot: {
          state: "closed",
          title: "Closed change",
          headBranch: "change-13",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: "2026-09-08T00:00:00.000Z",
        },
      }),
    ];

    const plan = selectInlineLinkedPullRequests(
      links,
      "https://github.com/t3tools/t3code/pull/10/",
      "open_pr",
    );
    expect(plan.inline.map((line) => line.link.number)).toEqual([10, 11, 12]);
    expect(plan.openCount).toBe(2);
    expect(plan.totalCount).toBe(4);
    expect(plan.hasOverflow).toBe(true);
    expect(plan.quickActionDuplicatesLinkedPr).toBe(true);

    const dirtyPlan = selectInlineLinkedPullRequests(
      links,
      "https://github.com/t3tools/t3code/pull/10",
      "run_action",
    );
    expect(dirtyPlan.quickActionDuplicatesLinkedPr).toBe(false);
  });

  it("keeps an open stack tip inline after three merged layers without reordering the full list", () => {
    const links = [20, 21, 22, 23].map((number) => {
      const link = linkedPr(number);
      return linkedPr(number, {
        snapshot: {
          ...link.snapshot!,
          state: number === 23 ? "open" : "merged",
          baseBranch: number === 20 ? "main" : `change-${number - 1}`,
        },
      });
    });
    const lines = openFirstPullRequestListLines(links);
    expect(lines.map((line) => line.link.number)).toEqual([20, 21, 22, 23]);
    const plan = selectInlineLinkedPullRequests(links, links[3]!.url, "open_pr");
    expect(plan.inline.map((line) => line.link.number)).toEqual([23, 20, 21]);
    expect(plan.openCount).toBe(1);
    expect(plan.hasOverflow).toBe(true);
    expect(plan.quickActionDuplicatesLinkedPr).toBe(true);
    expect(lines.map((line) => line.link.number)).toEqual([20, 21, 22, 23]);
  });

  it.each(["#discussion_r123", "/files"])("deduplicates a linked PR ending in %s", (suffix) => {
    const link = linkedPr(10);
    const links = [{ ...link, url: `${link.url}${suffix}` }];
    expect(
      selectInlineLinkedPullRequests(links, link.url, "open_pr").quickActionDuplicatesLinkedPr,
    ).toBe(true);
    for (const url of [
      "https://github.example.com/t3tools/t3code/pull/10",
      "https://github.com/other/repo/pull/10",
      "https://github.com/t3tools/t3code/pull/11",
    ]) {
      expect(
        selectInlineLinkedPullRequests(links, url, "open_pr").quickActionDuplicatesLinkedPr,
      ).toBe(false);
    }
  });

  it("formats native menu titles, subtitles, and SF Symbol icons by PR state", () => {
    const open = linkedPr(42);
    const merged = linkedPr(43, {
      snapshot: {
        state: "merged",
        title: "Shipped fix",
        headBranch: "change-43",
        baseBranch: "main",
        isDraft: false,
        updatedAt: null,
        syncedAt: "2026-09-08T00:00:00.000Z",
      },
    });
    const pending = linkedPr(44, { snapshot: null });

    expect(linkedPullRequestMenuTitle(open)).toBe("PR #42");
    expect(linkedPullRequestMenuIcon(open)).toBe(PullRequestGlyph.pullRequest);
    expect(linkedPullRequestMenuSubtitle(open)).toBe("Open · Change 42");

    expect(linkedPullRequestMenuIcon(merged)).toBe(PullRequestGlyph.merged);
    expect(linkedPullRequestMenuSubtitle(merged)).toBe("Merged · Shipped fix");

    expect(
      linkedPullRequestMenuIcon(linkedPr(46, { snapshot: { ...open.snapshot!, isDraft: true } })),
    ).toBe("pencil.circle");
    expect(
      linkedPullRequestMenuIcon(
        linkedPr(47, { snapshot: { ...merged.snapshot!, state: "closed", isDraft: true } }),
      ),
    ).toBe("xmark.circle");

    expect(linkedPullRequestMenuIcon(pending)).toBe(PullRequestGlyph.pullRequest);
    expect(linkedPullRequestMenuSubtitle(pending)).toBe("Waiting for host state");

    const longTitle = linkedPr(45, {
      snapshot: {
        state: "open",
        title: "fix(client-runtime): highlight Node eval scripts after DNS, ICU, and V8 options",
        headBranch: "change-45",
        baseBranch: "main",
        isDraft: false,
        updatedAt: null,
        syncedAt: "2026-09-08T00:00:00.000Z",
      },
    });
    const truncated = linkedPullRequestMenuSubtitle(longTitle);
    expect(truncated.length).toBeLessThanOrEqual(44);
    expect(truncated.endsWith("…")).toBe(true);
  });
});
