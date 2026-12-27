import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

export function WorkInboxHeader({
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
        <Text className="flex-1 font-t3-medium text-sm text-foreground">{inbox.title}</Text>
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
        inbox.items.map(({ key, thread, environment, title, reason, progress, notionUrl }) => (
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
        ))}
    </View>
  );
}
