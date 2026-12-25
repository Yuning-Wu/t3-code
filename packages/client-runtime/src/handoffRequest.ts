import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { ThreadHandoffOption, ThreadHandoffProjectChoice } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";

import type { LinkableMachine } from "./linkRequest.ts";

export type HandoffRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "handoff_request" }
>;

export type ResolvedThreadHandoffOption = ThreadHandoffOption & {
  readonly viaClient?: boolean;
};

export interface ClientHandoffDestinationProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly repositoryIdentity?: { readonly canonicalKey: string } | null | undefined;
}

export interface ClientHandoffDestination {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly supportsClientHandoff: boolean;
  readonly canOperate: boolean | "pending";
  readonly projects: ReadonlyArray<ClientHandoffDestinationProject>;
}

export interface ServerThreadHandoffOptionsData {
  readonly options: ReadonlyArray<ThreadHandoffOption>;
  readonly scratch?: boolean | undefined;
  readonly repositoryCanonicalKey?: string | null | undefined;
  readonly notMovableReason?: string | null | undefined;
}

export const supportsClientThreadHandoff = (
  config: Pick<ServerConfig, "environment"> | null | undefined,
): boolean => config?.environment.capabilities.clientThreadHandoff === true;

function buildClientDestinationOption(
  destination: ClientHandoffDestination,
  data: ServerThreadHandoffOptionsData,
): ResolvedThreadHandoffOption {
  const base = {
    environmentId: destination.environmentId,
    label: destination.label,
    viaClient: true,
  } as const;
  if (data.notMovableReason != null) {
    return { ...base, projectId: null, reason: data.notMovableReason };
  }
  if (data.scratch === true) {
    return { ...base, projectId: null, reason: null };
  }
  const key = data.repositoryCanonicalKey ?? null;
  if (key === null) {
    return {
      ...base,
      projectId: null,
      projectSelectionRequired: true,
      reason: "Choose the destination project for this thread.",
    };
  }
  const matchesById = new Map<ProjectId, ThreadHandoffProjectChoice>();
  for (const project of destination.projects) {
    if (project.repositoryIdentity?.canonicalKey === key) {
      matchesById.set(project.id, {
        id: project.id,
        title: project.title,
        workspaceRoot: project.workspaceRoot,
      });
    }
  }
  const matches = [...matchesById.values()];
  if (matches.length === 1) {
    return { ...base, projectId: matches[0]!.id, reason: null };
  }
  return {
    ...base,
    projectId: null,
    projectSelectionRequired: true,
    reason:
      matches.length === 0
        ? `No project there has this repository (${key}). Add it there first.`
        : `Several projects there have this repository; pick one: ${matches.map((p) => p.title).join(", ")}.`,
    ...(matches.length > 1 ? { projectChoices: matches } : {}),
  };
}

/**
 * Merges server-reported peer-link destinations with environments this client is directly
 * connected to and authorized to operate, preferring client relay whenever the source lacks a
 * reachable full-access peer link to that destination.
 */
export function resolveClientHandoffOptions(input: {
  readonly sourceEnvironmentId: EnvironmentId;
  readonly sourceSupportsClientHandoff: boolean;
  readonly data: ServerThreadHandoffOptionsData;
  readonly destinations: ReadonlyArray<ClientHandoffDestination>;
}): ReadonlyArray<ResolvedThreadHandoffOption> {
  if (!input.sourceSupportsClientHandoff) {
    return input.data.options;
  }
  const eligibleById = new Map<EnvironmentId, ClientHandoffDestination>();
  const pending = new Set<EnvironmentId>();
  for (const destination of input.destinations) {
    if (destination.canOperate === "pending") {
      pending.add(destination.environmentId);
      continue;
    }
    if (
      destination.environmentId !== input.sourceEnvironmentId &&
      destination.supportsClientHandoff &&
      destination.canOperate
    ) {
      eligibleById.set(destination.environmentId, destination);
    }
  }
  const seen = new Set<EnvironmentId>();
  const resolved: Array<ResolvedThreadHandoffOption> = [];
  for (const option of input.data.options) {
    seen.add(option.environmentId);
    const direct = eligibleById.get(option.environmentId);
    const fullAccessHealthy =
      option.access === "full-access" &&
      (option.reason === null || option.projectSelectionRequired === true);
    // A reconnect is not a denial. Offering the narrower link for even one render
    // lets a confirmation start the destination's first turn under the wrong mode.
    if (!fullAccessHealthy && pending.has(option.environmentId)) continue;
    if (direct !== undefined && !fullAccessHealthy) {
      resolved.push(buildClientDestinationOption(direct, input.data));
    } else {
      resolved.push(option);
    }
  }
  for (const destination of eligibleById.values()) {
    if (!seen.has(destination.environmentId)) {
      resolved.push(buildClientDestinationOption(destination, input.data));
    }
  }
  return resolved;
}

export type HandoffRequestDisplay =
  | { readonly kind: "pending" }
  /** Inherited by a fork: only the thread that asked can move. */
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  | { readonly kind: "answered"; readonly accepted: boolean; readonly label: string };

export function handoffRequestDisplay(
  item: Pick<HandoffRequestItem, "handoffStatus" | "acceptedLabel">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M = mSource,
): HandoffRequestDisplay {
  switch (item.handoffStatus) {
    case "pending":
      return visibility === "local"
        ? { kind: "pending" }
        : { kind: "pending-elsewhere", label: resolve(msg("Waiting in the original thread")) };
    case "accepted":
      return {
        kind: "answered",
        accepted: true,
        label:
          item.acceptedLabel === undefined
            ? resolve(msg("Accepted"))
            : resolve(msg`Accepted for ${{ machine: item.acceptedLabel }}`),
      };
    case "declined":
      return { kind: "answered", accepted: false, label: resolve(msg("Declined")) };
    case "cancelled":
      return { kind: "answered", accepted: false, label: resolve(msg("Closed")) };
  }
}

/** What a link made from the move card lets agents here do there, until the user picks. */
export const HANDOFF_LINK_DEFAULT_ACCESS: AuthMcpClientAccess = "approval-required";

/**
 * Machines the thread's environment has no link to yet, which this client is connected to and
 * knows an address for: it can link them and then move the thread there. Whether its session
 * there may create the link is the caller's check.
 */
export const handoffLinkCandidates = (
  machines: ReadonlyArray<LinkableMachine>,
): ReadonlyArray<LinkableMachine> =>
  machines.filter((machine) => !machine.linked && machine.connected && machine.urls.length > 0);

/**
 * The machine the card starts on: the user's pick, else the agent's suggestion, while it can
 * take the thread. With neither the choice starts blank, since the card may also offer machines
 * to link.
 */
export const handoffRequestTarget = <
  Option extends {
    readonly environmentId: EnvironmentId;
    readonly reason: string | null;
    readonly projectSelectionRequired?: boolean;
  },
>(
  options: ReadonlyArray<Option>,
  wanted: EnvironmentId | null | undefined,
): Option | undefined =>
  options.find(
    (option) =>
      option.environmentId === wanted &&
      (option.reason === null || option.projectSelectionRequired),
  );
