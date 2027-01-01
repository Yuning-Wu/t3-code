import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ClosurePushRegistration } from "@t3tools/contracts/environmentConnectHttp";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import { hashTelemetryId, isTelemetryIdHash } from "@t3tools/shared/telemetryId";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Signature from "effect/crypto/Signature";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Jwk from "effect/jose/Jwk";
import * as Jwt from "effect/jose/Jwt";

import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const tuple = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const ServiceAccount = Schema.Struct({
  client_email: Schema.NonEmptyString,
  project_id: Schema.NonEmptyString,
  private_key: Schema.RedactedFromValue(Schema.NonEmptyString),
});
const decodeAccount = Schema.decodeUnknownOption(Schema.fromJsonString(ServiceAccount));
const Claims = Schema.Struct({
  iss: Schema.String,
  scope: Schema.String,
  aud: Schema.String,
  iat: Schema.Int,
  exp: Schema.Int,
});
const readToken = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    access_token: Schema.RedactedFromValue(Schema.NonEmptyString),
    expires_in: Schema.Int,
  }),
);

interface Publish {
  readonly registration: ClosurePushRegistration;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly state: RelayAgentActivityState | null;
}

function alertBody(phase: RelayAgentActivityState["phase"], device: ClosurePushRegistration) {
  switch (phase) {
    case "waiting_for_approval":
      return device.notifyOnApproval && "有操作等待你的批准";
    case "waiting_for_input":
      return device.notifyOnInput && "有问题需要你回答";
    case "completed":
      return device.notifyOnCompletion && "任务已完成";
    case "failed":
      return device.notifyOnFailure && "任务失败，请查看详情";
    default:
      return false;
  }
}

export const makeClosureFcm = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore;
  const client = yield* HttpClient.HttpClient;
  const signer = yield* Signature.Signature;
  const startedAt = yield* Clock.currentTimeMillis;
  const seen = new Set<string>();

  // Never use the token_uri from the key file or forward a signed request to a redirect.
  const authorize = Effect.gen(function* () {
    const bytes = yield* secrets.get("closure-fcm-service-account");
    if (Option.isNone(bytes)) return;
    const parsed = decodeAccount(new TextDecoder().decode(bytes.value));
    if (Option.isNone(parsed)) return yield* Effect.logWarning("Invalid Closure FCM account");
    const account = parsed.value;
    const key = yield* Jwk.importPkcs8(account.private_key, "RS256");
    const iat = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const assertion = yield* Jwt.sign(
      Claims,
      {
        iss: account.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      },
      key,
      { typ: "JWT" },
    ).pipe(Effect.provideService(Signature.Signature, signer));
    const grant = yield* HttpClientRequest.post(TOKEN_URL).pipe(
      HttpClientRequest.bodyUrlParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      client.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(readToken),
    );
    return { project: account.project_id, token: grant.access_token, lifetime: grant.expires_in };
  });
  const [credentials, invalidate] = yield* Effect.cachedInvalidateWithTTL(authorize, (exit) =>
    exit._tag === "Success" && exit.value
      ? Math.max(0, Math.min(exit.value.lifetime - 60, 3000)) * 1000
      : 30_000,
  );

  return Effect.fn("ClosureFcm.send")(
    function* ({ registration, environmentId, threadId, state }: Publish) {
      if (!state || state.environmentId !== environmentId || state.threadId !== threadId) return;
      const body = alertBody(state.phase, registration);
      if (!body || !isTelemetryIdHash(registration.userHash)) return;
      const at = DateTime.make(state.updatedAt);
      const now = yield* Clock.currentTimeMillis;
      // Catch-up and terminal retries on server start must not notify about previous runs.
      if (Option.isNone(at) || at.value.epochMilliseconds < Math.max(startedAt, now - 300_000))
        return;
      const alertId = hashTelemetryId(
        tuple([environmentId, threadId, state.phase, state.updatedAt]),
      );
      const key = tuple([registration.deviceId, registration.userHash, alertId]);
      if (seen.has(key)) return;
      // Reserve before I/O. An interrupted delivery may already have reached the phone.
      seen.add(key);
      if (seen.size > 1024) seen.delete(seen.values().next().value!);
      const auth = yield* credentials;
      if (!auth) return;
      const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(auth.project)}/messages:send`;
      const response = yield* HttpClientRequest.post(url).pipe(
        HttpClientRequest.bearerToken(auth.token),
        HttpClientRequest.bodyJson({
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
              updated_at: String(now),
              alert_id: alertId,
              alert_group: tuple([environmentId, threadId]),
              alert_title: "Closure",
              alert_body: body,
              alert_path: `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
            },
          },
        }),
        Effect.flatMap(client.execute),
      );
      if (response.status === 401) yield* invalidate;
      if (response.status >= 300)
        yield* Effect.logWarning("Closure FCM rejected notification", { status: response.status });
    },
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.logWarning("Closure FCM notification unavailable")),
  );
});
