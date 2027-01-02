import { expect, it, vi } from "vite-plus/test";

const router = vi.hoisted(() => ({
  load: vi.fn(async () => {}),
  options: { context: { startup: new AbortController() } },
  routesById: { "/_chat": {}, "/_chat/$environmentId/$threadId": {} },
  state: { location: { pathname: "/" } },
  getMatchedRoutes: vi.fn(() => ({ matchedRoutes: [] as object[] })),
  loadRouteChunk: vi.fn(async () => {}),
}));
vi.mock("./appInit", () => ({
  startAppServices: () => {
    // Simulate auth taking a one-use credential before a route preload runs.
    window.location.hash = "";
    window.location.search = "";
    return router;
  },
}));
vi.mock("./AppRoot", () => ({ AppRoot: () => null }));
vi.mock("./i18n/runtime", () => ({ whenLocaleReady: async () => {} }));
vi.mock("./lib/bootError", () => ({ showBootError: vi.fn() }));
vi.mock("react-dom/client", () => ({ default: { createRoot: () => ({ render: () => {} }) } }));

// Boots the entry in a fresh page that shares the tab's sessionStorage, as a reload does.
async function bootThenFailLazyChunk(sessionStorage: Map<string, string>, url = "/") {
  vi.resetModules();
  router.options.context.startup = new AbortController();
  router.loadRouteChunk.mockClear();
  const { pathname, hash, search } = new URL(url, "https://example.test");
  router.state.location.pathname = pathname;
  const reload = vi.fn().mockName("location.reload");
  const page = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key: string) => sessionStorage.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStorage.set(key, value),
      removeItem: (key: string) => sessionStorage.delete(key),
    },
    location: { reload, pathname, hash, search },
  });
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { getElementById: () => ({}) });
  try {
    const { boot } = await import("./bootstrap");
    await boot;
    page.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    return reload;
  } finally {
    vi.unstubAllGlobals();
  }
}

it.each([
  ["/server/thread", true, true],
  ["/server/thread#token=pairing", true, false],
  ["/server/thread?token=pairing", true, false],
  ["/guest", false, false],
  ["/pair", false, false],
])("limits web chat preloading for %s", async (url, thread, preload) => {
  router.getMatchedRoutes.mockReturnValue({
    matchedRoutes: thread ? Object.values(router.routesById) : [],
  });
  await bootThenFailLazyChunk(new Map(), url);
  expect(router.loadRouteChunk).toHaveBeenCalledTimes(preload ? 1 : 0);
  if (preload) expect(router.loadRouteChunk).toHaveBeenCalledWith(router.routesById["/_chat"]);
});

it("releases startup subscriptions even if boot fails before React mounts", async () => {
  router.load.mockRejectedValueOnce(new Error("startup failed"));
  await bootThenFailLazyChunk(new Map());
  expect(router.options.context.startup.signal.aborted).toBe(true);
});

it("reloads only once when a lazy chunk fails after every boot", async () => {
  const sessionStorage = new Map<string, string>();

  expect(await bootThenFailLazyChunk(sessionStorage)).toHaveBeenCalledTimes(1);
  expect(await bootThenFailLazyChunk(sessionStorage)).not.toHaveBeenCalled();
});
