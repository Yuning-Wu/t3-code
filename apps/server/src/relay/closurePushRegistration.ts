import {
  ClosurePushConfig,
  ClosurePushRegistration,
  EnvironmentHttpConflictError,
  EnvironmentHttpForbiddenError,
  EnvironmentHttpInternalServerError,
} from "@t3tools/contracts/environmentConnectHttp";
import { hashTelemetryId } from "@t3tools/shared/telemetryId";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { CLOUD_LINK_REVOKED, CLOUD_LINKED_USER_ID } from "../cloud/config.ts";
import { AuthConnectDeviceRepository } from "../persistence/AuthConnectDevices.ts";
import { allowsConnect } from "../policy/managedLimits.ts";
import { ManagedPolicy } from "../policy/ManagedPolicy.ts";
import { ServerSettingsService } from "../serverSettings.ts";

export const CLOSURE_PUSH_SUBSCRIPTION = "closure-push-registration";
const lifetime = 7 * 24 * 60 * 60 * 1000;
const lock = Semaphore.makeUnsafe(1);
const stored = Schema.fromJsonString(
  Schema.Struct({
    thumbprint: Schema.String,
    approvedAt: Schema.Number,
    expiresAt: Schema.Number,
    registration: ClosurePushRegistration,
  }),
);
const decode = Schema.decodeUnknownEffect(stored);
const encode = Schema.encodeEffect(stored);
const decodeConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(ClosurePushConfig), {
  onExcessProperty: "error",
});

const readText = Effect.fn("ClosurePush.readText")(function* (key: string) {
  const secrets = yield* ServerSecretStore;
  const value = yield* secrets.get(key);
  return Option.isSome(value) ? new TextDecoder().decode(value.value) : null;
});

const unavailable = () =>
  new EnvironmentHttpInternalServerError({
    message: "Could not access personal push settings.",
  });
const forbidden = () =>
  new EnvironmentHttpForbiddenError({
    message: "Personal push requires an approved device on this account.",
  });

// T3 Connect rotates sessions. Bind to the approved proof key and its approval date instead,
// so revoking and later re-approving that key cannot bring an old subscription back to life.
const readState = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore;
  const sender = yield* secrets.get("closure-fcm-service-account");
  if (Option.isNone(sender) || !sender.value.length) return null;
  if (!allowsConnect(yield* ManagedPolicy)) return null;
  const settings = yield* ServerSettingsService;
  if (!(yield* settings.getSettings).requireConnectDeviceApproval) return null;
  const user = yield* readText(CLOUD_LINKED_USER_ID);
  if (!user || (yield* readText(CLOUD_LINK_REVOKED)) === "true") return null;
  const client = yield* readText("closure-fcm-client");
  if (!client) return null;
  const config = yield* decodeConfig(client);
  const devices = yield* (yield* AuthConnectDeviceRepository).list();
  const approval = (key: string) =>
    devices.find((d) => d.proofKeyThumbprint === key)?.approvedAt.epochMilliseconds;
  const belongs = (input: ClosurePushRegistration) =>
    input.userHash === hashTelemetryId(`${user}:${input.deviceId}`);
  const raw = yield* readText(CLOSURE_PUSH_SUBSCRIPTION);
  const saved = raw === null ? null : yield* decode(raw);
  const active =
    saved &&
    saved.expiresAt > (yield* Clock.currentTimeMillis) &&
    saved.approvedAt === approval(saved.thumbprint) &&
    belongs(saved.registration)
      ? saved
      : null;
  return { config, approval, belongs, active };
}).pipe(Effect.mapError(unavailable));

export const readClosurePushRegistration = readState.pipe(
  Effect.map((state) => state?.active?.registration ?? null),
  Effect.orElseSucceed(() => null),
);

export const closurePushConfig = Effect.fn("ClosurePush.config")(function* (thumbprint: string) {
  const state = yield* readState;
  if (!state) return { config: null };
  if (state.approval(thumbprint) === undefined) return yield* forbidden();
  return { config: state.config };
});

export const updateClosurePushRegistration = (
  thumbprint: string,
  registration: ClosurePushRegistration | null,
) =>
  lock.withPermit(
    Effect.gen(function* () {
      const state = yield* readState;
      if (!state) return { ok: false };
      const approvedAt = state.approval(thumbprint);
      if (approvedAt === undefined || (registration && !state.belongs(registration)))
        return yield* forbidden();
      if (state.active && state.active.thumbprint !== thumbprint) {
        return yield* new EnvironmentHttpConflictError({
          message: "Another device is already registered.",
        });
      }
      const secrets = yield* ServerSecretStore;
      if (registration === null) {
        yield* secrets.remove(CLOSURE_PUSH_SUBSCRIPTION).pipe(Effect.mapError(unavailable));
      } else {
        const expiresAt = (yield* Clock.currentTimeMillis) + lifetime;
        const json = yield* encode({ thumbprint, approvedAt, expiresAt, registration }).pipe(
          Effect.mapError(unavailable),
        );
        yield* secrets
          .set(CLOSURE_PUSH_SUBSCRIPTION, new TextEncoder().encode(json))
          .pipe(Effect.mapError(unavailable));
      }
      return { ok: true };
    }),
  );
