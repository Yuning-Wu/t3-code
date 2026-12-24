import { useAtomValue } from "@effect/atom-react";
import { supportsClientThreadHandoff } from "@t3tools/client-runtime/handoff-request";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { connectionAtomRuntime } from "../connection/runtime";
import { connectedEnvironmentIdsAtom, environmentIdentitiesAtom } from "./presentation";
import { environmentProjects } from "./projects";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export const resolvedThreadHandoffOptions = threadHandoffEnvironment.resolvedOptions({
  connectedEnvironmentIdsAtom,
  identitiesAtom: environmentIdentitiesAtom,
  serverConfigAtom: serverEnvironment.configValueAtom,
  projectsAtom: environmentProjects.projectsAtom,
});

/** Whether `environmentId` supports thread handoff and this app may move its threads. */
export function useCanMoveThreads(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(threadHandoffEnvironment.start.permissionAtom(environmentId));
  return useAtomValue(environmentServerConfigsAtom, (configs) => {
    const config = environmentId === null ? undefined : configs.get(environmentId);
    return permitted && (offersLinkedEnvironments(config) || supportsClientThreadHandoff(config));
  });
}
