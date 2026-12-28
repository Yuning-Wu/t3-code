import { useAtomValue } from "@effect/atom-react";
import {
  assistantDraft,
  assistantEnvironmentKey,
  buildAssistantBoard,
} from "@t3tools/client-runtime/state/thread-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { useState } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { openUrl } from "../../platform/native.ts";
import { readComposerDraft } from "../../state/composerDrafts.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { queueComposerDraft, useComposerQuoteLocked } from "./Composer.tsx";

export function WorkAssistantBoard({
  threadRef,
  welcome,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly welcome: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(threadRef.environmentId, threads)),
  );
  const [open, setOpen] = useState<boolean | null>(null);
  const board = buildAssistantBoard(sources, threads, m);
  const locked = useComposerQuoteLocked(threadRef);
  if (!board) return null;
  const { groups, warning } = board;
  const expanded = open ?? welcome;
  if (!groups.length && !welcome && !warning) return null;
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 4 }}>
      {groups.length > 0 ? (
        <Pressable
          onPress={() => setOpen(!expanded)}
          layout={{ flexDirection: "row", gap: 8, alignItems: "center", minHeight: 44 }}
        >
          <Text fontSize={14} color={theme.foreground} fontWeight="medium">
            {board.overview}
          </Text>
          <Text
            fontSize={13}
            color={board.needsInput ? theme.warningForeground : theme.muted}
            numberOfLines={1}
            layout={{ flex: 1 }}
            textAlign="end"
          >
            {expanded ? "" : board.summary}
          </Text>
          <Icon name={expanded ? "chevron.up" : "chevron.down"} size={12} color={theme.muted} />
        </Pressable>
      ) : null}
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
              welcome ? 276 : 184,
              groups.reduce(
                (height, group) => height + 26 + group.rows.length * 62,
                board.hint ? 36 : 0,
              ),
            ),
          }}
        >
          <ScrollViewContent>
            {groups.map((group) => (
              <View key={group.key}>
                <Text
                  fontSize={13}
                  color={group.key === "attention" ? theme.warningForeground : theme.muted}
                  fontWeight="medium"
                  layout={{ paddingTop: 4, paddingBottom: 4 }}
                >
                  {`${group.label} ${group.rows.length}`}
                </Text>
                {group.rows.map(({ key, openOnly, title, detail, thread, notionUrl }) => {
                  const openOriginal = () => {
                    if (thread)
                      openAppLink({
                        kind: "thread",
                        environmentId: thread.environmentId,
                        threadId: thread.id,
                      });
                    else if (notionUrl) openUrl(notionUrl);
                  };
                  return (
                    <View
                      key={key}
                      layout={{ flexDirection: "row", gap: 4, alignItems: "center", minHeight: 62 }}
                    >
                      <Pressable
                        disabled={openOnly ? !thread && !notionUrl : locked}
                        layout={{ flex: 1, minHeight: 50, gap: 3, justifyContent: "center" }}
                        onPress={() => {
                          if (openOnly) return openOriginal();
                          const draft = readComposerDraft(
                            `${threadRef.environmentId}:${threadRef.threadId}`,
                          ).text;
                          queueComposerDraft(threadRef, assistantDraft(title, draft), "append");
                          setOpen(false);
                        }}
                      >
                        <Text
                          fontSize={16}
                          color={theme.foreground}
                          fontWeight="medium"
                          numberOfLines={1}
                        >
                          {title}
                        </Text>
                        {detail ? (
                          <Text fontSize={14} color={theme.muted} numberOfLines={2}>
                            {detail}
                          </Text>
                        ) : null}
                      </Pressable>
                      {thread || notionUrl ? (
                        <Pressable
                          accessibilityTitle={thread ? board.openLabel : board.taskLabel}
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
            {board.hint ? (
              <Text fontSize={12} color={theme.muted} layout={{ paddingTop: 4, paddingBottom: 4 }}>
                {board.hint}
              </Text>
            ) : null}
          </ScrollViewContent>
        </ScrollView>
      ) : null}
    </View>
  );
}
