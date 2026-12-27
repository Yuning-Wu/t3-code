import { useAtomValue } from "@effect/atom-react";
import {
  assistantDraft,
  assistantEnvironmentKey,
  buildAssistantBoard,
  type AssistantTab,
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

export function WorkAssistantBoard({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const sources = useAtomValue(
    serverEnvironment.workInboxAcross(assistantEnvironmentKey(threadRef.environmentId, threads)),
  );
  const [tab, select] = useState<AssistantTab>("auto");
  const board = buildAssistantBoard(sources, threads, m, tab);
  const locked = useComposerQuoteLocked(threadRef);
  if (!board) return null;
  const { selected } = board;
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 4 }}>
      <View layout={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12 }}>
        {board.groups.map((group) => (
          <Pressable
            key={group.key}
            onPress={() => select(selected === group ? null : group.key)}
            layout={{ flexDirection: "row", gap: 4, alignItems: "center", minHeight: 44 }}
          >
            <Text
              fontSize={14}
              color={selected === group ? theme.primary : theme.muted}
              fontWeight="medium"
            >
              {group.label}
            </Text>
            <Text
              fontSize={13}
              color={group.key === "attention" ? theme.warningForeground : theme.muted}
            >
              {String(group.rows.length)}
            </Text>
            {selected === group ? <Icon name="chevron.down" size={11} color={theme.muted} /> : null}
          </Pressable>
        ))}
      </View>
      {board.warning ? (
        <Text color={theme.warningForeground} fontSize={13}>
          {board.warning}
        </Text>
      ) : null}
      {selected ? (
        <ScrollView
          key={selected.key}
          layout={{ height: Math.min(144, selected.rows.length * 64) }}
        >
          <ScrollViewContent>
            {selected.rows.map(({ key, openOnly, title, reason, progress, thread, notionUrl }) => {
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
                      select(null);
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
                    <Text fontSize={14} color={theme.muted} numberOfLines={2}>
                      {[reason, progress].filter(Boolean).join(" · ")}
                    </Text>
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
          </ScrollViewContent>
        </ScrollView>
      ) : null}
      {selected || !board.groups.length ? (
        <Text fontSize={12} color={theme.muted} layout={{ paddingTop: 3, paddingBottom: 3 }}>
          {board.hint}
        </Text>
      ) : null}
    </View>
  );
}
