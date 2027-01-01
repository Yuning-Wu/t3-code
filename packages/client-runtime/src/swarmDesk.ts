import { msg } from "gt-i18n";

export const swarmCopy = {
  url: msg("Swarm URL"),
  hint: msg(
    "Open Swarm tasks and assistant in your browser from Chats. Leave blank to hide the links.",
  ),
  invalid: msg("Use an HTTPS URL without credentials, a query, or a fragment."),
  tasksShort: msg("Tasks"),
  assistantShort: msg("Assistant"),
  syncing: msg("Syncing…"),
  web: msg("Open in browser"),
  tasks: msg("Swarm tasks"),
  assistant: msg("Swarm assistant"),
};

/** Only the web address lives on the device. Sign-in belongs to the browser, not the client.
 * Blank clears the setting; invalid input must neither replace it nor become a link. */
export function normalizeSwarmUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value) return "";
  // URL accepts backslashes, empty userinfo and empty ?/# delimiters. Reject them before parsing.
  if (!/^https:\/\/[^/@]+(?:\/|$)/i.test(value) || /[\s\\?#\p{Cc}]/u.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function swarmLinks(address: string | null) {
  const href = normalizeSwarmUrl(address);
  return href
    ? [
        { href, label: swarmCopy.tasks, shortLabel: swarmCopy.tasksShort },
        {
          href: href + "#assistant",
          label: swarmCopy.assistant,
          shortLabel: swarmCopy.assistantShort,
        },
      ]
    : [];
}
