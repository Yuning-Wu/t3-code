import { assert, describe, it } from "@effect/vitest";
import { SshHttpBridgeError } from "@t3tools/ssh/errors";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import {
  DesktopSshEnvironmentRequestError,
  fetchSshEnvironmentDescriptor,
} from "./sshEnvironment.ts";

function jsonResponse(request: HttpClientRequest.HttpClientRequest, body: unknown, status = 200) {
  return HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function layerHttpClient(
  handler: (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, never>,
) {
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => handler(request)),
  );
}

describe("SSH environment IPC", () => {
  const readDescriptor = fetchSshEnvironmentDescriptor.handler({
    httpBaseUrl: "http://127.0.0.1:41773/",
  });

  it.effect(
    "lets a slow SSH descriptor finish without duplicating requests on the same tunnel",
    () => {
      let requests = 0;
      const layer = layerHttpClient((request) =>
        Effect.gen(function* () {
          requests++;
          yield* Effect.sleep("4 seconds");
          return jsonResponse(request, {
            environmentId: "environment-ssh",
            label: "SSH environment",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0-test",
            capabilities: { repositoryIdentity: true },
          });
        }),
      );
      return Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(readDescriptor, { startImmediately: true });
        yield* TestClock.adjust("4 seconds");
        assert.include(yield* Fiber.join(fiber), { environmentId: "environment-ssh" });
        assert.equal(requests, 1);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("returns a silent SSH descriptor to the reconnect loop after five seconds", () => {
    let requests = 0;
    const layer = layerHttpClient(() =>
      Effect.sync(() => requests++).pipe(Effect.andThen(Effect.never)),
    );
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.exit(readDescriptor), {
        startImmediately: true,
      });
      yield* TestClock.adjust(4_999);
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust(1);
      assert.isDefined(fiber.pollUnsafe());
      const exit = yield* Fiber.join(fiber);
      assert(Exit.isFailure(exit));
      const failure = Cause.findErrorOption(exit.cause);
      assert(Option.isSome(failure));
      const error = failure.value;
      assert.instanceOf(error, DesktopSshEnvironmentRequestError);
      assert.include(error.cause, { _tag: "RemoteEnvironmentAuthTimeoutError", timeoutMs: 5_000 });
      assert.equal(requests, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects non-loopback HTTP endpoints before issuing a request", () => {
    let requestCount = 0;
    const layer = layerHttpClient((request) =>
      Effect.sync(() => {
        requestCount += 1;
        return jsonResponse(request, {});
      }),
    );

    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        fetchSshEnvironmentDescriptor.handler({
          httpBaseUrl: "http://remote.example.com:41773/",
        }),
      );
      assert(Exit.isFailure(exit));
      const failure = Cause.findErrorOption(exit.cause);
      assert(Option.isSome(failure));
      const error = failure.value;

      assert.instanceOf(error, DesktopSshEnvironmentRequestError);
      assert.instanceOf(error.cause, SshHttpBridgeError);
      assert.equal(requestCount, 0);
    }).pipe(Effect.provide(layer));
  });
});
