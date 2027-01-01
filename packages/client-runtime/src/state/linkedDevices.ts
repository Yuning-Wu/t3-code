import { AuthAccessReadScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";

import { ConnectionOnboarding, type PairingConnectionInput } from "../connection/onboarding.ts";
import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { offersLinkedEnvironments } from "../linkRequest.ts";
import { connectLinkedEnvironment, type LinkedEnvironmentConnection } from "../linkedThread.ts";
import type { RelayEnvironmentDiscoveryState } from "../relay/discovery.ts";
import {
  type createPeerLinkEnvironmentAtoms,
  linkThroughRoutes,
  type LinkThroughRoute,
} from "./peerLinks.ts";
import { createRuntimeCommand, runAtomCommand } from "./runtime.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";

type Device = Omit<LinkThroughRoute, "urls">;
type Registry = AtomRegistry.AtomRegistry;
type Peers = ReturnType<typeof createPeerLinkEnvironmentAtoms>;
const quiet = { reportFailure: false, reportDefect: false };

/** Settings and linked threads redeem exactly the same device-bound pairing. Only a user action
 * invokes this path; reading the list never requests a credential or changes any server link. */
export function createLinkedDeviceImport<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | ConnectionOnboarding | R, E>,
  peers: Peers,
  presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>,
  relayAtom: Atom.Atom<RelayEnvironmentDiscoveryState>,
) {
  const sessions = createEnvironmentSessionAtoms(runtime);
  const reaches = createRuntimeCommand(runtime, {
    label: "linked-device:reaches",
    execute: (input: { host: string; environmentId: EnvironmentId }) =>
      Effect.flatMap(ConnectionOnboarding, (service) => service.reaches(input)),
  });
  const pair = createRuntimeCommand(runtime, {
    label: "linked-device:pair",
    execute: (input: PairingConnectionInput) =>
      Effect.flatMap(ConnectionOnboarding, (service) => service.registerPairing(input)),
  });

  const connectOne = (registry: Registry, { environmentId, viaEnvironmentId, label }: Device) =>
    connectLinkedEnvironment({
      label,
      requestPairing: async () => {
        // The guarded command waits for session scopes even when opened directly from a thread.
        const result = await runAtomCommand(
          registry,
          peers.pairClient,
          {
            environmentId: viaEnvironmentId,
            input: { environmentId },
          },
          quiet,
        );
        return result._tag === "Success" ? result.value : null;
      },
      reaches: async (host) => {
        const result = await runAtomCommand(registry, reaches, { host, environmentId }, quiet);
        return result._tag === "Success" && result.value;
      },
      pair: async ({ host, pairingCode }) => {
        const result = await runAtomCommand(
          registry,
          pair,
          {
            host,
            pairingCode,
            expectedEnvironmentId: environmentId,
          },
          quiet,
        );
        return result._tag === "Success";
      },
    });

  const hostsAtom = Atom.make((get) => {
    const hosts: EnvironmentId[] = [];
    for (const [id, { entry, connection, serverConfig }] of get(presentationsAtom)) {
      if (
        !entry.enabled ||
        connection.phase !== "connected" ||
        !offersLinkedEnvironments(serverConfig) ||
        !serverConfig?.environment.capabilities.linkClientPairing ||
        !get(peers.pairClient.permissionAtom(id))
      ) {
        continue;
      }
      const session = get(sessions.sessionStateValueAtom(id));
      if (session && sessionGrantsScope(session, AuthAccessReadScope)) hosts.push(id);
    }
    return hosts;
  });

  const devices = Atom.make((get) => {
    const saved = get(presentationsAtom);
    const account = get(relayAtom).environments;
    const routes = linkThroughRoutes({
      hosts: get(hostsAtom).map((environmentId) => {
        const list = get(peers.list({ environmentId, input: {} }));
        return { environmentId, links: list._tag === "Success" ? list.value.links : [] };
      }),
      now: DateTime.nowUnsafe(),
    });
    const available: Candidate[] = [];
    for (const { environmentId, label, viaEnvironmentId } of routes.values()) {
      if (saved.has(environmentId) || account.has(environmentId)) continue;
      const viaLabel = saved.get(viaEnvironmentId)?.entry.target.label ?? viaEnvironmentId;
      available.push({ environmentId, label, viaEnvironmentId, viaLabel });
    }
    return available;
  });

  return {
    ...linkedDeviceSelection(devices, connectOne),
    connectOne,
    refresh(registry: Registry) {
      for (const environmentId of registry.get(hostsAtom)) {
        registry.refresh(peers.list({ environmentId, input: {} }));
      }
    },
  };
}

interface Candidate extends Device {
  readonly viaLabel: string;
}

/** A click approves the displayed IDs and routes, not a live list that can grow as we pair. */
function linkedDeviceSelection(
  devices: Atom.Atom<ReadonlyArray<Candidate>>,
  connect: (registry: Registry, device: Device) => Promise<LinkedEnvironmentConnection>,
) {
  const selection = Atom.make<ReadonlySet<EnvironmentId> | null>(null);
  const current = Atom.make<EnvironmentId | null>(null);
  const failures = Atom.make<ReadonlySet<EnvironmentId>>(new Set<EnvironmentId>());
  const stateAtom = Atom.make((get) => {
    const available = get(devices);
    const picked = get(selection);
    const active = get(current);
    const failed = get(failures);
    const rows = available.map((device) => ({
      ...device,
      // A large fleet is never selected in bulk by default.
      selected: picked?.has(device.environmentId) ?? available.length <= 5,
      failed: failed.has(device.environmentId) && active !== device.environmentId,
      description:
        active === device.environmentId
          ? msg("Connecting…")
          : failed.has(device.environmentId)
            ? msg("Could not connect")
            : msg`via ${{ name: device.viaLabel }}`,
    }));
    return {
      rows,
      busy: active !== null,
      selectedCount: rows.filter((row) => row.selected).length,
    };
  });
  type Row = Candidate & { readonly selected: boolean };
  return {
    stateAtom,
    toggle(registry: Registry, id: EnvironmentId) {
      const { rows, busy } = registry.get(stateAtom);
      if (busy) return;
      const picked = new Set(rows.filter((row) => row.selected).map((row) => row.environmentId));
      if (!picked.delete(id)) picked.add(id);
      registry.set(selection, picked);
    },
    async connectSelected(registry: Registry, displayed: ReadonlyArray<Row>) {
      if (registry.get(stateAtom).busy) return;
      const release = registry.mount(stateAtom);
      try {
        for (const row of displayed) {
          if (!row.selected) continue;
          const { environmentId, viaEnvironmentId } = row;
          const eligible = registry
            .get(stateAtom)
            .rows.some(
              (live) =>
                live.selected &&
                live.environmentId === environmentId &&
                live.viaEnvironmentId === viaEnvironmentId,
            );
          if (!eligible) continue;
          registry.set(current, environmentId);
          const outcome = await connect(registry, row);
          const failed = new Set(registry.get(failures));
          if (outcome.type === "connected") failed.delete(environmentId);
          else failed.add(environmentId);
          registry.set(failures, failed);
        }
      } finally {
        registry.set(current, null);
        release();
      }
    },
  };
}
