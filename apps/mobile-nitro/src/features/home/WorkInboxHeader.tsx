import { swarmLinks } from "@t3tools/client-runtime/swarm-desk";
import type { WorkInbox } from "@t3tools/client-runtime/state/thread-inbox";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { openUrl } from "../../platform/native.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";

export function SwarmLinks({ address }: { readonly address: string }) {
  const m = useMessages();
  const theme = useTheme();
  const links = swarmLinks(address);
  if (!links.length) return null;
  return (
    <View
      layout={{
        alignSelf: "stretch",
        paddingLeft: 20,
        paddingRight: 20,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      {links.map(({ href, label }) => (
        <Pressable
          key={href}
          onPress={() => openUrl(href)}
          layout={{
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            minHeight: 44,
          }}
        >
          <Text
            fontSize={14}
            fontWeight="medium"
            color={theme.foreground}
            layout={{ flexShrink: 1 }}
          >
            {m(label)}
          </Text>
          <Icon name="arrow.up.right" size={13} color={theme.muted} />
        </Pressable>
      ))}
    </View>
  );
}

export function WorkInboxHeader({ inbox }: { readonly inbox: WorkInbox }) {
  const theme = useTheme();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const { assistant } = inbox;
  const [expanded, setExpanded] = useState(false);
  const openAssistant = async () => {
    if (!assistant || opening) return;
    setOpening(true);
    setFailed(false);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.openWorkAssistant,
      {
        environmentId: assistant.environmentId,
        input: { threadId: assistant.threadId, title: assistant.title, source: "mobile" },
      },
      { reportFailure: false },
    );
    setOpening(false);
    if (result._tag === "Success") openAppLink({ kind: "thread", ...result.value });
    else setFailed(true);
  };
  return (
    <View layout={{ paddingLeft: 20, paddingRight: 20 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <Pressable
          onPress={() => setExpanded(!expanded)}
          layout={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
        >
          <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
          <Text
            fontSize={16}
            fontWeight="medium"
            color={theme.foreground}
            layout={{ flexShrink: 1 }}
          >
            {inbox.title}
          </Text>
          {(!expanded || !assistant) && inbox.items.length > 0 ? (
            <Text fontSize={14} color={theme.warningForeground}>
              {String(inbox.items.length)}
            </Text>
          ) : null}
          {!expanded && inbox.warning ? (
            <Icon name="exclamationmark.triangle" size={14} color={theme.warningForeground} />
          ) : null}
        </Pressable>
        {assistant ? (
          <Pressable
            disabled={opening}
            onPress={() => void openAssistant()}
            layout={{
              maxWidth: "45%",
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              minHeight: 44,
            }}
          >
            <Icon name="bubble.left" size={15} color={theme.muted} />
            <Text fontSize={14} color={theme.muted} layout={{ flexShrink: 1 }}>
              {assistant.title}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {assistant && failed ? (
        <Text fontSize={13} color={theme.warningForeground}>
          {inbox.failed}
        </Text>
      ) : null}
      {expanded && (inbox.warning || !inbox.groups.length) ? (
        <Text fontSize={13} color={inbox.warning ? theme.warningForeground : theme.muted}>
          {inbox.warning ?? inbox.empty}
        </Text>
      ) : null}
      {expanded &&
        inbox.groups.map((group) => <InboxGroup key={group.key} group={group} inbox={inbox} />)}
    </View>
  );
}

function InboxGroup({
  inbox,
  group,
}: {
  readonly inbox: WorkInbox;
  readonly group: WorkInbox["groups"][number];
}) {
  const theme = useTheme();
  const attention = group.key === "attention";
  const [expanded, setExpanded] = useState(group.key === inbox.initialGroup);
  return (
    <View>
      {inbox.assistant ? (
        <Pressable
          onPress={() => setExpanded(!expanded)}
          layout={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
        >
          <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
          <Text
            fontSize={14}
            fontWeight="medium"
            color={attention ? theme.warningForeground : theme.foreground}
            layout={{ flex: 1 }}
          >
            {group.label}
          </Text>
          <Text fontSize={14} color={theme.muted}>
            {String(group.rows.length)}
          </Text>
        </Pressable>
      ) : null}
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
            previousUrl,
            notionUrl,
          }) => (
            <View key={key} layout={{ gap: 4, paddingTop: 8, paddingBottom: 8 }}>
              {environment ? (
                <Text fontSize={12} color={theme.muted}>
                  {environment}
                </Text>
              ) : null}
              <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                {workId !== null ? `#${workId}  ${title}` : title}
              </Text>
              {reason ? (
                <Text fontSize={14} color={theme.foreground}>
                  {reason}
                </Text>
              ) : null}
              {progress ? (
                <Text fontSize={14} color={theme.muted}>
                  {progress}
                </Text>
              ) : null}
              <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 20 }}>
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
                {previousUrl ? (
                  <Pressable
                    layout={{ minHeight: 44, justifyContent: "center" }}
                    onPress={() => openUrl(previousUrl)}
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
          ),
        )}
    </View>
  );
}
