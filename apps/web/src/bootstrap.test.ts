import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ showBootError: vi.fn().mockName("showBootError") }));

vi.mock("./lib/bootError", () => ({ showBootError: mocks.showBootError }));

// Mirrors Vite's build preload helper when main's CSS or JS chunk fails to load.
vi.mock("./main", () => {
  const error = new TypeError("Failed to fetch dynamically imported module: /assets/main.js");
  const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), {
    payload: error,
  });
  window.dispatchEvent(event);
  throw error;
});

function createStorageStub(initial: Record<string, string> = {}): Storage {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

async function bootWithFailingMainChunk(
  storage: Storage,
  url = "https://local.test/",
  desktop = false,
) {
  vi.resetModules();
  mocks.showBootError.mockClear();
  const reload = vi.fn().mockName("location.reload");
  const append = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({}), head: { append } });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      sessionStorage: storage,
      location: Object.assign(new URL(url), { reload }),
      desktopBridge: desktop ? {} : undefined,
    }),
  );
  try {
    const { boot } = await import("./bootstrap");
    await boot;
    return { reload, showBootError: mocks.showBootError, append };
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}

describe("bootstrap", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_HTTP_URL", "");
    vi.stubEnv("VITE_WS_URL", "");
    vi.stubEnv("VITE_HOSTED_APP_CHANNEL", "");
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://hosted.test");
  });

  it("preloads the cookie session before main loads on a direct thread link", async () => {
    const { append } = await bootWithFailingMainChunk(
      createStorageStub(),
      "http://localhost:3773/env/thread",
    );
    expect(append).toHaveBeenCalledExactlyOnceWith({
      rel: "preload",
      as: "fetch",
      crossOrigin: "anonymous",
      href: "http://localhost:3773/api/auth/session",
    });
  });

  it.each([
    "https://local.test/guest",
    "https://local.test/guest/",
    "https://local.test/%67uest",
    "https://local.test//guest",
    "https://local.test/pair",
    "https://local.test/?token=pairing",
    "https://local.test/#token=pairing",
    "https://hosted.test/env/thread",
    "file:///desktop/index.html",
  ])("skips speculative authentication at %s", async (url) => {
    const { append } = await bootWithFailingMainChunk(createStorageStub(), url);
    expect(append).not.toHaveBeenCalled();
  });

  it("leaves desktop bearer authentication to the bridge", async () => {
    const { append } = await bootWithFailingMainChunk(
      createStorageStub(),
      "http://localhost/",
      true,
    );
    expect(append).not.toHaveBeenCalled();
  });

  it.each(["VITE_HTTP_URL", "VITE_WS_URL", "VITE_HOSTED_APP_CHANNEL"])(
    "skips preloading with %s",
    async (key) => {
      vi.stubEnv(key, key === "VITE_HOSTED_APP_CHANNEL" ? "nightly" : "https://remote.test");
      const { append } = await bootWithFailingMainChunk(createStorageStub());
      expect(append).not.toHaveBeenCalled();
    },
  );

  it("reloads once instead of showing the boot error when the main chunk fails to load", async () => {
    const { reload, showBootError } = await bootWithFailingMainChunk(createStorageStub());

    expect(reload).toHaveBeenCalledTimes(1);
    expect(showBootError).not.toHaveBeenCalled();
  });

  it("shows the boot error when the main chunk fails again after the reload", async () => {
    const { reload, showBootError } = await bootWithFailingMainChunk(
      createStorageStub({ "t3code:chunk-load-reloaded": import.meta.env.APP_VERSION }),
    );

    expect(reload).not.toHaveBeenCalled();
    expect(showBootError).toHaveBeenCalledTimes(1);
  });
});
