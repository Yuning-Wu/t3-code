import type { ReleaseScope, ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import type { ProviderReleaseEvidence } from "@t3tools/source-control-core/server/PullRequestProvider";
import { companionReleaseStatus } from "@t3tools/shared/threadPullRequests";

type ServiceName = ReleaseScope["services"][number]["name"];

function servicesOf(paths: ReadonlyArray<string>) {
  const names = new Set<ServiceName>();
  for (const path of paths) {
    if (
      /(?:^|\/)(?:docs?|__tests__|tests?|examples?|fixtures?)\/|\.(?:test|spec)\.|\.mdx?$/i.test(
        path,
      )
    )
      continue;
    if (
      /(?:^|\/)grafana\/(?:[^/]+\/)*[^/]+\.json$|(?:^|\/)monitoring\/[^/]*dashboard\.json$/i.test(
        path,
      )
    )
      names.add("Grafana");
    if (
      /(?:^|\/)prometheus\/.+\.ya?ml$|(?:^|\/)monitoring\/prometheus[-.][^/]*\.ya?ml$/i.test(path)
    )
      names.add("Prometheus");
    if (/^backend\/.*migrations\/(?:sql\/)?[^/]+\.sql$/i.test(path)) names.add("SQL");
    if (
      /^backend\/app\/services\/generation_(?:task_runner|queue_service|scheduling|worker)\.py$/.test(
        path,
      )
    )
      names.add("Generation");
    if (/^frontend\/src\//.test(path)) names.add("Web");
  }
  return [...names].sort();
}

// The provider only returns deployments of the actual merge commit, newest first.
// A later failed or pending attempt must not inherit a previous success.
function statusOf(
  evidence: ProviderReleaseEvidence,
  service?: ServiceName,
): ReleaseScope["production"] {
  const target = service?.toLowerCase();
  const latest = evidence.deployments.find(({ environment }) => {
    const parts = environment
      .trim()
      .toLowerCase()
      .split(/[ /:_-]+/);
    if (parts.length === 1) return !target && (parts[0] === "production" || parts[0] === "prod");
    return (
      parts.length === 2 &&
      !!target &&
      (parts.includes("production") || parts.includes("prod")) &&
      (parts.includes(target) || (target === "web" && parts.includes("frontend")))
    );
  });
  if (latest?.state === "ACTIVE" || latest?.state === "SUCCESS") return "deployed";
  if (latest?.state === "ERROR" || latest?.state === "FAILURE") return "failed";
  return "pending";
}

export function releaseScopeOf(
  evidence: ProviderReleaseEvidence,
  primary: ThreadPullRequestLink,
  linked: ReadonlyArray<ThreadPullRequestLink>,
): ReleaseScope {
  // Intersect canonical references with links already visible to the project. Never follow a URL from prose.
  const urls = new Set(
    Array.from(
      evidence.body.matchAll(/https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/\d+(?![\w-])/gi),
      (m) => m[0].toLowerCase(),
    ),
  );
  const companions = new Map<string, ReleaseScope["companions"][number]>();
  for (const other of linked) {
    if (
      other.host !== primary.host ||
      other.stack ||
      other.source === "stack" ||
      other.repository.toLowerCase() === primary.repository.toLowerCase()
    )
      continue;
    const url = `https://${other.host}/${other.repository}/pull/${other.number}`.toLowerCase();
    if (urls.has(url))
      companions.set(url, {
        repository: other.repository,
        number: other.number,
        status: companionReleaseStatus(other.snapshot),
      });
  }
  return {
    services: servicesOf(evidence.paths).map((name) => ({
      name,
      status: statusOf(evidence, name),
    })),
    companions: [...companions.values()],
    production: statusOf(evidence),
    incomplete: evidence.truncated,
  };
}
