import { normalizeSwarmUrl } from "@t3tools/client-runtime/swarm-desk";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "./useLocalStorage";

export function useSwarmDesk() {
  const [address, setAddress] = useLocalStorage("closure.swarmUrl", "", Schema.String);
  return [normalizeSwarmUrl(address) ?? "", setAddress] as const;
}
