import { expect, it } from "@effect/vitest";
import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegateTaskInput,
} from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import { delegateTeam } from "./delegateTeam.ts";
import { OrchestratorToolkit } from "./tools.ts";

const thread = {
  threadId: ThreadId.make("parent"),
  providerSessionId: "session",
  providerInstanceId: ProviderInstanceId.make("codex"),
};
const scope: McpInvocationScope = {
  thread,
  client: undefined,
  issuedAt: 1,
  requestNamespace: "parent",
  environmentId: EnvironmentId.make("local"),
  capabilities: new Set(["orchestration"]),
};
const team = {
  clientRequestId: "batch",
  goal: "Support editing a user profile",
  members: [
    { title: "API", role: "implementation", task: "Add the endpoint." },
    { title: "Tests", role: "test", task: "Identify missing boundary cases." },
  ],
} as const;

it("advertises only small teams", () => {
  const valid = Schema.is(OrchestratorToolkit.tools.delegate_team.parametersSchema);
  expect(valid(team)).toBe(true);
  expect(valid({ ...team, members: team.members.slice(1) })).toBe(false);
  expect(valid({ ...team, members: [...team.members, ...team.members] })).toBe(false);
});

it.effect("checks authority and distinct assignments before starting anyone", () =>
  Effect.gen(function* () {
    const unexpected = () => Effect.die("unexpected dispatch");
    const child = { ...scope, thread: { ...thread, subagent: true } };
    for (const caller of [child, { ...scope, capabilities: new Set<never>() }]) {
      expect((yield* Effect.flip(delegateTeam(caller, team, unexpected))).code).toBe(
        "capability_denied",
      );
    }
    const duplicate = { ...team, members: [team.members[0], team.members[0]] };
    expect((yield* Effect.flip(delegateTeam(scope, duplicate, unexpected))).code).toBe(
      "invalid_request",
    );
  }),
);

it.effect(
  "starts siblings concurrently, preserves a partial receipt and uses stable keys across reordering",
  () =>
    Effect.gen(function* () {
      const both = yield* Deferred.make<void>();
      const calls: OrchestratorMcpDelegateTaskInput[] = [];
      const dispatch = (_: McpInvocationScope, input: OrchestratorMcpDelegateTaskInput) =>
        Effect.gen(function* () {
          calls.push(input);
          if (calls.length === 2) yield* Deferred.succeed(both, undefined);
          yield* Deferred.await(both);
          if (input.role === "test") {
            return yield* new OrchestratorMcpFailure({
              code: "provider_unavailable",
              message: "Unavailable",
            });
          }
          return {
            taskId: NodeId.make("task"),
            childNodeId: NodeId.make("node"),
            childRunId: null,
            childThreadId: ThreadId.make("child"),
            status: "running" as const,
            workState: "working" as const,
            providerInstanceId: thread.providerInstanceId,
            model: null,
            hasPendingChildRuns: false,
            latestTerminalRunId: null,
            latestTerminalStatus: null,
            latestTerminalSummary: null,
            latestTerminalResultContextTransferId: null,
            summary: null,
            resultContextTransferId: null,
            hasPendingQuestion: false,
            pendingApproval: null,
            waitTimedOut: false,
            next: "Wait for completion",
          };
        });
      const result = yield* delegateTeam(scope, team, dispatch);
      const testing = calls.find((c) => c.role === "test");
      expect(testing?.task).toContain(team.goal);
      expect(testing?.task).toContain("API / Tests");
      expect(testing?.task).not.toContain(team.members[0].task);
      expect(result.members).toMatchObject([
        { title: "API", receipt: { taskId: "task", next: "Wait for completion" } },
        { title: "Tests", error: "Unavailable" },
      ]);
      expect(calls.find((c) => c.role === "implementation")).toMatchObject({
        isolation: "worktree",
        mode: "async",
      });
      expect(calls.find((c) => c.role === "test")).toMatchObject({
        interactionMode: "plan",
        mode: "async",
      });
      yield* delegateTeam(scope, { ...team, members: team.members.toReversed() }, dispatch);
      for (const member of team.members) {
        const keys = calls.filter((c) => c.title === member.title).map((c) => c.clientRequestId);
        expect(new Set(keys).size).toBe(1);
      }
      expect(new Set(calls.map((c) => c.clientRequestId)).size).toBe(2);
    }),
);
