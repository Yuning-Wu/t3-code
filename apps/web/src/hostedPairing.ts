import { readHostedPairingRequest as parseHostedPairingRequest } from "@t3tools/shared/remote";

import { configuredHostedAppUrl, type HostedAppChannel } from "./hostedApp";

export { configuredHostedAppUrl, type HostedAppChannel, isHostedStaticApp } from "./hostedApp";

export function readHostedPairingRequest(url: URL = new URL(window.location.href)) {
  return parseHostedPairingRequest(url);
}

export function hasHostedPairingRequest(url: URL = new URL(window.location.href)): boolean {
  return readHostedPairingRequest(url) !== null;
}

export function buildHostedChannelSelectionUrl(input: {
  readonly channel: HostedAppChannel;
}): string {
  const url = new URL("/__t3code/channel", configuredHostedAppUrl());
  url.searchParams.set("channel", input.channel);
  return url.toString();
}
