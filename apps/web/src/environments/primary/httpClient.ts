import { makeEnvironmentHttpApiGroupClient } from "@t3tools/client-runtime/rpc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { resolvePrimaryEnvironmentHttpUrl } from "./target";

// Building the full client compiles every endpoint's codecs before the first session check.
const make = Effect.suspend(() => {
  const url = resolvePrimaryEnvironmentHttpUrl("/");
  return Effect.all({
    auth: makeEnvironmentHttpApiGroupClient(url, "auth"),
    mcpOAuth: makeEnvironmentHttpApiGroupClient(url, "mcpOAuth"),
  });
});

export interface PrimaryEnvironmentHttpClient {
  readonly PrimaryEnvironmentHttpClient: unique symbol;
}

export const PrimaryEnvironmentHttpClient: Context.Service<
  PrimaryEnvironmentHttpClient,
  Effect.Success<typeof make>
> = Context.Service("@t3tools/web/environments/primary/httpClient/PrimaryEnvironmentHttpClient");

export const layer = Layer.effect(PrimaryEnvironmentHttpClient, make);
