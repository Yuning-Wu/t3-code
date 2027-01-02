import { createRouter, RouterHistory } from "@tanstack/react-router";

import { isGuestPage } from "./guestPage";
import { observeNavigationBlockers } from "./lib/navigationBlockers";
import { routeTree } from "./routeTree.gen";

export function getRouter(history: RouterHistory) {
  const startup = new AbortController();
  const router = createRouter({
    routeTree,
    history: observeNavigationBlockers(history),
    context: { startup },
    // A guest cannot open app pages, so preloading one only sends requests to the owner's server.
    defaultPreload: isGuestPage(history.location.pathname) ? false : "intent",
  });
  // The mounted route now owns its subscriptions, even if startup redirected.
  const stop = router.subscribe("onResolved", () => {
    stop();
    startup.abort();
  });
  return router;
}

export type AppRouter = ReturnType<typeof getRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
