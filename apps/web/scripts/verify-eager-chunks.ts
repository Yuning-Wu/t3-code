#!/usr/bin/env node
// Fails when the app's startup chunk graph grows past a budget. Every page downloads these chunks
// before it renders, and Rolldown can silently scatter the main bundle into many of them.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";

// The bootstrap must install its error handler before the app loads. The main entry alone
// misses the large fan-out that can happen when a chat route loads after authentication.
const startupBudgets = [
  ["index.html", 2],
  ["src/main.tsx", 24],
  ["src/routes/_chat.tsx?tsr-split=component", 32],
] as const;

const Manifest = Schema.Record(
  Schema.String,
  Schema.Struct({
    file: Schema.String,
    imports: Schema.optional(Schema.Array(Schema.String)),
  }),
);
type Manifest = typeof Manifest.Type;
const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(Manifest));

export class ManifestReadError extends Schema.TaggedError<ManifestReadError>()(
  "ManifestReadError",
  { manifestPath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `No build manifest at ${this.manifestPath}. Run the web build first.`;
  }
}

export class MissingManifestEntryError extends Schema.TaggedError<MissingManifestEntryError>()(
  "MissingManifestEntryError",
  { entryKey: Schema.String },
) {
  override get message(): string {
    return `The build manifest has no entry for ${this.entryKey}.`;
  }
}

export class EagerChunkBudgetError extends Schema.TaggedError<EagerChunkBudgetError>()(
  "EagerChunkBudgetError",
  { entry: Schema.String, files: Schema.Array(Schema.String), budget: Schema.Number },
) {
  override get message(): string {
    return [
      `${this.entry} loads ${this.files.length} chunks, over the budget of ${this.budget}:`,
      ...this.files.map((file) => `  ${file}`),
      "",
      "A common cause is an import() in a module that a second entry (epub-preview.html) also",
      "bundles: Rolldown then moves the main bundle's modules into shared chunks. Compare these",
      "chunks with main's build and move the import() into code only the main app reaches.",
    ].join("\n");
  }
}

export const eagerChunkFiles = Effect.fn("verifyEagerChunks.eagerChunkFiles")(function* (
  manifest: Manifest,
  entry: string,
) {
  const eager = new Set<string>();
  const pending = [entry];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (eager.has(key)) continue;
    const chunk = manifest[key];
    if (chunk === undefined) {
      return yield* new MissingManifestEntryError({ entryKey: key });
    }
    eager.add(key);
    pending.push(...(chunk.imports ?? []));
  }
  return [...eager].map((key) => manifest[key]!.file).toSorted();
});

export const verifyEagerChunks = Effect.fn("verifyEagerChunks")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifestPath = yield* path.fromFileUrl(
    new URL("../dist/.vite/manifest.json", import.meta.url),
  );
  const raw = yield* fs
    .readFileString(manifestPath)
    .pipe(Effect.mapError((cause) => new ManifestReadError({ manifestPath, cause })));
  const manifest = yield* decodeManifest(raw);
  for (const [entry, budget] of startupBudgets) {
    const files = yield* eagerChunkFiles(manifest, entry);
    yield* Console.log(`${entry} loads ${files.length} chunks (budget ${budget}).`);
    if (files.length > budget) {
      return yield* new EagerChunkBudgetError({ entry, files, budget });
    }
  }
});

const command = Command.make("verify-eager-chunks", {}, () => verifyEagerChunks());

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
