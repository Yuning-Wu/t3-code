// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verify the wire assertion against a throwaway RSA key independently of the signer.
import * as NodeCrypto from "node:crypto";
import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { makeClosureFcm } from "./closureFcm.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const environmentId = EnvironmentId.make("host");
const threadId = ThreadId.make("thread/1");
const registration = {
  deviceId: "phone",
  userHash: "a".repeat(64),
  pushToken: "test-device-token",
  notifyOnApproval: true,
  notifyOnInput: true,
  notifyOnCompletion: true,
  notifyOnFailure: false,
};
const state = {
  threadId,
  environmentId,
  phase: "completed",
  projectTitle: "private project",
  threadTitle: "private thread",
  modelTitle: "private model",
  headline: "private headline",
  detail: "private message",
  deepLink: "/?private",
  updatedAt: "2026-12-01T00:00:01.000Z",
} satisfies RelayAgentActivityState;
const publication = { environmentId, threadId, registration, state };

const testLayer = ServerSecretStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "closure-fcm-test-" })),
  Layer.provideMerge(Layer.merge(NodePlatformCrypto.layer, NodeServices.layer)),
);

const sender = Effect.fnUntraced(function* (
  requests: HttpClientRequest.HttpClientRequest[],
  account?: string,
) {
  const client = HttpClient.make((request) => {
    requests.push(request);
    const reply =
      request.url === "https://oauth2.googleapis.com/token"
        ? Response.json({ access_token: "test-token", expires_in: 3600 })
        : Response.json({}, { status: requests.length === 3 ? 401 : 200 });
    return Effect.succeed(HttpClientResponse.fromWeb(request, reply));
  });
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  if (account) yield* secrets.set("closure-fcm-service-account", new TextEncoder().encode(account));
  return yield* makeClosureFcm.pipe(Effect.provideService(HttpClient.HttpClient, client));
});

function payload(request: HttpClientRequest.HttpClientRequest) {
  if (request.body._tag !== "Uint8Array") throw new Error("Expected encoded request");
  return new TextDecoder().decode(request.body.body);
}

it.effect("never contacts Google when the host has no service account", () =>
  Effect.gen(function* () {
    const requests: HttpClientRequest.HttpClientRequest[] = [];
    yield* TestClock.setTime(Date.parse(state.updatedAt));
    const send = yield* sender(requests);
    yield* send(publication);
    expect(requests.length).toBe(0);
  }).pipe(Effect.provide(testLayer)),
);

it.effect(
  "sends fresh opted-in alerts once per device without disclosing conversation content",
  () =>
    Effect.gen(function* () {
      const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" },
      });
      const requests: HttpClientRequest.HttpClientRequest[] = [];
      yield* TestClock.setTime(Date.parse(state.updatedAt));
      const send = yield* sender(
        requests,
        encode({
          private_key: privateKey,
          project_id: "closure-test",
          client_email: "test@example.invalid",
          token_uri: "https://unexpected.invalid",
        }),
      );
      yield* send({ ...publication, state: { ...state, updatedAt: "2026-12-01T00:00:00.000Z" } });
      yield* send({ ...publication, state: { ...state, phase: "running" } });
      yield* send({ ...publication, state: { ...state, phase: "failed" } });
      expect(requests.length).toBe(0);

      yield* Effect.all([send(publication), send(publication)], { concurrency: "unbounded" });
      yield* send({ ...publication, registration: { ...registration, deviceId: "tablet" } });
      yield* send({ ...publication, state: { ...state, phase: "waiting_for_approval" } });
      const oauth = "https://oauth2.googleapis.com/token";
      const push = "https://fcm.googleapis.com/v1/projects/closure-test/messages:send";
      expect(requests.map((r) => r.url)).toEqual([oauth, push, push, oauth, push]);
      const assertion = new URLSearchParams(payload(requests[0]!)).get("assertion")!;
      const [header, claims, signature] = assertion.split(".");
      expect(
        NodeCrypto.verify(
          "RSA-SHA256",
          Buffer.from(`${header}.${claims}`),
          publicKey,
          Buffer.from(signature!, "base64url"),
        ),
      ).toBe(true);
      expect(decode(Buffer.from(claims!, "base64url").toString())).toMatchObject({
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: oauth,
        iss: "test@example.invalid",
      });
      expect(requests[1]!.headers.authorization).toBe("Bearer test-token");
      expect(decode(payload(requests[1]!))).toEqual({
        message: {
          token: registration.pushToken,
          android: {
            priority: "HIGH",
            ttl: "300s",
            restricted_package_name: "com.yuningwu.closure",
          },
          data: {
            t3_kind: "agent_activity",
            device_id: registration.deviceId,
            user_hash: registration.userHash,
            alert_path: "/threads/host/thread%2F1",
            alert_title: "Closure",
            alert_body: "任务已完成",
            alert_group: '["host","thread/1"]',
            alert_id: expect.any(String),
            updated_at: String(Date.parse(state.updatedAt)),
          },
        },
      });
    }).pipe(Effect.provide(testLayer)),
);
