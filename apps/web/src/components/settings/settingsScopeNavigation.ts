import { redirect, type ParsedLocation, type SearchMiddleware } from "@tanstack/react-router";

import { trackRequiredChunkLoad } from "../../lib/chunkReloadGuard";
import { validateSettingsScopeSearch, type SettingsScopeSearch } from "./settingsScope";
import type { SettingsPath } from "./settingsSearch";

export function validateSettingsRouteSearch(raw: Record<string, unknown>) {
  const scope = validateSettingsScopeSearch(raw);
  if (
    typeof raw.environmentId === "string" &&
    raw.environmentId.trim().length > 0 &&
    scope.machine === undefined &&
    scope.project === undefined
  ) {
    return { ...scope, machine: raw.environmentId };
  }
  return scope;
}

const SCOPE_KEYS = [
  "project",
  "machine",
  "checkout",
] as const satisfies readonly (keyof SettingsScopeSearch)[];
const TARGET_INPUT_KEYS = [...SCOPE_KEYS, "environmentId"];

export const retainSettingsScope: SearchMiddleware<SettingsScopeSearch> = ({ search, next }) => {
  const result = next(search);
  if (TARGET_INPUT_KEYS.some((key) => Object.hasOwn(result, key))) return result;
  const previousScope = Object.fromEntries(
    SCOPE_KEYS.filter((key) => search[key] !== undefined).map((key) => [key, search[key]]),
  );
  return { ...previousScope, ...result };
};

const RENAMED_SETTINGS_PATHS: ReadonlyMap<string, SettingsPath> = new Map([
  ["/settings/integrations", "/settings/browser"],
  ["/settings/storage", "/settings/maintenance"],
  ["/settings/beta", "/settings/labs"],
]);
const SPLIT_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/appearance",
  "/settings/source-control",
  "/settings/connections",
  "/settings/labs",
  ...RENAMED_SETTINGS_PATHS.keys(),
]);
// Section anchors that moved but are not search results themselves.
const MOVED_SECTION_ANCHORS: ReadonlyMap<string, SettingsPath> = new Map([
  ["authorized-clients", "/settings/access"],
  ["text-generation", "/settings/threads"],
  ["about", "/settings/about"],
]);

export async function redirectSettingsEntry({
  location,
  abortController,
}: {
  location: ParsedLocation;
  abortController: AbortController;
}) {
  const pathname = location.pathname.replace(/\/+$/, "");
  if (pathname === "/settings") {
    throw redirect({ to: "/settings/general", hash: true, replace: true });
  }
  if (!SPLIT_SETTINGS_PATHS.has(pathname)) return;

  // Only old links with an anchor need the search index. This route guard is
  // imported by the app entry even when the user never opens settings.
  let anchored: SettingsPath | undefined;
  if (location.hash) {
    const { findSettingsSearchTarget } = await trackRequiredChunkLoad(
      () => import("./settingsSearch"),
    );
    if (abortController.signal.aborted) return;
    anchored = findSettingsSearchTarget(location.hash)?.to;
  }
  const moved =
    anchored ?? MOVED_SECTION_ANCHORS.get(location.hash) ?? RENAMED_SETTINGS_PATHS.get(pathname);
  if (moved && moved !== pathname) {
    throw redirect({ to: moved, search: true, hash: true, replace: true });
  }
}
