import {
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegateTeamInput,
} from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import type { OrchestratorMcpServiceShape } from "../../OrchestratorMcpService.ts";

export const delegateTeam = Effect.fn("Orchestrator.delegateTeam")(function* (
  scope: McpInvocationScope,
  { members, goal, clientRequestId }: OrchestratorMcpDelegateTeamInput,
  delegate: OrchestratorMcpServiceShape["delegateTask"],
) {
  if (
    !scope.thread ||
    scope.client ||
    scope.thread.subagent ||
    !scope.capabilities.has("orchestration")
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Only the coordinating thread can delegate a team.",
    });
  }
  const titles = new Set(members.map((member) => member.title.toLowerCase()));
  const tasks = new Set(members.map((member) => member.task));
  if (
    titles.size !== members.length ||
    tasks.size !== members.length ||
    members.some(({ title }) => /[\r\n]/.test(title))
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Give each independent assignment a unique single-line title and task.",
    });
  }

  // Keep the normal provider, permission, worktree, receipt and completion paths. A failure
  // cannot cancel a sibling that may already have been accepted by the orchestrator.
  const assignments = members.map(({ title }) => title).join(" / ");
  const results = yield* Effect.forEach(
    members,
    ({ title, role, task }) =>
      delegate(scope, {
        clientRequestId: `team:${clientRequestId.length}:${clientRequestId}:${title}`,
        title,
        role,
        task: `Shared goal: ${goal}\nAssignments: ${assignments}\nOnly handle "${title}". Report findings and evidence to the parent. Do not delegate or publish.\n\n${task}`,
        mode: "async",
        ...(role === "implementation" ? { isolation: "worktree" } : { interactionMode: "plan" }),
      }).pipe(
        Effect.match({
          onFailure: (error) => ({ title, error: error.message }),
          onSuccess: (receipt) => ({ title, receipt }),
        }),
      ),
    { concurrency: 3 },
  );
  return { members: results };
});
