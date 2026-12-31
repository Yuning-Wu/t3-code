import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { WorkInboxSnapshot } from "@t3tools/contracts/server";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const unavailable: WorkInboxSnapshot = { unavailable: true, omitted: 0, items: [] };
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ result: WorkInboxSnapshot })),
);

export class WorkInbox extends Context.Service<
  WorkInbox,
  {
    readonly enabled: boolean;
    readonly assistantThreadId?: ThreadId;
    readonly snapshots: Stream.Stream<WorkInboxSnapshot>;
  }
>()("t3/workInbox") {}

export const assistantSettings = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const path = env.T3CODE_SWARM_SOCKET;
  const id = env.T3CODE_SWARM_ASSISTANT_THREAD;
  if (!path?.startsWith("/") || !id || !Schema.is(Schema.String.check(Schema.isUUID()))(id))
    return undefined;
  return { threadId: ThreadId.make(id) };
});

// Neither the path nor the operation comes from a client.
const read = Effect.fn("WorkInbox.read")(
  function* (path: string) {
    const socket = yield* NodeSocket.makeNet({ path, openTimeout: "1 second" });
    const reader = yield* socket.reader;
    const writer = yield* socket.writer;
    yield* writer.write('{"op":"work.inbox"}\n');
    const pieces: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      for (const chunk of yield* reader.pull) {
        const data = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        bytes += data.byteLength;
        if (bytes > 512 * 1024) return "";
        pieces.push(data);
        if (data.includes(10)) return Buffer.concat(pieces).toString("utf8");
      }
    }
  },
  Effect.scoped,
  Effect.timeout("3 seconds"),
  Effect.orElseSucceed(() => ""),
);

const make = Effect.gen(function* () {
  const path = (yield* HostProcess.Environment).T3CODE_SWARM_SOCKET;
  if (!path?.startsWith("/")) {
    return WorkInbox.of({ enabled: false, snapshots: Stream.empty });
  }
  const assistant = yield* assistantSettings;
  const snapshot = read(path).pipe(
    Effect.map((raw) => {
      const reply = decode(raw);
      if (reply._tag === "None") return unavailable;
      const { desk, ...inbox } = reply.value.result;
      if (!assistant) return inbox;
      if (desk?.threadId !== assistant.threadId) return { ...inbox, unavailable: true };
      return reply.value.result;
    }),
  );
  const snapshots = yield* Stream.fromEffectSchedule(snapshot, Schedule.spaced("30 seconds")).pipe(
    Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    Stream.share({ capacity: 1, strategy: "sliding", replay: 1 }),
  );
  return WorkInbox.of({
    enabled: true,
    snapshots,
    ...(assistant && { assistantThreadId: assistant.threadId }),
  });
});

export const layer = Layer.effect(WorkInbox, make);
