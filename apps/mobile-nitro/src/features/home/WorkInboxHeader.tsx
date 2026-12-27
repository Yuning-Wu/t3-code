import type { WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { openUrl } from "../../platform/native.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";

export function WorkInboxHeader({ inbox }: { readonly inbox: WorkInbox }) {
  const theme = useTheme();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const { assistant } = inbox;
  if (assistant) {
    const show = async () => {
      if (opening) return;
      setOpening(true);
      setFailed(false);
      const result = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.openWorkAssistant,
        {
          environmentId: assistant.environmentId,
          input: { threadId: assistant.threadId, title: inbox.title, source: "mobile" },
        },
        { reportFailure: false },
      );
      setOpening(false);
      if (result._tag === "Success") openAppLink({ kind: "thread", ...result.value });
      else setFailed(true);
    };
    return (
      <View layout={{ paddingLeft: 20, paddingRight: 20 }}>
        <Pressable
          onPress={() => void show()}
          layout={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 }}
        >
          <Icon name="bubble.left.and.bubble.right" size={18} color={theme.primary} />
          <Text fontSize={16} fontWeight="medium" color={theme.foreground} layout={{ flex: 1 }}>
            {inbox.title}
          </Text>
          {inbox.items.length > 0 ? (
            <Text
              fontSize={14}
              color={theme.warningForeground}
            >{`${inbox.needsYou} ${inbox.items.length}`}</Text>
          ) : null}
          <Icon name="chevron.right" size={13} color={theme.muted} />
        </Pressable>
        {failed ? (
          <Text fontSize={13} color={theme.warningForeground}>
            {inbox.failed}
          </Text>
        ) : null}
        {failed && inbox.items.length > 0 ? <NeedsYou inbox={inbox} /> : null}
      </View>
    );
  }
  return <NeedsYou inbox={inbox} />;
}

function NeedsYou({ inbox }: { readonly inbox: WorkInbox }) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20 }}>
      <Pressable
        onPress={() => setExpanded(!expanded)}
        layout={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
      >
        <Text fontSize={14} fontWeight="medium" color={theme.foreground} layout={{ flex: 1 }}>
          {inbox.needsYou}
        </Text>
        <Text fontSize={14} color={theme.warningForeground}>
          {String(inbox.items.length || "!")}
        </Text>
        <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
      </Pressable>
      {expanded && inbox.warning ? (
        <Text fontSize={13} color={theme.warningForeground}>
          {inbox.warning}
        </Text>
      ) : null}
      {expanded &&
        inbox.items.map(({ key, thread, environment, title, reason, progress, notionUrl }) => (
          <View key={key} layout={{ gap: 4, paddingTop: 8, paddingBottom: 8 }}>
            {environment ? (
              <Text fontSize={12} color={theme.muted}>
                {environment}
              </Text>
            ) : null}
            <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
              {title}
            </Text>
            <Text fontSize={14} color={theme.foreground}>
              {reason}
            </Text>
            {progress ? (
              <Text fontSize={14} color={theme.muted}>
                {progress}
              </Text>
            ) : null}
            <View layout={{ flexDirection: "row", gap: 20 }}>
              {thread ? (
                <Pressable
                  layout={{ minHeight: 44, justifyContent: "center" }}
                  onPress={() =>
                    openAppLink({
                      kind: "thread",
                      environmentId: thread.environmentId,
                      threadId: thread.id,
                    })
                  }
                >
                  <Text fontSize={14} fontWeight="medium" color={theme.primary}>
                    {inbox.openLabel}
                  </Text>
                </Pressable>
              ) : null}
              {notionUrl ? (
                <Pressable
                  layout={{ minHeight: 44, justifyContent: "center" }}
                  onPress={() => openUrl(notionUrl)}
                >
                  <Text fontSize={14} color={theme.primary}>
                    {inbox.taskLabel}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
          </View>
        ))}
    </View>
  );
}
