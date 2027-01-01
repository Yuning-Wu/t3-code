import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({
    APP_VARIANT: process.env.APP_VARIANT,
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: "public-test-id",
    EXPO_PUBLIC_CLERK_JWT_TEMPLATE: "test-template",
    EXPO_PUBLIC_OTLP_TRACES_DATASET: "ignored",
    ...(process.env.CLOSURE_ANDROID_GOOGLE_SERVICES_FILE
      ? { CLOSURE_ANDROID_GOOGLE_SERVICES_FILE: process.env.CLOSURE_ANDROID_GOOGLE_SERVICES_FILE }
      : {}),
    T3CODE_ANDROID_GOOGLE_SERVICES_FILE: "./services.json",
    T3CODE_RELAY_URL: "https://relay.example.com",
    CLOSURE_ANDROID_VERSION_CODE: process.env.CLOSURE_ANDROID_VERSION_CODE,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, production, or closure.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it("keeps Connect without inheriting upstream app services in the standalone APK", async () => {
  vi.stubEnv("CLOSURE_ANDROID_VERSION_CODE", "42");
  const config = await loadConfig("closure");
  expect(config).toMatchObject({
    name: "Closure",
    scheme: "closure",
    platforms: ["android"],
    android: { package: "com.yuningwu.closure", versionCode: 42, intentFilters: [] },
    updates: { enabled: false },
  });
  expect(config.owner).toBeUndefined();
  expect(config.updates?.url).toBeUndefined();
  expect(config.android?.googleServicesFile).toBeUndefined();
  expect(config.extra).toEqual({
    appVariant: "closure",
    clerk: { publishableKey: "public-test-id", jwtTemplate: "test-template" },
    relay: { url: "https://relay.example.com" },
    androidPushConfigured: false,
  });
  expect(config.android?.adaptiveIcon?.foregroundImage).toBe("../../assets/yo-workbench.png");
  vi.stubEnv("CLOSURE_ANDROID_GOOGLE_SERVICES_FILE", "./closure-services.json");
  const withPush = await loadConfig("closure");
  expect(withPush.android?.googleServicesFile).toBe("./closure-services.json");
  expect(withPush.extra?.androidPushConfigured).toBe(true);
  vi.stubEnv("CLOSURE_ANDROID_VERSION_CODE", "0");
  await expect(loadConfig("closure")).rejects.toThrow("Invalid Closure Android version");
});
