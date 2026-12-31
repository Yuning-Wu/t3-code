import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { OpenThread } from "./HostPressurePill";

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
  if (assistant) {
    const show = async () => {
      if (opening) return;
      setOpening(true);
      setFailed(false);
      const result = await open({
        environmentId: assistant.environmentId,
        input: { threadId: assistant.threadId, title: inbox.title, source: "mobile" },
      });
      setOpening(false);
      if (result._tag === "Success") onOpenAssistant(result.value);
      else setFailed(true);
    };
    return (
      <View className="px-5">
        <Pressable
          accessibilityRole="button"
          disabled={opening}
          onPress={() => void show()}
          className="min-h-12 flex-row items-center gap-2 active:opacity-60"
        >
          <SymbolView
            name="square.grid.2x2"
            size={18}
            tintColorClassName="accent-primary"
            type="monochrome"
          />
          <Text className="flex-1 font-t3-medium text-base text-foreground">{inbox.title}</Text>
          {inbox.items.length > 0 && (
            <Text className="text-sm text-warning-foreground">
              {inbox.needsYou} {inbox.items.length}
            </Text>
          )}
          <SymbolView
            name="chevron.right"
            size={13}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {failed && (
          <Text accessibilityRole="alert" className="pb-2 text-sm text-warning-foreground">
            {inbox.failed}
          </Text>
        )}
        {failed && inbox.items.length > 0 ? (
          <NeedsYou inbox={inbox} onOpenThread={onOpenThread} />
        ) : null}
      </View>
    );
  }
  return <NeedsYou inbox={inbox} onOpenThread={onOpenThread} />;
}

function NeedsYou({
  inbox,
  onOpenThread,
}: {
  readonly inbox: WorkInbox;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="px-5">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 flex-row items-center gap-2 active:opacity-60"
        onPress={() => setExpanded(!expanded)}
      >
        <Text className="flex-1 font-t3-medium text-sm text-foreground">{inbox.needsYou}</Text>
        <Text className="text-sm text-warning-foreground">{inbox.items.length || "!"}</Text>
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
          style={{ transform: [{ rotate: expanded ? "0deg" : "-90deg" }] }}
        />
      </Pressable>
      {expanded && inbox.warning && (
        <Text className="pb-2 text-sm text-warning-foreground">{inbox.warning}</Text>
      )}
      {expanded &&
        inbox.items.map(
          ({ key, thread, environment, title, reason, progress, notionUrl, previousUrl }) => (
            <View key={key} className="gap-1 border-b border-border-subtle py-2">
              {environment && <Text className="text-xs text-foreground-muted">{environment}</Text>}
              <Text className="font-t3-medium text-base text-foreground">{title}</Text>
              <Text className="text-sm text-foreground">{reason}</Text>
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
