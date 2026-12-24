import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { makeThreadFixture } from "../test-fixtures";
import { resolveThreadDelivery } from "@t3tools/client-runtime/thread-pull-requests";
import { ThreadPullRequestBadgeControl, ThreadRowLeadingStatus } from "./ThreadStatusIndicators";

const environmentId = EnvironmentId.make("environment-test");

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProject: () => null,
  useServerConfigEnvironmentIds: () => new Set([environmentId]),
}));

it("shows the released PR instead of a closed aggregate and keeps the full list reachable", async () => {
  const link: ThreadPullRequestLink = {
    host: "github.com",
    repository: "example/repo",
    number: 42,
    url: "https://github.com/example/repo/pull/42",
    source: "manual",
    linkedAt: "2026-01-01T00:00:00Z",
    stack: null,
    snapshot: {
      state: "merged",
      title: "Released",
      headBranch: "feature",
      baseBranch: "main",
      delivery: "deployed",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-01-02T00:00:00Z",
    },
  };
  const links: ThreadPullRequestLink[] = [
    link,
    {
      ...link,
      number: 41,
      url: "https://github.com/example/repo/pull/41",
      snapshot: { ...link.snapshot!, state: "closed", delivery: "tracked" },
    },
  ];
  const open = vi.fn();
  await using screen = await render(
    <AppAtomRegistryProvider>
      <ThreadPullRequestBadgeControl
        render={<button type="button" />}
        environmentId={environmentId}
        projectId={null}
        pullRequests={links}
        badge={{ kind: "pull-request", others: 1, state: "closed" }}
        delivery={resolveThreadDelivery(links) ?? undefined}
        status={null}
        onOpenList={open}
        onOpenPullRequest={vi.fn()}
      />
    </AppAtomRegistryProvider>,
  );
  const button = screen.getByLabelText("Deployed #42");
  await expect.element(button).toHaveTextContent("42");
  await button.click();
  expect(open).toHaveBeenCalledOnce();
});

it("updates palette PR status from linked snapshots without a legacy link or branch PR", async () => {
  const link: ThreadPullRequestLink = {
    host: "github.com",
    repository: "example/repo",
    number: 7,
    url: "https://github.com/example/repo/pull/7",
    source: "manual",
    linkedAt: "2026-01-01T00:00:00Z",
    stack: null,
    snapshot: {
      state: "merged",
      title: "Linked change",
      headBranch: "deleted-branch",
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-01-03T00:00:00Z",
    },
  };
  const row = (pullRequest: ThreadPullRequestLink) => (
    <AppAtomRegistryProvider>
      <ThreadRowLeadingStatus
        thread={makeThreadFixture({
          environmentId,
          linkedPullRequest: null,
          branchPullRequest: null,
          pullRequests: [pullRequest],
        })}
      />
    </AppAtomRegistryProvider>
  );
  await using screen = await render(row(link));
  await expect.element(screen.getByLabelText("PR #7 - Merged: Linked change")).toBeVisible();
  await expect.element(screen.getByLabelText("PR #7, status pending")).not.toBeInTheDocument();

  await screen.rerender(row({ ...link, snapshot: null }));
  await expect.element(screen.getByLabelText("PR #7, status pending")).toBeVisible();
  await expect
    .element(screen.getByLabelText("PR #7 - Merged: Linked change"))
    .not.toBeInTheDocument();

  await screen.rerender(
    row({ ...link, snapshot: { ...link.snapshot!, state: "open", isDraft: true } }),
  );
  await expect.element(screen.getByLabelText("PR #7 - Draft: Linked change")).toBeVisible();
  await expect.element(screen.getByLabelText("PR #7, status pending")).not.toBeInTheDocument();
});
