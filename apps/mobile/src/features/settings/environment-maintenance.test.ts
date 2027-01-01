import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { closureApkUrl, findClosureUpdate } from "../app-store/closureUpdate";
import { canMaintainEnvironment, findEnvironmentUpdate } from "./environment-maintenance";

afterEach(() => vi.unstubAllGlobals());

describe("environment maintenance access", () => {
  it("requires a connected authenticated session with operate permission", () => {
    const session = {
      authenticated: true,
      auth: {
        policy: "remote-reachable" as const,
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "session",
      },
      scopes: [AuthOrchestrationOperateScope],
    };
    expect(canMaintainEnvironment(session, true)).toBe(true);
    expect(canMaintainEnvironment(session, false)).toBe(false);
    expect(canMaintainEnvironment({ ...session, authenticated: false }, true)).toBe(false);
    expect(canMaintainEnvironment({ ...session, scopes: [] }, true)).toBe(false);
    const { scopes: _, ...legacy } = session;
    expect(canMaintainEnvironment(legacy, true)).toBe(false);
    expect(canMaintainEnvironment(null, true)).toBe(false);
  });

  it.each([
    { permissions: ["environment:maintain"], expected: true },
    { permissions: ["providers:manage"], expected: false },
  ] as const)(
    "honors exact permissions over legacy scopes: $permissions",
    ({ permissions, expected }) => {
      expect(
        canMaintainEnvironment(
          {
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "session",
              serverUpdateScope: "environment:maintain",
            },
            scopes: ["orchestration:operate"],
            permissions,
          },
          true,
        ),
      ).toBe(expected);
    },
  );
});

describe("environment release checks", () => {
  const signal = new AbortController().signal;
  const feed = (...tags: ReadonlyArray<string>) =>
    new Response(
      `<feed><id>tag:github.com,2008:https://github.com/pingdotgg/t3code/releases</id>${tags
        .map((tag) => `<entry><id>tag:github.com,2008:Repository/1/${tag}</id></entry>`)
        .join("")}</feed>`,
    );

  it("keeps nightly and preview hosts on their channel without using the anonymous API quota", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "https://github.com/pingdotgg/t3code/releases.atom"
          ? feed(
              "desktop-preview",
              "v1.0.0-preview.20260924.3",
              "v1.0.0-nightly.20260924.2",
              "v1.0.0",
              "v1.0.0-nightly.20260923.1",
            )
          : new Response(null, { status: 403 }),
      ),
    );
    expect(await findEnvironmentUpdate("1.0.0-nightly.20260923.1", signal)).toBe(
      "1.0.0-nightly.20260924.2",
    );
    expect(await findEnvironmentUpdate("1.0.0-nightly.20260924.2", signal)).toBeNull();
    expect(await findEnvironmentUpdate("1.0.0-preview.20260923.1", signal)).toBe(
      "1.0.0-preview.20260924.3",
    );
    expect(await findEnvironmentUpdate("1.0.0-preview.20260925.1", signal)).toBeNull();
  });
});

it("only offers a newer stable Closure APK from the fork, even among unrelated releases", async () => {
  const release = (version: string) => ({
    tag_name: "closure-android-v" + version,
    draft: false,
    prerelease: false,
    assets: [{ state: "uploaded", browser_download_url: closureApkUrl(version) }],
  });
  const releases = [
    { ...release("8.0.0"), tag_name: "desktop-v8.0.0" },
    { ...release("7.0.0"), draft: true },
    { ...release("6.0.0"), prerelease: true },
    {
      ...release("5.0.0"),
      assets: [
        { state: "uploaded", browser_download_url: "https://example.com/Closure-5.0.0-arm64.apk" },
      ],
    },
    release("0.1.10"),
    release("0.1.9"),
  ];
  vi.stubGlobal("fetch", async () => Response.json(releases));
  expect(await findClosureUpdate("0.1.9")).toBe("0.1.10");
  expect(await findClosureUpdate("0.1.10")).toBeNull();
  expect(await findClosureUpdate("0.1.11")).toBeNull();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 403 }));
  await expect(findClosureUpdate("0.1.9")).rejects.toThrow();
});

it("unlocks Closure update checks even when Android ignores cancellation while reading releases", async () => {
  vi.useFakeTimers();
  try {
    const response = Response.json([]);
    const body = Promise.withResolvers<unknown>();
    vi.spyOn(response, "json").mockReturnValue(body.promise);
    const request = vi.fn<typeof fetch>().mockResolvedValue(response);
    vi.stubGlobal("fetch", request);

    const check = findClosureUpdate("0.1.4").then(
      () => "success",
      () => "failed",
    );
    await vi.advanceTimersByTimeAsync(12_000);
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(await Promise.race([check, Promise.resolve("pending")])).toBe("failed");
    body.resolve([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
