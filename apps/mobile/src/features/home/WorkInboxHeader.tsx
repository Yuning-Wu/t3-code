import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import { swarmLinks } from "@t3tools/client-runtime/swarm-desk";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { swarmUrlAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { OpenThread } from "./HostPressurePill";

export function SwarmLinks() {
  const m = useMessages();
  const links = swarmLinks(useAtomValue(swarmUrlAtom));
  if (!links.length) return null;
  return (
    <View className="flex-row items-center justify-between gap-2 px-5">
      {links.map(({ href, label }) => (
        <Pressable
          key={href}
          accessibilityRole="link"
          className="min-h-11 shrink flex-row items-center gap-1 active:opacity-60"
          onPress={() => void tryOpenExternalUrl(href)}
        >
          <Text className="shrink font-t3-medium text-sm text-foreground">{m(label)}</Text>
          <SymbolView
            name="arrow.up.right"
            size={13}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
      ))}
    </View>
  );
}

export function WorkInboxHeader({
  inbox,
  onOpenThread,
  onOpenAssistant,
}: {
  readonly inbox: WorkInbox;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenAssistant: OpenThread;
}) {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = useAtomCommand(serverEnvironment.openWorkAssistant, { reportFailure: false });
  const { assistant } = inbox;
  const [expanded, setExpanded] = useState(false);
  const openAssistant = async () => {
    if (!assistant || opening) return;
    setOpening(true);
    setFailed(false);
    const result = await open({
      environmentId: assistant.environmentId,
      input: { threadId: assistant.threadId, title: assistant.title, source: "mobile" },
    });
    setOpening(false);
    if (result._tag === "Success") onOpenAssistant(result.value);
    else setFailed(true);
  };
  return (
    <View className="px-5">
      <View className="flex-row items-center gap-4">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 flex-1 flex-row items-center gap-2 active:opacity-60"
          onPress={() => setExpanded(!expanded)}
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="shrink font-t3-medium text-base text-foreground">{inbox.title}</Text>
          {(!expanded || !assistant) && inbox.items.length > 0 && (
            <Text className="text-sm text-warning-foreground">{inbox.items.length}</Text>
          )}
          {!expanded && inbox.warning && (
            <SymbolView
              name="exclamationmark.triangle"
              size={14}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
          )}
        </Pressable>
        {assistant && (
          <Pressable
            accessibilityRole="button"
            disabled={opening}
            onPress={() => void openAssistant()}
            className="min-h-11 max-w-[45%] flex-row items-center gap-2 active:opacity-60"
          >
            <SymbolView
              name="bubble.left"
              size={15}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="shrink text-sm text-foreground-muted">{assistant.title}</Text>
          </Pressable>
        )}
      </View>
      {assistant && failed && (
        <Text accessibilityRole="alert" className="pb-2 text-sm text-warning-foreground">
          {inbox.failed}
        </Text>
      )}
      {expanded && (inbox.warning || !inbox.groups.length) && (
        <Text
          className={
            inbox.warning
              ? "pb-2 text-sm text-warning-foreground"
              : "pb-2 text-sm text-foreground-muted"
          }
        >
          {inbox.warning ?? inbox.empty}
        </Text>
      )}
      {expanded &&
        inbox.groups.map((group) => (
          <InboxGroup key={group.key} inbox={inbox} group={group} onOpenThread={onOpenThread} />
        ))}
    </View>
  );
}

function InboxGroup({
  inbox,
  group,
  onOpenThread,
}: {
  readonly inbox: WorkInbox;
  readonly group: WorkInbox["groups"][number];
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const attention = group.key === "attention";
  const [expanded, setExpanded] = useState(group.key === inbox.initialGroup);
  return (
    <View>
      {inbox.assistant && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-11 flex-row items-center gap-2 active:opacity-60"
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text
            className={
              attention
                ? "flex-1 font-t3-medium text-sm text-warning-foreground"
                : "flex-1 font-t3-medium text-sm text-foreground"
            }
          >
            {group.label}
          </Text>
          <Text className="text-sm text-foreground-muted">{group.rows.length}</Text>
        </Pressable>
      )}
      {(!inbox.assistant || expanded) &&
        group.rows.map(
          ({
            key,
            thread,
            environment,
            title,
            workId,
            reason,
            progress,
            notionUrl,
            previousUrl,
          }) => (
            <View key={key} className="gap-1 border-b border-border-subtle py-2">
              {environment && <Text className="text-xs text-foreground-muted">{environment}</Text>}
              <Text className="font-t3-medium text-base text-foreground">
                {workId !== null ? `#${workId}  ${title}` : title}
              </Text>
              {!!reason && <Text className="text-sm text-foreground">{reason}</Text>}
              {!!progress && <Text className="text-sm text-foreground-muted">{progress}</Text>}
              <View className="flex-row flex-wrap gap-5">
                {thread && (
                  <Pressable
                    accessibilityRole="button"
                    className="min-h-11 justify-center active:opacity-60"
                    onPress={() => onOpenThread(thread)}
                  >
                    <Text className="font-t3-medium text-sm text-primary">{inbox.openLabel}</Text>
                  </Pressable>
                )}
                {previousUrl && (
                  <Pressable
                    accessibilityRole="link"
                    className="min-h-11 justify-center active:opacity-60"
                    onPress={() => void tryOpenExternalUrl(previousUrl)}
                  >
                    <Text className="font-t3-medium text-sm text-primary">{inbox.openLabel}</Text>
                  </Pressable>
                )}
                {notionUrl && (
                  <Pressable
                    accessibilityRole="link"
                    className="min-h-11 justify-center active:opacity-60"
                    onPress={() => void tryOpenExternalUrl(notionUrl)}
                  >
                    <Text className="text-sm text-primary">{inbox.taskLabel}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ),
        )}
    </View>
  );
}
