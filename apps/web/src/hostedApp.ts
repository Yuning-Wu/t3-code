// Also used before main loads. Keep this module free of the pairing and HTTP clients.
export type HostedAppChannel = "latest" | "nightly";

export function configuredHostedAppUrl(): string {
  return import.meta.env.VITE_HOSTED_APP_URL;
}

export function hasConfiguredBackend(): boolean {
  return Boolean(import.meta.env.VITE_HTTP_URL?.trim() || import.meta.env.VITE_WS_URL?.trim());
}

export function isHostedStaticApp(url?: URL): boolean {
  if (hasConfiguredBackend()) return false;

  const channel = import.meta.env.VITE_HOSTED_APP_CHANNEL?.trim().toLowerCase();
  if (channel === "latest" || channel === "nightly") return true;

  const current = url ?? (typeof window === "undefined" ? undefined : window.location);
  if (!current) return false;
  try {
    return current.origin === new URL(configuredHostedAppUrl()).origin;
  } catch {
    return false;
  }
}
