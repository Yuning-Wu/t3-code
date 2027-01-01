import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";

const repo = "Yuning-Wu/t3-code";
const tagPrefix = "closure-android-v";
export const closureReleases = `https://github.com/${repo}/releases`;
export const closureApkUrl = (version: string) =>
  `${closureReleases}/download/${tagPrefix}${version}/Closure-${version}-arm64.apk`;

const decodeReleases = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      tag_name: Schema.String,
      draft: Schema.Boolean,
      prerelease: Schema.Boolean,
      assets: Schema.Array(
        Schema.Struct({ browser_download_url: Schema.String, state: Schema.String }),
      ),
    }),
  ),
);

async function loadReleases(request: typeof fetch, signal: AbortSignal) {
  const response = await request(`https://api.github.com/repos/${repo}/releases`, {
    signal,
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error("Could not load Closure releases");
  return decodeReleases(await response.json());
}

// Other targets may publish to this repo. Don't follow arbitrary asset URLs or a desktop "latest".
export async function findClosureUpdate(
  current: string,
  request: typeof fetch = fetch,
): Promise<string | null> {
  const controller = new AbortController();
  // Android may not settle a stale request on abort. Bound the shared check, including body reads.
  const deadline = Promise.withResolvers<never>();
  const timeout = setTimeout(() => {
    deadline.reject(new Error("Closure update check timed out"));
    controller.abort();
  }, 12_000);
  try {
    const releases = await Promise.race([
      loadReleases(request, controller.signal),
      deadline.promise,
    ]);
    let latest: string | null = null;
    for (const release of releases) {
      if (release.draft || release.prerelease || !release.tag_name.startsWith(tagPrefix)) continue;
      const version = release.tag_name.slice(tagPrefix.length);
      const parts = parseSemver(version);
      if (!parts || version !== `${parts.major}.${parts.minor}.${parts.patch}`) continue;
      if (
        !release.assets.some(
          (asset) =>
            asset.state === "uploaded" && asset.browser_download_url === closureApkUrl(version),
        )
      )
        continue;
      if (!latest || compareSemverVersions(version, latest) > 0) latest = version;
    }
    if (!latest) throw new Error("Missing Closure release");
    return compareSemverVersions(latest, current) > 0 ? latest : null;
  } finally {
    clearTimeout(timeout);
  }
}
