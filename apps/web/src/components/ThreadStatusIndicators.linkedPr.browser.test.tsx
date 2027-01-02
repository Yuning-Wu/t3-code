import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { expect, it, vi } from "vite-plus/test";
import { page, commands } from "vite-plus/test/browser";
import "~/index.css";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { makeThreadFixture } from "../test-fixtures";
import { useSharedThreadPullRequestBadge } from "../state/pullRequests";
import { ThreadPullRequestBadgeControl, ThreadRowLeadingStatus } from "./ThreadStatusIndicators";

const environmentId = EnvironmentId.make("environment-test");

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProject: () => null,
  useServerConfigEnvironmentIds: () => new Set([environmentId]),
}));

const projectId = ProjectId.make("project-test");

function SidebarBadge({ links, open }: { links: ThreadPullRequestLink[]; open: () => void }) {
  const badge = useSharedThreadPullRequestBadge(environmentId, projectId, links);
  return (
    <ThreadPullRequestBadgeControl
      render={<button type="button" />}
      environmentId={environmentId}
      projectId={projectId}
      pullRequests={links}
      badge={badge}
      delivery={badge?.delivery ?? undefined}
      status={null}
      onOpenList={open}
      onOpenPullRequest={vi.fn()}
    />
  );
}

it("shows the release for a matching test, keeps the list accessible and resets on a new head", async () => {
  const link: ThreadPullRequestLink = {
    host: "github.com",
    repository: "example/repo",
    number: 4418,
    url: "https://github.com/example/repo/pull/4418",
    source: "manual",
    linkedAt: "2026-01-01T00:00:00Z",
    stack: null,
    snapshot: {
      state: "open",
      title: "Release",
      headRepositoryNameWithOwner: "example/repo",
      headSha: "a".repeat(40),
      headBranch: "feature",
      baseBranch: "main",
      releaseReady: true,
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-01-02T00:00:00Z",
    },
  };
  const tested: ThreadPullRequestLink = {
    ...link,
    number: 4426,
    url: "https://github.com/example/repo/pull/4426",
    snapshot: { ...link.snapshot!, state: "merged", baseBranch: "dev", releaseReady: false },
  };
  const open = vi.fn();
  const row = (...links: ThreadPullRequestLink[]) => (
    <AppAtomRegistryProvider>
      <SharedTooltipProvider>
        <SidebarBadge links={links} open={open} />
      </SharedTooltipProvider>
    </AppAtomRegistryProvider>
  );
  await using screen = await render(row(link, tested));
  const button = screen.getByLabelText("Awaiting release #4418");
  await expect.element(button).toHaveTextContent("4418");
  expect(button.element().querySelector(".text-warning-foreground")).not.toBeNull();
  await button.click();
  expect(open).toHaveBeenCalledOnce();

  const monitor = {
    ...link,
    repository: "example/monitor",
    url: "https://github.com/example/monitor/pull/91",
    number: 91,
  };
  await screen.rerender(
    row(monitor, tested, {
      ...link,
      snapshot: {
        ...link.snapshot!,
        releaseScope: {
          companions: [{ repository: monitor.repository, number: monitor.number }],
          services: [{ name: "Grafana", status: "pending" }],
          production: "pending",
          incomplete: false,
        },
      },
    }),
  );
  await expect.element(button).toHaveTextContent("4418 +2");
  await commands.resetPointer();
  await button.hover();
  await expect.element(page.getByText("Grafana", { exact: true })).toBeVisible();
  await expect.element(page.getByText("monitor #91", { exact: true })).toBeVisible();
  await button.click();
  expect(open).toHaveBeenCalledTimes(2);

  const released: ThreadPullRequestLink = {
    ...link,
    snapshot: { ...link.snapshot!, state: "merged", delivery: "deployed" },
  };
  await screen.rerender(row(released, tested));
  await expect.element(screen.getByLabelText("Deployed #4418")).toBeVisible();
  await screen.rerender(
    row(released, {
      ...tested,
      snapshot: { ...tested.snapshot!, headSha: "b".repeat(40) },
    }),
  );
  const blue = screen.getByLabelText("Ready for testing #4426");
  await expect.element(blue).toBeVisible();
  expect(blue.element().querySelector(".text-info-foreground")).not.toBeNull();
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
