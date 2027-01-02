import { createFileRoute } from "@tanstack/react-router";

import { getClientSettings, isClientSettingsHydrated } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadStateAtom } from "../state/threads";
import { resolveThreadRouteRef } from "../threadRoutes";

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  beforeLoad: ({ context, params, cause, abortController }) => {
    // FirstRunGate may withhold ChatView beyond the initial route commit.
    if (
      cause !== "enter" ||
      context.startup.signal.aborted ||
      context.authGateState.status !== "authenticated" ||
      !isClientSettingsHydrated() ||
      getClientSettings().onboardingCompletedAt === null
    ) {
      return;
    }
    const ref = resolveThreadRouteRef(params);
    if (!ref) return;
    // Start the same stream ChatView will read, while its code is still downloading.
    const signal = AbortSignal.any([abortController.signal, context.startup.signal]);
    if (signal.aborted) return;
    const release = appAtomRegistry.mount(
      environmentThreadStateAtom(ref.environmentId, ref.threadId),
    );
    signal.addEventListener("abort", release, { once: true });
  },
});
