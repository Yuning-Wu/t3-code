import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  assistantEnvironmentKey,
  assistantSelectionAtom,
  buildAssistantBoard,
  toggleAssistantTask,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { useOpenThread } from "./thread-inspector-navigation";

export function WorkAssistantBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly top: number;
  readonly compact: boolean;
  readonly welcome: boolean;
  readonly locked: boolean;
}) {
  const m = useMessages();
  const openThread = useOpenThread();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.assistantBoardSources(assistantEnvironmentKey(props.environmentId, threads)),
  );
  const [expanded, setExpanded] = useState(props.welcome);
  const [tasks, setTasks] = useAtom(assistantSelectionAtom(props.threadKey));
  const board = buildAssistantBoard(sources, threads, m);
  if (!board) return null;
  const { groups, warning } = board;
  if (!groups.length && !props.welcome && !warning && !tasks.length) return null;
  return (
    <View className="shrink-0 border-b border-border-subtle px-4" style={{ paddingTop: props.top }}>
      {groups.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 flex-row items-center gap-2 active:opacity-60"
          onPress={() => setExpanded(!expanded)}
        >
          <Text className="font-t3-medium text-base text-foreground">{board.overview}</Text>
          <View className="flex-1 flex-row flex-wrap justify-end gap-x-3 py-1">
            {board.summary.map(({ key, text }) => (
              <Text
                key={key}
                className={
                  key === "attention"
                    ? "text-right text-sm text-warning-foreground"
                    : key === "today"
                      ? "text-right text-sm text-primary-text"
                      : "text-right text-sm text-foreground-muted"
                }
              >
                {text}
              </Text>
            ))}
          </View>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={14}
            type="monochrome"
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      )}
      {!expanded &&
        board.shortcuts.map(({ thread, label }) => (
          <Pressable
            key={JSON.stringify([thread.environmentId, thread.id])}
            accessibilityRole="link"
            className="min-h-11 flex-row items-center gap-2 active:opacity-60"
            onPress={() => openThread({ environmentId: thread.environmentId, threadId: thread.id })}
          >
            <Text className="shrink text-sm text-primary-text" numberOfLines={1}>
              {label}
            </Text>
            <SymbolView
              name="arrow.up.right"
              size={16}
              type="monochrome"
              tintColorClassName="accent-primary-text"
            />
          </Pressable>
        ))}
      {warning ? (
        <Text className="py-2 text-sm text-warning-foreground">{warning}</Text>
      ) : !groups.length ? (
        <Text className="py-3 text-sm text-foreground-muted">{board.empty}</Text>
      ) : null}
      {expanded && groups.length > 0 && (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={{ maxHeight: props.compact ? 132 : props.welcome ? 300 : 244, flexGrow: 0 }}
        >
          {board.hint && <Text className="pb-2 text-sm text-foreground-muted">{board.hint}</Text>}
          {groups.map((group) => (
            <View key={group.key}>
              <Text
                className={
                  group.key === "attention"
                    ? "py-2 font-t3-medium text-sm text-warning-foreground"
                    : group.key === "today"
                      ? "py-2 font-t3-medium text-sm text-primary-text"
                      : "py-2 font-t3-medium text-sm text-foreground"
                }
              >
                {group.label} {group.rows.length}
              </Text>
              {group.rows.map((row) => {
                const { key, workId, openOnly, title, detail, thread, previousUrl, notionUrl } =
                  row;
                const href = previousUrl ?? notionUrl;
                const openLabel = thread || previousUrl ? board.openLabel : board.taskLabel;
                const selected = tasks.some((task) => task.workId === workId);
                const openOriginal = () => {
                  if (thread)
                    openThread({ environmentId: thread.environmentId, threadId: thread.id });
                  else if (href) void tryOpenExternalUrl(href);
                };
                return (
                  <View
                    key={key}
                    className="min-h-14 flex-row items-center gap-1 border-t border-border-subtle"
                  >
                    <Pressable
                      accessibilityRole={openOnly ? "button" : "checkbox"}
                      accessibilityState={openOnly ? {} : { checked: selected }}
                      disabled={openOnly ? !thread && !href : props.locked}
                      accessibilityHint={openOnly ? openLabel : (board.hint ?? undefined)}
                      className="flex-1 flex-row items-start gap-2 py-3 active:opacity-60"
                      onPress={
                        openOnly
                          ? openOriginal
                          : () => setTasks((current) => toggleAssistantTask(current, row))
                      }
                    >
                      {!openOnly && (
                        <SymbolView
                          name={selected ? "checkmark.circle.fill" : "circle"}
                          size={20}
                          type="monochrome"
                          tintColorClassName={
                            selected ? "accent-primary-text" : "accent-foreground-muted"
                          }
                        />
                      )}
                      <View className="flex-1 gap-1">
                        <Text className="font-t3-medium text-base text-foreground">
                          {workId !== null ? `#${workId}  ${title}` : title}
                        </Text>
                        {detail ? (
                          <Text
                            numberOfLines={selected ? undefined : 2}
                            className="text-sm text-foreground-muted"
                          >
                            {detail}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {(thread || href) && (
                      <Pressable
                        accessibilityRole={thread ? "button" : "link"}
                        accessibilityLabel={`${openLabel} · ${title}`}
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
        </ScrollView>
      )}
      {tasks.length > 0 && !props.locked && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
          {tasks.map((task) => (
            <Pressable
              key={task.workId}
              accessibilityRole="button"
              accessibilityLabel={`${board.remove} #${task.workId} ${task.title}`}
              className="mr-2 min-h-11 max-w-64 flex-row items-center gap-2 active:opacity-60"
              onPress={() => setTasks((current) => toggleAssistantTask(current, task))}
            >
              <Text className="shrink font-t3-medium text-sm text-primary-text" numberOfLines={1}>
                {`#${task.workId}  ${task.title}`}
              </Text>
              <SymbolView
                name="xmark.circle.fill"
                size={16}
                type="monochrome"
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
