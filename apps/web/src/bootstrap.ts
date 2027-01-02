import { isGuestPage } from "./guestPage";
import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";

import { hasConfiguredBackend, isHostedStaticApp } from "./hostedApp";

handleChunkLoadErrors();

// Safari has no Symbol.dispose, so a lowered `using` finds no disposer there and throws.
for (const name of ["dispose", "asyncDispose"] as const) {
  if (!(name in Symbol)) {
    Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`) });
  }
}

// Let the browser overlap the same-origin session GET with evaluating main.
// The router still owns authentication, retries and pairing.
function preloadBrowserSession() {
  const { protocol, pathname, search, hash } = window.location;
  if (
    (protocol !== "https:" && protocol !== "http:") ||
    window.desktopBridge !== undefined ||
    search ||
    hash ||
    isGuestPage(pathname) ||
    pathname === "/pair" ||
    pathname === "/pair/" ||
    hasConfiguredBackend() ||
    isHostedStaticApp()
  ) {
    return;
  }
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "fetch";
  // Match the first fetch's same-origin credentials, not the later permission refresh.
  link.crossOrigin = "anonymous";
  link.href = new URL("/api/auth/session", window.location.origin).href;
  document.head.append(link);
}

preloadBrowserSession();

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = import("./main")
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
