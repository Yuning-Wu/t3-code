import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  assistantSelectionAtom,
  toggleAssistantTask,
  assistantEnvironmentKey,
  buildAssistantBoard,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { useState } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { openUrl } from "../../platform/native.ts";
import { useQueuedRunEdit } from "../../state/threadRun.ts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { serverEnvironment } from "../../state/server.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useComposerQuoteLocked } from "./Composer.tsx";

export function WorkAssistantBoard({
  threadRef,
  welcome,
  locked,
}: {
  readonly locked: boolean;
  readonly threadRef: ScopedThreadRef;
  readonly welcome: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.assistantBoardSources(
      assistantEnvironmentKey(threadRef.environmentId, threads),
    ),
  );
  const [expanded, setOpen] = useState(welcome);
  const [tasks, setTasks] = useAtom(assistantSelectionAtom(scopedThreadKey(threadRef)));
  const board = buildAssistantBoard(sources, threads, m);
  const editing = useQueuedRunEdit(threadRef) !== null;
  const dictating = useComposerQuoteLocked(threadRef);
  if (!board) return null;
  const { groups, warning } = board;
  if (!groups.length && !welcome && !warning && !tasks.length) return null;
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 4 }}>
      {groups.length > 0 ? (
        <Pressable
          onPress={() => setOpen(!expanded)}
          layout={{ flexDirection: "row", gap: 8, alignItems: "center", minHeight: 44 }}
        >
          <Text fontSize={16} color={theme.foreground} fontWeight="medium">
            {board.overview}
          </Text>
          <View
            layout={{
              flex: 1,
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              columnGap: 12,
              paddingTop: 4,
              paddingBottom: 4,
            }}
          >
            {board.summary.map(({ key, text }) => (
              <Text
                key={key}
                fontSize={14}
                color={
                  key === "attention"
                    ? theme.warningForeground
                    : key === "today"
                      ? theme.primaryText
                      : theme.muted
                }
                textAlign="end"
              >
                {text}
              </Text>
            ))}
          </View>
          <Icon name={expanded ? "chevron.up" : "chevron.down"} size={12} color={theme.muted} />
        </Pressable>
      ) : null}
      {!expanded &&
        board.shortcuts.map(({ thread, label }) => (
          <Pressable
            key={JSON.stringify([thread.environmentId, thread.id])}
            layout={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 8 }}
            onPress={() =>
              openAppLink({
                kind: "thread",
                environmentId: thread.environmentId,
                threadId: thread.id,
              })
            }
          >
            <Text fontSize={14} color={theme.primaryText} numberOfLines={1} layout={{ flex: 1 }}>
              {label}
            </Text>
            <Icon name="arrow.up.right" size={14} color={theme.primaryText} />
          </Pressable>
        ))}
      {warning || !groups.length ? (
        <Text
          color={warning ? theme.warningForeground : theme.muted}
          fontSize={13}
          layout={{ paddingTop: 6, paddingBottom: 6 }}
        >
          {warning ?? board.empty}
        </Text>
      ) : null}
      {expanded && groups.length ? (
        <ScrollView
          layout={{
            height: Math.min(
              welcome ? 300 : 222,
              groups.reduce(
                (height, group) => height + 36 + group.rows.length * 78,
                board.hint ? 36 : 0,
              ),
            ),
          }}
        >
          <ScrollViewContent>
            {board.hint ? (
              <Text fontSize={14} color={theme.muted} layout={{ paddingBottom: 8 }}>
                {board.hint}
              </Text>
            ) : null}
            {groups.map((group) => (
              <View key={group.key}>
                <Text
                  fontSize={14}
                  color={
                    group.key === "attention"
                      ? theme.warningForeground
                      : group.key === "today"
                        ? theme.primaryText
                        : theme.foreground
                  }
                  fontWeight="medium"
                  layout={{ paddingTop: 4, paddingBottom: 4 }}
                >
                  {`${group.label} ${group.rows.length}`}
                </Text>
                {group.rows.map((row) => {
                  const { key, openOnly, workId, title, detail, thread, previousUrl, notionUrl } =
                    row;
                  const href = previousUrl ?? notionUrl;
                  const selected = tasks.some((task) => task.workId === workId);
                  const openOriginal = () => {
                    if (thread)
                      openAppLink({
                        kind: "thread",
                        environmentId: thread.environmentId,
                        threadId: thread.id,
                      });
                    else if (href) openUrl(href);
                  };
                  return (
                    <View
                      key={key}
                      layout={{ flexDirection: "row", gap: 4, alignItems: "center", minHeight: 62 }}
                    >
                      <Pressable
                        disabled={openOnly ? !thread && !href : locked || editing || dictating}
                        layout={{
                          flex: 1,
                          minHeight: 56,
                          gap: 8,
                          flexDirection: "row",
                          paddingTop: 10,
                          paddingBottom: 10,
                        }}
                        onPress={
                          openOnly
                            ? openOriginal
                            : () => setTasks((current) => toggleAssistantTask(current, row))
                        }
                      >
                        {!openOnly ? (
                          <Icon
                            name={selected ? "checkmark.circle.fill" : "circle"}
                            size={20}
                            color={selected ? theme.primaryText : theme.iconMuted}
                          />
                        ) : null}
                        <View layout={{ flex: 1, gap: 4 }}>
                          <Text fontSize={16} color={theme.foreground} fontWeight="medium">
                            {workId !== null ? `#${workId}  ${title}` : title}
                          </Text>
                          {detail ? (
                            <Text
                              fontSize={14}
                              color={theme.secondary}
                              numberOfLines={selected ? 0 : 2}
                            >
                              {detail}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                      {thread || href ? (
                        <Pressable
                          accessibilityTitle={
                            thread || previousUrl ? board.openLabel : board.taskLabel
                          }
                          layout={{
                            width: 44,
                            minHeight: 44,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                          onPress={openOriginal}
                        >
                          <Icon name="arrow.up.right" size={16} color={theme.muted} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : null}
      {tasks.length > 0 && !locked && !editing ? (
        <ScrollView layout={{ flex: undefined, flexDirection: "row", height: 44 }}>
          <ScrollViewContent layout={{ flexDirection: "row", gap: 10 }}>
            {tasks.map((task) => (
              <Pressable
                key={task.workId}
                accessibilityTitle={`${board.remove} #${task.workId} ${task.title}`}
                disabled={dictating}
                layout={{
                  height: 44,
                  maxWidth: 240,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
                onPress={() => setTasks((current) => toggleAssistantTask(current, task))}
              >
                <Text
                  fontSize={14}
                  fontWeight="medium"
                  color={theme.primaryText}
                  numberOfLines={1}
                  layout={{ flexShrink: 1 }}
                >
                  {`#${task.workId}  ${task.title}`}
                </Text>
                <Icon name="xmark" size={14} color={theme.iconMuted} />
              </Pressable>
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : null}
    </View>
  );
}
