import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { threadSearchPullRequests } from "@t3tools/shared/threadPullRequests";
import { reconcileThreadPullRequestSnapshots } from "./state/pullRequests.ts";

import {
  applyThreadPullRequestLinkUpdate,
  deliveryText,
  isBranchPullRequestLinkedElsewhere,
  legacyThreadPullRequestKey,
  linkedPullRequestMenuIcon,
  linkedPullRequestMenuTitle,
  openFirstPullRequestListLines,
  pullRequestListLines,
  selectInlineLinkedPullRequests,
  threadPullRequestSearchTerms,
  resolveThreadDelivery,
  resolveThreadCurrentPullRequest,
  resolveThreadPullRequestChains,
  resolveThreadPullRequestBadge,
  threadPullRequestKeysEqual,
  truncateEnd,
} from "./threadPullRequests.ts";

// Remove ES2023 array methods to match Hermes on mobile.
beforeEach(() => {
  const methods = ["toSorted", "toReversed", "toSpliced"] as const;
  const descriptors = methods.map((method) =>
    Object.getOwnPropertyDescriptor(Array.prototype, method),
  );
  for (const method of methods) Reflect.deleteProperty(Array.prototype, method);
  return () => {
    for (const [index, method] of methods.entries()) {
      const descriptor = descriptors[index];
      if (descriptor) Reflect.defineProperty(Array.prototype, method, descriptor);
    }
  };
});

function snapshot(input: Partial<ThreadPullRequestSnapshot> = {}): ThreadPullRequestSnapshot {
  return {
    state: "open",
    title: "Change",
    headBranch: "feature",
    baseBranch: "main",
    isDraft: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    syncedAt: "2026-01-01T00:00:00.000Z",
    ...input,
  };
}

function link(
  number: number,
  input: Partial<Omit<ThreadPullRequestLink, "number">> = {},
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "pingdotgg/t3code",
    number,
    url: `https://github.com/pingdotgg/t3code/pull/${number}`,
    source: "manual",
    linkedAt: `2026-01-01T00:00:${String(number).padStart(2, "0")}.000Z`,
    snapshot: null,
    stack: null,
    ...input,
  };
}

describe("thread delivery", () => {
  const head = { headRepositoryNameWithOwner: "owner/repo", headSha: "a".repeat(40) };
  const dev = link(4188, { snapshot: snapshot({ ...head, baseBranch: "dev", state: "merged" }) });
  const main = (fields: Partial<ThreadPullRequestSnapshot>) =>
    link(4220, { snapshot: snapshot({ ...head, delivery: "tracked", ...fields }) });
  it("keeps development quiet, including closed attempts and drafts", () => {
    expect(
      resolveThreadDelivery([link(1, { snapshot: snapshot({ baseBranch: "dev" }) })]),
    ).toBeNull();
    expect(resolveThreadDelivery([main({ state: "closed" })])).toBeNull();
    expect(resolveThreadDelivery([main({ releaseReady: true, isDraft: true })])).toBeNull();
    expect(resolveThreadDelivery([dev])).toEqual({ link: dev, stage: "testing", attention: false });
    expect(resolveThreadDelivery([main({}), dev])?.stage).toBe("testing");
  });
  it("requires a production receipt, even after merge", () => {
    expect(resolveThreadDelivery([main({ releaseReady: true })])?.stage).toBe("pending");
    expect(resolveThreadDelivery([main({ state: "merged" })])?.stage).toBe("pending");
    const delivered = main({ state: "merged", delivery: "deployed", checksState: "failing" });
    const old = link(4190, { snapshot: snapshot({ state: "closed" }) });
    expect(resolveThreadDelivery([old, delivered, dev])).toEqual({
      link: delivered,
      stage: "deployed",
      attention: false,
    });
    expect(
      resolveThreadDelivery([
        delivered,
        link(4221, { snapshot: snapshot({ ...dev.snapshot, headSha: "b".repeat(40) }) }),
      ])?.stage,
    ).toBe("testing");
  });
  it("ranks stages within the current head only, regardless of link order", () => {
    const tested = link(4426, { snapshot: dev.snapshot });
    const ready = link(4418, { snapshot: snapshot({ ...head, releaseReady: true }) });
    const deployed = main({ state: "merged", delivery: "deployed" });
    for (const links of [
      [tested, ready],
      [ready, tested],
    ]) {
      expect(resolveThreadDelivery(links)).toEqual({
        link: ready,
        stage: "pending",
        attention: false,
      });
      expect(resolveThreadDelivery([...links, deployed])?.link).toBe(deployed);
    }
    expect(resolveThreadDelivery([tested, main({ checksState: "failing" })])).toEqual({
      link: tested,
      stage: "testing",
      attention: true,
    });
  });
  it.each([
    { headSha: "b".repeat(40) },
    { headBranch: "integration" },
    { headRepositoryNameWithOwner: "fork/repo" },
    { headRepositoryNameWithOwner: null },
    { headSha: undefined },
  ])("does not transfer release or testing evidence across heads: %j", (fields) => {
    const changed = link(4430, { snapshot: snapshot({ ...dev.snapshot, ...fields }) });
    expect(resolveThreadDelivery([main({ releaseReady: true }), changed])?.link).toBe(changed);
    expect(resolveThreadDelivery([dev, main(fields)])).toBeNull();
  });
  it("never pairs two abbreviated commit IDs", () => {
    const tested = link(4426, { snapshot: snapshot({ ...dev.snapshot, headSha: "12dcf00" }) });
    expect(
      resolveThreadDelivery([main({ headSha: "12dcf00", releaseReady: true }), tested])?.link,
    ).toBe(tested);
  });
  it("only flags the current failure and clears on recovery", () => {
    expect(resolveThreadDelivery([main({ checksState: "failing" })])).toMatchObject({
      stage: null,
      attention: true,
    });
    expect(resolveThreadDelivery([main({ mergeability: "conflicting" }), dev])).toMatchObject({
      stage: "testing",
      attention: true,
    });
    expect(resolveThreadDelivery([main({ state: "merged", delivery: "failed" })])).toMatchObject({
      stage: "pending",
      attention: true,
    });
    expect(resolveThreadDelivery([main({ checksState: "passing" }), dev])?.attention).toBe(false);
  });
  it("keeps unrelated repositories, mixed links and stacks on the native badge", () => {
    expect(resolveThreadDelivery([link(1, { snapshot: snapshot() })])).toBeUndefined();
    expect(resolveThreadDelivery([dev, link(2, { repository: "other/repo" })])).toBeUndefined();
    expect(resolveThreadDelivery([dev, link(2, { source: "stack" })])).toBeUndefined();
  });
  it("tracks explicit cross-repository companions and their independent production evidence", () => {
    const monitor = link(91, { repository: "owner/monitor", snapshot: snapshot() });
    const test = link(4428, { snapshot: snapshot({ ...head, baseBranch: "dev" }) });
    const release = link(4423, {
      snapshot: snapshot({
        ...head,
        releaseReady: true,
        releaseScope: {
          production: "pending",
          incomplete: false,
          services: [{ name: "Grafana", status: "pending" }],
          companions: [{ repository: monitor.repository, number: monitor.number }],
        },
      }),
    });
    const badge = resolveThreadDelivery([monitor, test, release])!;
    expect(deliveryText(badge)).toBe("4423 +2");
    expect(resolveThreadDelivery([release, test, { ...monitor, snapshot: null }])?.stage).toBe(
      "pending",
    );
    expect(badge.stage).toBe("pending");
    expect(badge.steps).toEqual([
      { name: "#4423", status: "pending" },
      { name: "monitor #91", status: "pending" },
      { name: "Grafana", status: "pending" },
    ]);
    expect(resolveThreadDelivery([release, test, { ...monitor, number: 92 }])).toBeUndefined();
    expect(
      resolveThreadDelivery([
        release,
        monitor,
        { ...test, snapshot: snapshot({ ...test.snapshot, headSha: "b".repeat(40) }) },
      ]),
    ).toBeUndefined();
    const merged = link(4423, {
      snapshot: snapshot({ ...release.snapshot, state: "merged", delivery: "deployed" }),
    });
    const shipped = { ...monitor, snapshot: snapshot({ state: "merged", delivery: "deployed" }) };
    expect(resolveThreadDelivery([merged, shipped])?.stage).toBe("pending");
    const complete = link(4423, {
      snapshot: snapshot({
        ...merged.snapshot,
        releaseScope: {
          ...release.snapshot!.releaseScope!,
          services: [{ name: "Grafana", status: "deployed" }],
        },
      }),
    });
    expect(resolveThreadDelivery([complete, monitor])?.stage).toBe("pending");
    expect(resolveThreadDelivery([complete, shipped])?.stage).toBe("deployed");
    expect(
      resolveThreadDelivery([complete, { ...monitor, snapshot: snapshot({ state: "closed" }) }]),
    ).toMatchObject({ stage: "pending", attention: true });
    const incomplete = link(4423, {
      snapshot: snapshot({
        ...complete.snapshot,
        releaseScope: { ...complete.snapshot!.releaseScope!, incomplete: true },
      }),
    });
    expect(resolveThreadDelivery([incomplete, shipped])).toMatchObject({
      stage: "pending",
      attention: true,
    });
    const updated = reconcileThreadPullRequestSnapshots([complete], () => ({
      state: "merged",
      title: "Change",
      isDraft: false,
      headBranch: "feature",
      baseBranch: "main",
      headRepositoryNameWithOwner: head.headRepositoryNameWithOwner,
      headSha: "c".repeat(40),
      updatedAt: "2026-01-02T00:00:00.000Z",
    }));
    expect(updated[0]?.snapshot?.releaseScope).toBeUndefined();
    expect(updated[0]?.snapshot?.delivery).toBeUndefined();
  });
});

describe("applyThreadPullRequestLinkUpdate", () => {
  it("folds a TanStack Source companion link into its pull request", () => {
    const source = (repository: string) =>
      link(49038, {
        host: "source.tanstack.com",
        repository,
        url: `https://source.tanstack.com/@${repository}/pull/49038`,
      });
    const companion = source("pingdotgg/t3code.private");
    expect(threadPullRequestKeysEqual(companion, source("pingdotgg/t3code"))).toBe(true);
    const updated = { ...source("pingdotgg/t3code"), snapshot: snapshot() };
    const thread = {
      pullRequests: [link(1), companion, source("pingdotgg/t3code")],
    } as unknown as Parameters<typeof applyThreadPullRequestLinkUpdate>[0];
    expect(applyThreadPullRequestLinkUpdate(thread, updated).pullRequests).toEqual([
      link(1),
      updated,
    ]);
  });

  it("keys a Cursor Origin branch pull request under its git host like a pasted link", () => {
    const url = "https://cursor.com/codebase/acme/widgets/pull/42";
    const branch = legacyThreadPullRequestKey({ repository: "acme/widgets", number: 42, url });
    expect(branch).toEqual({ host: "origin.cursor.com", repository: "acme/widgets", number: 42 });
    expect(
      threadPullRequestKeysEqual(branch, {
        host: "origin.cursor.com",
        repository: "acme/widgets",
        number: 42,
        url,
      }),
    ).toBe(true);
  });
});

describe("resolveThreadCurrentPullRequest", () => {
  it("prefers the single open link over terminal ones", () => {
    const current = resolveThreadCurrentPullRequest([
      link(1, { snapshot: snapshot({ state: "merged" }) }),
      link(2, { snapshot: snapshot({ state: "open" }) }),
      link(3, { snapshot: snapshot({ state: "closed" }) }),
    ]);
    expect(current).toMatchObject({ kind: "single", link: { number: 2 } });
  });

  it("reports a stack when several links are open and puts the highest layer on top", () => {
    const stack = {
      kind: "native" as const,
      id: "s1",
      number: 1,
      url: "https://github.com/pingdotgg/t3code/stacks/1",
      base: "main",
      layers: [
        { number: 10, headBranch: "a", state: "open" as const },
        { number: 11, headBranch: "b", state: "open" as const },
      ],
    };
    const current = resolveThreadCurrentPullRequest([
      link(11, { snapshot: snapshot(), stack }),
      link(10, { snapshot: snapshot(), stack }),
    ]);
    expect(current).toMatchObject({ kind: "stack", top: { number: 11 } });
    if (current?.kind === "stack") {
      expect(current.open.map((entry) => entry.number)).toEqual([11, 10]);
    }
  });
});

describe("resolveThreadPullRequestChains", () => {
  it("chains links by base → head within a repository, bottom to top", () => {
    const chains = resolveThreadPullRequestChains([
      link(3, { snapshot: snapshot({ headBranch: "c", baseBranch: "b" }) }),
      link(1, { snapshot: snapshot({ headBranch: "a", baseBranch: "main" }) }),
      link(2, { snapshot: snapshot({ headBranch: "b", baseBranch: "a" }) }),
      link(9, { snapshot: snapshot({ headBranch: "solo", baseBranch: "main" }) }),
    ]);
    expect(chains.map((chain) => [chain.kind, chain.layers.map((layer) => layer.number)])).toEqual([
      ["derived", [1, 2, 3]],
      ["derived", [9]],
    ]);
  });

  it("uses the native stack order when the host provides one", () => {
    const stack = {
      kind: "native" as const,
      id: "s1",
      number: 1,
      url: "https://github.com/pingdotgg/t3code/stacks/1",
      base: "main",
      layers: [
        { number: 5, headBranch: "a", state: "merged" as const },
        { number: 6, headBranch: "b", state: "open" as const },
      ],
    };
    const chains = resolveThreadPullRequestChains([
      link(6, { snapshot: snapshot({ headBranch: "b", baseBranch: "main" }), stack }),
      link(5, {
        snapshot: snapshot({ state: "merged", headBranch: "a", baseBranch: "main" }),
        stack,
      }),
      link(8),
    ]);
    expect(chains.map((chain) => [chain.kind, chain.layers.map((layer) => layer.number)])).toEqual([
      ["native", [5, 6]],
      ["derived", [8]],
    ]);
  });

  it("nests a follow-up under the open PR when a closed PR shares its head branch", () => {
    const chains = resolveThreadPullRequestChains([
      link(1, { snapshot: snapshot({ state: "closed", headBranch: "feat", baseBranch: "main" }) }),
      link(2, { snapshot: snapshot({ state: "open", headBranch: "feat", baseBranch: "main" }) }),
      link(3, { snapshot: snapshot({ state: "open", headBranch: "feat2", baseBranch: "feat" }) }),
    ]);
    expect(chains.map((chain) => [chain.kind, chain.layers.map((layer) => layer.number)])).toEqual([
      ["derived", [1]],
      ["derived", [2, 3]],
    ]);
  });

  it("keeps a follow-up flat when two open PRs share its base branch", () => {
    const chains = resolveThreadPullRequestChains([
      link(1, { snapshot: snapshot({ state: "open", headBranch: "feat", baseBranch: "main" }) }),
      link(2, { snapshot: snapshot({ state: "open", headBranch: "feat", baseBranch: "main" }) }),
      link(3, { snapshot: snapshot({ state: "open", headBranch: "feat2", baseBranch: "feat" }) }),
    ]);
    expect(chains.map((chain) => chain.layers.map((layer) => layer.number))).toEqual([
      [1],
      [2],
      [3],
    ]);
  });
});

describe("chain selection and badge state", () => {
  it.each(["open", "merged"] as const)(
    "targets the top of a derived %s chain despite a later bottom update and link",
    (state) => {
      const bottom = link(2, {
        snapshot: snapshot({ state, headBranch: "base", updatedAt: "2026-02-01T00:00:00.000Z" }),
      });
      const top = link(1, {
        snapshot: snapshot({ state, headBranch: "top", baseBranch: "base" }),
      });
      expect(resolveThreadCurrentPullRequest([bottom, top])).toMatchObject(
        state === "open"
          ? { kind: "stack", top: { number: 1 }, open: [top, bottom] }
          : { kind: "single", link: { number: 1 } },
      );
      expect(resolveThreadPullRequestBadge([bottom, top])).toEqual({
        kind: "stack",
        layers: 2,
        state,
      });
    },
  );

  it("uses aggregate state and distinguishes unrelated work from a stack", () => {
    const bottom = link(1, { snapshot: snapshot({ state: "merged", headBranch: "base" }) });
    const top = link(2, { snapshot: snapshot({ state: "closed", baseBranch: "base" }) });
    expect(resolveThreadPullRequestBadge([bottom, top])).toEqual({
      kind: "stack",
      layers: 2,
      state: "closed",
    });
    expect(resolveThreadPullRequestBadge([bottom, top, link(3)])).toEqual({
      kind: "pull-request",
      others: 2,
      state: "open",
    });
    expect(resolveThreadPullRequestBadge([link(3, { source: "stack-dismissed" })])).toBeNull();
  });
});

describe("threadSearchPullRequests", () => {
  const branchPullRequest = {
    projectId: ProjectId.make("project"),
    repository: "PingDotGG/T3Code",
    number: 42,
    url: "https://github.com/pingdotgg/t3code/pull/42",
  };

  it("drops a branch PR that duplicates a titled link", () => {
    expect(
      threadSearchPullRequests({
        branchPullRequest,
        pullRequests: [
          link(42, {
            source: "created",
            snapshot: snapshot({ title: "Fix login crash" }),
          }),
        ],
      }),
    ).toEqual([
      {
        number: 42,
        title: "Fix login crash",
        references: ["pingdotgg/t3code#42", "https://github.com/pingdotgg/t3code/pull/42"],
      },
    ]);
  });

  it("keeps a branch PR the links do not include", () => {
    expect(
      threadSearchPullRequests({
        branchPullRequest,
        pullRequests: [link(7, { snapshot: snapshot({ title: "Other change" }) })],
      }).map((entry) => [entry.number, entry.title]),
    ).toEqual([
      [42, null],
      [7, "Other change"],
    ]);
  });
});

describe("isBranchPullRequestLinkedElsewhere", () => {
  const thread = (
    pullRequests: ReadonlyArray<ThreadPullRequestLink>,
    worktreePath: string | null = null,
  ) => ({ projectId: "project", worktreePath, pullRequests });
  const elsewhere = (
    target: ReturnType<typeof thread>,
    ...others: ReadonlyArray<ReturnType<typeof thread>>
  ) =>
    isBranchPullRequestLinkedElsewhere([target, ...others], target, {
      url: "https://github.com/pingdotgg/t3code/pull/42",
      number: 42,
    });

  it("leaves a shared checkout's branch pull request to the thread that linked it", () => {
    const owner = thread([link(42)]);
    const bystander = thread([]);
    expect(elsewhere(bystander, owner)).toBe(true);
    expect(elsewhere(owner, bystander)).toBe(false);
    expect(elsewhere(bystander)).toBe(false);
    expect(elsewhere(thread([], "/worktrees/feature"), owner)).toBe(false);
    expect(elsewhere(bystander, { ...owner, projectId: "other" })).toBe(false);
    expect(elsewhere(bystander, thread([link(42, { source: "stack" })]))).toBe(false);
    expect(elsewhere(bystander, thread([link(42, { source: "stack-dismissed" })]))).toBe(false);
  });
});

describe("threadPullRequestSearchTerms", () => {
  it("includes completed and unsynced links but excludes dismissed links", () => {
    const terms = threadPullRequestSearchTerms({
      pullRequests: [
        link(12, { snapshot: snapshot({ title: "Fix login", state: "merged" }) }),
        link(34),
        link(56, { source: "stack-dismissed" }),
      ],
    });
    expect(terms).toContain("#12");
    expect(terms).toContain("pingdotgg/t3code#12");
    expect(terms).toContain("https://github.com/pingdotgg/t3code/pull/12");
    expect(terms).toContain("Fix login");
    expect(terms).toContain("#34");
    expect(terms.join(" ")).not.toContain("56");
  });
});

describe("pullRequestListLines and derived caching", () => {
  it("orders chains by latest layer update, preserves ties, and treats invalid timestamps as zero", () => {
    const base = link(1, {
      snapshot: snapshot({
        headBranch: "a",
        baseBranch: "main",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    const top = link(2, {
      snapshot: snapshot({
        headBranch: "b",
        baseBranch: "a",
        updatedAt: "2026-03-01T00:00:00.000Z",
      }),
    });
    const tiedFirst = link(3, {
      snapshot: snapshot({ headBranch: "c", updatedAt: "2026-02-01T00:00:00.000Z" }),
    });
    const tiedSecond = link(4, {
      snapshot: snapshot({ headBranch: "d", updatedAt: "2026-02-01T00:00:00.000Z" }),
    });
    const invalid = link(5, {
      snapshot: snapshot({ headBranch: "e", updatedAt: "invalid" }),
    });
    const chains = resolveThreadPullRequestChains([invalid, tiedFirst, base, top, tiedSecond]);
    const lines = pullRequestListLines(chains);

    expect(lines.map((line) => [line.link.number, line.depth, line.stack])).toEqual([
      [1, 0, { kind: "derived", size: 2 }],
      [2, 1, null],
      [3, 0, null],
      [4, 0, null],
      [5, 0, null],
    ]);
  });
});

describe("selectInlineLinkedPullRequests", () => {
  it("orders open chains ahead of done-only chains, caps inline at 3, and ignores dismissed tombstones", () => {
    const openChainBase = link(10, {
      snapshot: snapshot({
        state: "merged",
        headBranch: "stack-a",
        baseBranch: "main",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    const openChainTip = link(11, {
      snapshot: snapshot({
        state: "open",
        headBranch: "stack-b",
        baseBranch: "stack-a",
        updatedAt: "2026-01-02T00:00:00.000Z",
      }),
    });
    const newerMerged = link(12, {
      snapshot: snapshot({
        state: "merged",
        headBranch: "solo-merged",
        updatedAt: "2026-03-01T00:00:00.000Z",
      }),
    });
    const newerClosed = link(13, {
      snapshot: snapshot({
        state: "closed",
        headBranch: "solo-closed",
        updatedAt: "2026-02-01T00:00:00.000Z",
      }),
    });
    const dismissed = link(14, {
      source: "stack-dismissed",
      snapshot: snapshot({ state: "open", headBranch: "dismissed" }),
    });

    const allLinks = [newerMerged, newerClosed, openChainBase, openChainTip, dismissed];
    expect(openFirstPullRequestListLines(allLinks).map((line) => line.link.number)).toEqual([
      10, 11, 12, 13,
    ]);

    const plan = selectInlineLinkedPullRequests(
      allLinks,
      "https://github.com/pingdotgg/t3code/pull/11/",
      "open_pr",
    );
    expect(plan.inline.map((line) => line.link.number)).toEqual([11, 10, 12]);
    expect(plan.openCount).toBe(1);
    expect(plan.totalCount).toBe(4);
    expect(plan.hasOverflow).toBe(true);
    expect(plan.quickActionDuplicatesLinkedPr).toBe(true);

    expect(
      selectInlineLinkedPullRequests(allLinks, openChainTip.url, "run_action")
        .quickActionDuplicatesLinkedPr,
    ).toBe(false);
    expect(selectInlineLinkedPullRequests([dismissed], null, "open_pr")).toMatchObject({
      inline: [],
      openCount: 0,
      totalCount: 0,
      hasOverflow: false,
      quickActionDuplicatesLinkedPr: false,
    });
  });

  it("keeps an open stack tip inline after three merged layers", () => {
    const links = [20, 21, 22, 23].map((number) =>
      link(number, {
        snapshot: snapshot({
          state: number === 23 ? "open" : "merged",
          headBranch: `change-${number}`,
          baseBranch: number === 20 ? "main" : `change-${number - 1}`,
        }),
      }),
    );
    const plan = selectInlineLinkedPullRequests(links, links[3]!.url, "open_pr");
    expect(plan.inline.map((line) => line.link.number)).toEqual([23, 20, 21]);
    expect(plan.openCount).toBe(1);
    expect(plan.totalCount).toBe(4);
    expect(plan.hasOverflow).toBe(true);
    expect(plan.quickActionDuplicatesLinkedPr).toBe(true);
  });

  it.each(["#discussion_r123", "/files"])("deduplicates a linked PR ending in %s", (suffix) => {
    const entry = link(10, { snapshot: snapshot() });
    const suffixed = { ...entry, url: `${entry.url}${suffix}` };
    expect(
      selectInlineLinkedPullRequests([suffixed], entry.url, "open_pr")
        .quickActionDuplicatesLinkedPr,
    ).toBe(true);
    for (const url of [
      "https://github.example.com/pingdotgg/t3code/pull/10",
      "https://github.com/other/repo/pull/10",
      "https://github.com/pingdotgg/t3code/pull/11",
    ]) {
      expect(
        selectInlineLinkedPullRequests([suffixed], url, "open_pr").quickActionDuplicatesLinkedPr,
      ).toBe(false);
    }
  });
});

describe("linkedPullRequestMenuIcon, linkedPullRequestMenuTitle, and truncateEnd", () => {
  it("maps PR states to native Apple SF Symbols and formats short labels", () => {
    expect(linkedPullRequestMenuTitle(link(42))).toBe("PR #42");
    expect(linkedPullRequestMenuIcon(link(42, { snapshot: snapshot({ state: "open" }) }))).toBe(
      "arrow.triangle.pull",
    );
    expect(
      linkedPullRequestMenuIcon(link(43, { snapshot: snapshot({ state: "open", isDraft: true }) })),
    ).toBe("pencil.circle");
    expect(linkedPullRequestMenuIcon(link(44, { snapshot: snapshot({ state: "merged" }) }))).toBe(
      "arrow.triangle.merge",
    );
    expect(
      linkedPullRequestMenuIcon(
        link(45, { snapshot: snapshot({ state: "closed", isDraft: true }) }),
      ),
    ).toBe("xmark.circle");
    expect(linkedPullRequestMenuIcon(link(46, { snapshot: null }))).toBe("arrow.triangle.pull");
  });

  it("truncates long strings without splitting surrogate pairs, combining marks, or flags", () => {
    expect(truncateEnd("short", 10)).toBe("short");
    expect(truncateEnd("hello world", 0)).toBe("");
    expect(truncateEnd("hello world", 6)).toBe("hello…");
    expect(truncateEnd("abc👩‍👩‍👧‍👦xyz", 7)).toBe("abc…");
    expect(truncateEnd("abc🇺🇸def", 6)).toBe("abc…");
    expect(truncateEnd("cafe\u0301 test", 5)).toBe("caf…");
  });
});
