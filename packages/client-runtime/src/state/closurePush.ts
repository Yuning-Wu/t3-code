import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ClosurePushConfig,
  ClosurePushRegistration,
} from "@t3tools/contracts/environmentConnectHttp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { RemoteEnvironmentAuthorization } from "../authorization/service.ts";
import { RelayConnectionTarget } from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { ManagedRelayDpopSigner } from "../relay/managedRelay.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";

// Never retain a transport error containing a request body or device token.
class ClosurePushRequestError extends Schema.TaggedError<ClosurePushRequestError>()(
  "ClosurePushRequestError",
  { reason: Schema.String },
) {}

type ConnectRequest<A, E, R> = Parameters<
  typeof executeAuthenticatedEnvironmentHttpRequest<"connect", A, E, R>
>[0];

const request = <A, E, R>(
  environmentId: EnvironmentId,
  input: Pick<ConnectRequest<A, E, R>, "method" | "url" | "request">,
) =>
  Effect.flatMap(EnvironmentRegistry, (registry) =>
    registry.run(
      environmentId,
      Effect.gen(function* () {
        const supervisor = yield* EnvironmentSupervisor;
        const connection = yield* SubscriptionRef.get(supervisor.prepared);
        if (Option.isNone(connection))
          return yield* new ClosurePushRequestError({ reason: "disconnected" });
        const prepared = connection.value;
        const auth = prepared.httpAuthorization;
        if (auth?._tag !== "Dpop" || auth.directConnection) return null;
        // A learned route may be plain HTTP. Use the account's managed endpoint for registration.
        const target = new RelayConnectionTarget({ environmentId, label: prepared.label });
        return yield* executeAuthenticatedEnvironmentHttpRequest({
          ...input,
          prepared: { ...prepared, target },
          signer: yield* Effect.serviceOption(ManagedRelayDpopSigner),
          remoteAuthorization: yield* Effect.serviceOption(RemoteEnvironmentAuthorization),
          requestInit: { redirect: "error" },
          group: "connect",
          timeoutMs: 5000,
        }).pipe(
          Effect.catch((error) =>
            error._tag === "EnvironmentResourceNotFoundError" ||
            (error._tag === "RemoteEnvironmentAuthUndeclaredStatusError" && error.status === 404)
              ? Effect.succeed(null)
              : Effect.fail(new ClosurePushRequestError({ reason: error._tag })),
          ),
        );
      }),
    ),
  );

export const getClosurePushConfig = (environmentId: EnvironmentId) =>
  request(environmentId, {
    method: "GET",
    url: (urls) => urls.closurePushConfig(),
    request: ({ client, headers }) => client.closurePushConfig({ headers }),
  }).pipe(Effect.map((result): ClosurePushConfig | null => result?.config ?? null));

export const registerClosurePush = (
  environmentId: EnvironmentId,
  registration: ClosurePushRegistration | null,
) =>
  request(environmentId, {
    method: "POST",
    url: (urls) => urls.registerClosurePush(),
    request: ({ client, headers }) =>
      client.registerClosurePush({ headers, payload: { registration } }),
  }).pipe(Effect.map((result) => result?.ok ?? false));
