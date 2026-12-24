import type {
  OrchestrationV2GoalCommand,
  OrchestrationV2ProviderGoal as Goal,
} from "@t3tools/contracts/orchestrationV2";

export type AcpGoalAction =
  | { readonly kind: "local"; readonly goal: Goal | null; readonly reply: string }
  | {
      readonly kind: "run";
      readonly goal: Goal;
      readonly prompt: string;
      readonly native: boolean;
    };

/**
 * ACP has no durable goal API. T3 owns controls, and uses a native goal only when
 * the agent advertised one. Otherwise a human explicitly authorizes ONE turn.
 * Never treat a normal end_turn as evidence that a compatibility goal succeeded.
 */
export function acpGoalAction(
  command: OrchestrationV2GoalCommand,
  current: Goal | null,
  native: boolean,
): AcpGoalAction {
  const local = (goal: Goal | null, reply: string): AcpGoalAction => ({
    kind: "local",
    goal,
    reply,
  });
  let objective: string;
  if (command.type === "set") {
    objective = command.objective;
  } else {
    if (current === null) return local(null, "No goal is set.");
    switch (command.type) {
      case "show":
        return local(current, `Goal (${current.status}): ${current.objective}`);
      case "clear":
        return local(null, "Goal cleared.");
      case "pause":
        return local({ ...current, status: "paused" }, "Goal paused.");
      case "resume":
        if (current.status !== "paused" && current.status !== "blocked") {
          return local(current, "No paused goal to resume.");
        }
        objective = current.objective;
        break;
    }
  }
  return {
    kind: "run",
    goal: { objective, status: "active" },
    // Keep nested slash commands out of the command position.
    prompt: native ? `/goal ${objective}` : `Goal: ${objective}`,
    native,
  };
}

export function settledAcpGoal(action: AcpGoalAction, completed: boolean): Goal | null {
  if (action.kind === "local") return action.goal;
  if (completed && action.native) return null;
  return { ...action.goal, status: "paused" };
}
