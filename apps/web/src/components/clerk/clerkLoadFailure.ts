import { useClerk } from "@clerk/react";

export function useClerkLoadFailed() {
  return useClerk().status === "error";
}

export { retryClerkLoad } from "./retryClerkLoad";
