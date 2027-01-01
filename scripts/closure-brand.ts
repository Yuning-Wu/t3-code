// Only for a disposable release checkout. Never rewrite a user's data, config, or installed app.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodeModule from "node:module";

const target = process.argv[2];
if (process.env.CLOSURE_STAGING !== "1" || (target !== "desktop" && target !== "mobile")) {
  throw new Error(
    "Run closure-brand.ts desktop|mobile only in a disposable CLOSURE_STAGING=1 checkout.",
  );
}
const apps = target === "desktop" ? ["web", "desktop"] : ["mobile", "mobile-nitro"];
const roots = [...apps.map((app) => "apps/" + app), "packages/client-runtime", "packages/shared"];

// Scope the replacement to shipped copy. The old executable, protocol identifiers, upstream
// credits and CLI ownership markers belong to existing installations, not to the new brand.
function brand(text: string) {
  return text
    .replaceAll("T3 Code", (match, index: number) => {
      if (
        text.startsWith("T3 Code.exe", index) ||
        text.startsWith("T3 Code.app", index) ||
        text.slice(Math.max(0, index - 20), index).endsWith("fork of ")
      )
        return match;
      return "Closure";
    })
    .replaceAll("T3 Connect", "Remote access");
}

const catalogJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decode = Schema.decodeEffect(catalogJson);
const encode = Schema.encodeEffect(catalogJson);
const content = Schema.fromJsonString(Schema.Unknown);

const stage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { hashContent } = NodeModule.createRequire(
    path.resolve("packages/client-runtime/package.json"),
  )("gt-i18n/internal") as {
    hashContent: (source: unknown, options: { $format: string }) => string;
  };

  // GT hashes the English source, including JSX slots. Keep all locales under the new keys
  // rather than falling back to English wherever the product name appears.
  for (const app of apps) {
    const dir = path.join("apps", app, "src/i18n/translations");
    if (!(yield* fs.exists(path.join(dir, "en.json")))) continue;
    const catalog = yield* decode(yield* fs.readFileString(path.join(dir, "en.json")));
    const keys = new Map<string, string>();
    for (const [key, source] of Object.entries(catalog)) {
      const json = yield* Schema.encodeEffect(content)(source);
      if (brand(json) === json) continue;
      const format = ["MESSAGE_TREE", "JSX", "STRING"].find(
        ($format) => hashContent(source, { $format }) === key,
      );
      if (!format) return yield* Effect.die("Unknown GT key in " + app + ": " + key);
      keys.set(
        key,
        hashContent(yield* Schema.decodeEffect(content)(brand(json)), { $format: format }),
      );
    }
    for (const file of yield* fs.readDirectory(dir)) {
      if (!file.endsWith(".json")) continue;
      const name = path.join(dir, file);
      const original = yield* decode(yield* fs.readFileString(name));
      const translated: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(original)) {
        const next = keys.get(key);
        if (next === undefined) {
          translated[key] = value;
          continue;
        }
        const json = yield* Schema.encodeEffect(content)(value);
        translated[next] = yield* Schema.decodeEffect(content)(brand(json));
      }
      yield* fs.writeFileString(name, yield* encode(translated));
    }
  }

  for (const root of roots) {
    const dir = path.join(root, "src");
    for (const file of yield* fs.readDirectory(dir, { recursive: true })) {
      if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
      if (
        file.includes(".test.") ||
        file.endsWith("DesktopCliShim.ts") ||
        file.endsWith("DesktopLinuxUrlHandler.ts") ||
        file.endsWith("DesktopUserData.ts") ||
        file.endsWith("DesktopLegacyLocalStorage.ts") ||
        file.endsWith("personalDesktopUpdate.ts") ||
        file.endsWith("SettingsAboutRouteScreen.tsx")
      )
        continue;
      const name = path.join(dir, file);
      const input = yield* fs.readFileString(name);
      const output = brand(input);
      if (output !== input) yield* fs.writeFileString(name, output);
    }
  }
});
if (import.meta.main) stage.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
