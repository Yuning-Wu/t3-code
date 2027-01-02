import { OrchestrationV2ThreadShellJson } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { makeJsonRowReader } from "./jsonRowReader.ts";
import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
} from "./orchestrationCache.ts";

const decodeEnvelope = Schema.decodeUnknownEffect(
  StoredOrchestrationShellSnapshot.mapFields((fields) => ({
    ...fields,
    schemaVersion: Schema.Literals([4, ORCHESTRATION_CACHE_SCHEMA_VERSION]),
    snapshot: fields.snapshot.mapFields((snapshotFields) => ({
      ...snapshotFields,
      threads: Schema.Array(Schema.Unknown),
      archivedThreads: Schema.Array(Schema.Unknown),
    })),
  })),
);
const decodeRow = Schema.decodeUnknownEffect(OrchestrationV2ThreadShellJson);

const { modelSelection, group, tags, opens, pendingBackgroundTasks, providerInstanceHistory } =
  OrchestrationV2ThreadShellJson.fields;
// Common fields that only their own codec can read.
const fieldDecoders = Object.entries({
  modelSelection: Schema.decodeUnknownOption(modelSelection),
  group: Schema.decodeUnknownOption(group),
  tags: Schema.decodeUnknownOption(tags),
  opens: Schema.decodeUnknownOption(opens),
  pendingBackgroundTasks: Schema.decodeUnknownOption(pendingBackgroundTasks),
  providerInstanceHistory: Schema.decodeUnknownOption(providerInstanceHistory),
});

/** Rows mostly repeat these values, so each distinct one is decoded once per cache read. */
function memoize(decode: (value: unknown) => Option.Option<unknown>) {
  const decoded = new Map<string, unknown>();
  return (value: unknown) => {
    const key = JSON.stringify(value);
    if (!decoded.has(key)) decoded.set(key, Option.getOrUndefined(decode(value)));
    return decoded.get(key);
  };
}

/**
 * Decodes a parsed stored shell exactly like `StoredOrchestrationShellSnapshot`, but runs the row
 * codec only for rows that are not in the form this app encodes.
 */
export const decodeStoredShellRows = Effect.fnUntraced(function* (parsed: unknown) {
  const { schemaVersion, origin, ...envelope } = yield* decodeEnvelope(parsed);
  const readRow = makeJsonRowReader(
    OrchestrationV2ThreadShellJson,
    Object.fromEntries(fieldDecoders.map(([name, decode]) => [name, memoize(decode)])),
  );
  const decodeRows = Effect.fnUntraced(function* (rows: ReadonlyArray<unknown>) {
    const decoded: Array<OrchestrationV2ThreadShellJson> = [];
    for (const row of rows) decoded.push(readRow(row) ?? (yield* decodeRow(row)));
    return decoded;
  });
  const threads = yield* decodeRows(envelope.snapshot.threads);
  const archivedThreads = yield* decodeRows(envelope.snapshot.archivedThreads);
  return {
    ...envelope,
    schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
    ...(schemaVersion === ORCHESTRATION_CACHE_SCHEMA_VERSION && origin !== undefined
      ? { origin }
      : {}),
    snapshot: { ...envelope.snapshot, threads, archivedThreads },
  };
});
