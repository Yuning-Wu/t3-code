import { useAtomValue } from "@effect/atom-react";
import {
  assistantEnvironmentKey,
  buildAssistantBoard,
  type AssistantTab,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { useOpenThread } from "./thread-inspector-navigation";

export function WorkAssistantBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly top: number;
  readonly compact: boolean;
  readonly onDiscuss: (title: string) => boolean;
}) {
  const m = useMessages();
  const openThread = useOpenThread();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [tab, select] = useState<AssistantTab>("auto");
  const board = buildAssistantBoard(sources, threads, m, props.compact ? null : tab);
  if (!board) return null;
  const { selected } = board;
  return (
    <View
      className="shrink-0 border-b border-border-subtle px-4 pb-1"
      style={{ paddingTop: props.top }}
    >
      {board.groups.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0 }}
        >
          {board.groups.map((group) => (
            <Pressable
              key={group.key}
              accessibilityRole="button"
              accessibilityState={{ expanded: group === selected }}
              className="mr-3 min-h-11 flex-row items-center gap-1 active:opacity-60"
              onPress={() => {
                if (props.compact) Keyboard.dismiss();
                select(group === selected ? null : group.key);
              }}
            >
              <Text
                className={
                  group === selected
                    ? "font-t3-medium text-sm text-primary"
                    : "text-sm text-foreground-muted"
                }
              >
                {group.label}
              </Text>
              <Text
                className={
                  group.key === "attention"
                    ? "font-t3-medium text-sm text-warning-foreground"
                    : "text-sm text-foreground-muted"
                }
              >
                {group.rows.length}
              </Text>
              {selected === group && (
                <SymbolView
                  name="chevron.down"
                  size={11}
                  type="monochrome"
                  tintColorClassName="accent-foreground-muted"
                />
              )}
            </Pressable>
          ))}
        </ScrollView>
      )}
      {board.warning && (
        <Text className="pb-1 text-xs text-warning-foreground">{board.warning}</Text>
      )}
      {selected && (
        <ScrollView
          key={selected.key}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={{ maxHeight: 145, flexGrow: 0 }}
        >
          {selected.rows.map(({ key, openOnly, title, reason, progress, thread, notionUrl }) => {
            const openOriginal = () => {
              if (thread) openThread({ environmentId: thread.environmentId, threadId: thread.id });
              else if (notionUrl) void tryOpenExternalUrl(notionUrl);
            };
            return (
              <View
                key={key}
                className="min-h-14 flex-row items-center gap-1 border-t border-border-subtle"
              >
                <Pressable
                  accessibilityRole="button"
                  disabled={openOnly && !thread && !notionUrl}
                  accessibilityHint={
                    openOnly ? (thread ? board.openLabel : board.taskLabel) : board.hint
                  }
                  className="flex-1 gap-0.5 py-2 active:opacity-60"
                  onPress={() => {
                    if (openOnly) return openOriginal();
                    if (props.onDiscuss(title)) select(null);
                  }}
                >
                  <Text numberOfLines={1} className="font-t3-medium text-base text-foreground">
                    {title}
                  </Text>
                  <Text numberOfLines={2} className="text-sm text-foreground-muted">
                    {[reason, progress].filter(Boolean).join(" · ")}
                  </Text>
                </Pressable>
                {(thread || notionUrl) && (
                  <Pressable
                    accessibilityRole={thread ? "button" : "link"}
                    accessibilityLabel={thread ? board.openLabel : board.taskLabel}
                    className="size-11 items-center justify-center active:opacity-60"
                    onPress={openOriginal}
                  >
                    <SymbolView
                      name="arrow.up.right"
                      size={17}
                      type="monochrome"
                      tintColorClassName="accent-foreground-muted"
                    />
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}
      {(selected || !board.groups.length) && !props.compact && (
        <Text className="py-1 text-xs text-foreground-muted">{board.hint}</Text>
      )}
    </View>
  );
}
