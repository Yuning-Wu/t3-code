import { createContext, useContext, useLayoutEffect } from "react";

/** The New thread FAB's top edge, so the undo toast can sit above it instead of covering it. */
export const FabTopContext = createContext<number | undefined>(undefined);

export const FabSuppressionContext = createContext<(() => () => void) | undefined>(undefined);

export function useSuppressAndroidHomeFab(suppressed: boolean) {
  const acquire = useContext(FabSuppressionContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a suppression lease on the enclosing AndroidHomeFabLayout while a descendant overlay owns the bottom slot
  useLayoutEffect(() => {
    if (!suppressed || !acquire) return;
    return acquire();
  }, [suppressed, acquire]);
}
