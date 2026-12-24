import { supportsClientThreadHandoff } from "@t3tools/client-runtime/handoff-request";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { environmentProjects } from "./projects";
import { serverEnvironment } from "./server";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export const resolvedThreadHandoffOptions = threadHandoffEnvironment.resolvedOptions({
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  identitiesAtom: environmentSummaries.identitiesAtom,
  serverConfigAtom: serverEnvironment.configValueAtom,
  projectsAtom: environmentProjects.projectsAtom,
});

/** Whether `environmentId` supports thread handoff and this client may move its threads. */
export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(environmentPresentations.serverConfigsAtom).get(environmentId);
    return (
      (offersLinkedEnvironments(config) || supportsClientThreadHandoff(config)) &&
      get(threadHandoffEnvironment.start.permissionAtom(environmentId))
    );
  }).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

export const threadHandoffDialog = createThreadDialog("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

/** Failed moves this client closed, hidden until the environment clears them. */
export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
