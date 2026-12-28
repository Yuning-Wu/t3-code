import { useAtomValue } from "@effect/atom-react";
import {
  assistantEnvironmentKey,
  buildAssistantBoard,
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
  readonly welcome: boolean;
  readonly onDiscuss: (title: string) => boolean;
}) {
  const m = useMessages();
  const openThread = useOpenThread();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [open, setOpen] = useState<boolean | null>(null);
  const board = buildAssistantBoard(sources, threads, m);
  if (!board) return null;
  const { groups, warning } = board;
  const expanded = !props.compact && (open ?? props.welcome);
  if (!groups.length && !props.welcome && !warning) return null;
  return (
    <View className="shrink-0 border-b border-border-subtle px-4" style={{ paddingTop: props.top }}>
      {groups.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 flex-row items-center gap-2 active:opacity-60"
          onPress={() => {
            if (props.compact) Keyboard.dismiss();
            setOpen(!expanded);
          }}
        >
          <Text className="font-t3-medium text-sm text-foreground">{board.overview}</Text>
          <Text
            numberOfLines={1}
            className={
              board.needsInput
                ? "flex-1 text-right text-xs text-warning-foreground"
                : "flex-1 text-right text-xs text-foreground-muted"
            }
          >
            {expanded ? null : board.summary}
          </Text>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            type="monochrome"
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      )}
      {warning ? (
        <Text className="py-2 text-xs text-warning-foreground">{warning}</Text>
      ) : !groups.length ? (
        <Text className="py-3 text-sm text-foreground-muted">{board.empty}</Text>
      ) : null}
      {expanded && groups.length > 0 && (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={{ maxHeight: props.welcome ? 276 : 184, flexGrow: 0 }}
        >
          {groups.map((group) => (
            <View key={group.key}>
              <Text
                className={
                  group.key === "attention"
                    ? "py-1 font-t3-medium text-xs text-warning-foreground"
                    : "py-1 font-t3-medium text-xs text-foreground-muted"
                }
              >
                {group.label} {group.rows.length}
              </Text>
              {group.rows.map(({ key, openOnly, title, detail, thread, notionUrl }) => {
                const openOriginal = () => {
                  if (thread)
                    openThread({ environmentId: thread.environmentId, threadId: thread.id });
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
                        openOnly
                          ? thread
                            ? board.openLabel
                            : board.taskLabel
                          : (board.hint ?? undefined)
                      }
                      className="flex-1 gap-0.5 py-2 active:opacity-60"
                      onPress={() => {
                        if (openOnly) return openOriginal();
                        if (props.onDiscuss(title)) setOpen(false);
                      }}
                    >
                      <Text numberOfLines={1} className="font-t3-medium text-base text-foreground">
                        {title}
                      </Text>
                      {detail ? (
                        <Text numberOfLines={2} className="text-sm text-foreground-muted">
                          {detail}
                        </Text>
                      ) : null}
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
            </View>
          ))}
          {board.hint && <Text className="py-2 text-xs text-foreground-muted">{board.hint}</Text>}
        </ScrollView>
      )}
    </View>
  );
}
