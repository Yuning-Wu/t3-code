import {
  focusedWorkGroup,
  workInboxCopy,
  workTaskPreview,
  type WorkInbox,
} from "@t3tools/client-runtime/state/thread-inbox";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Icon } from "../../ui/Icon.tsx";
import { ChipRow } from "../../ui/MenuChips.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { colorWithAlpha, useTheme } from "../../ui/theme.ts";
import { alert } from "../../ui/uikit.ts";

const ACTION = { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 } as const;
const RAIL = { ...ACTION, minHeight: 48, marginTop: 4, marginBottom: 4 } as const;
const ICON_BUTTON = {
  width: 44,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
} as const;

export function WorkInboxHeader({ inbox }: { readonly inbox: WorkInbox }) {
  const theme = useTheme();
  const m = useMessages();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const { assistant, showAssistant } = inbox;
  const [expand, setExpanded] = useState(false);
  const expanded = expand && !inbox.tasksDisabled;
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
    <View layout={{ alignSelf: "stretch", paddingLeft: 16, paddingRight: 16 }}>
      <View
        layout={showAssistant ? RAIL : ACTION}
        style={showAssistant ? { background: theme.subtle, cornerRadius: 16 } : undefined}
      >
        <Pressable
          disabled={inbox.tasksDisabled}
          style={{ opacity: inbox.tasksDisabled ? 0.5 : 1 }}
          onPress={() => setExpanded(!expanded)}
          layout={{ ...ACTION, flex: 1, paddingLeft: showAssistant ? 12 : 4 }}
        >
          {showAssistant ? (
            <Icon name="square.3.layers.3d" size={18} color={theme.primaryText} />
          ) : null}
          <Text
            fontSize={15}
            fontWeight="medium"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {showAssistant ? m(workInboxCopy.tasksShort) : inbox.title}
          </Text>
          {inbox.items.length > 0 ? (
            <Text fontSize={14} fontWeight="medium" color={theme.warningForeground}>
              {String(inbox.items.length)}
            </Text>
          ) : null}
          {!expanded && inbox.warning ? (
            <Icon name="exclamationmark.triangle" size={14} color={theme.warningForeground} />
          ) : null}
          <Icon name={expanded ? "chevron.up" : "chevron.down"} size={12} color={theme.muted} />
        </Pressable>
        {showAssistant ? (
          <Pressable
            disabled={!assistant || opening}
            onPress={() => void openAssistant()}
            layout={{ ...ACTION, maxWidth: "42%", paddingRight: 12 }}
          >
            <Icon name="bubble.left" size={16} color={theme.primaryText} />
            <Text
              fontSize={15}
              fontWeight="medium"
              numberOfLines={1}
              color={!assistant || opening ? theme.muted : theme.foreground}
              layout={{ flexShrink: 1 }}
            >
              {opening ? "…" : m(workInboxCopy.assistantShort)}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {assistant && failed ? (
        <Text fontSize={13} color={theme.warningForeground}>
          {inbox.failed}
        </Text>
      ) : null}
      <InboxGroups inbox={inbox} expanded={expanded} />
    </View>
  );
}

function InboxGroups({
  inbox,
  expanded,
}: {
  readonly inbox: WorkInbox;
  readonly expanded: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const [selected, setSelected] = useState<WorkInbox["initialGroup"]>();
  if (!expanded) return null;
  const { group: current, caption } = focusedWorkGroup(inbox, selected, m);
  return (
    <>
      {inbox.warning ? (
        <Text fontSize={13} color={theme.warningForeground} numberOfLines={0}>
          {inbox.warning}
        </Text>
      ) : null}
      {inbox.assistant && current ? (
        <ChipRow inset={0}>
          {inbox.groups.map((group) => {
            const active = group.key === current.key;
            return (
              <Pressable
                key={group.key}
                onPress={() => setSelected(group.key)}
                accessibilityTitle={active ? m(msg("Selected")) : undefined}
                layout={{ height: 32, justifyContent: "center", paddingLeft: 12, paddingRight: 12 }}
                style={
                  active
                    ? { background: colorWithAlpha(theme.primary, 0.1), cornerRadius: 16 }
                    : undefined
                }
              >
                <Text
                  fontSize={13}
                  fontWeight="medium"
                  color={active ? theme.primaryText : theme.muted}
                  numberOfLines={1}
                >
                  {`${group.label} ${group.rows.length}`}
                </Text>
              </Pressable>
            );
          })}
        </ChipRow>
      ) : null}
      {caption ? (
        <Text fontSize={12} color={theme.muted} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
      {current?.rows.map((row) => (
        <InboxRow key={row.key} inbox={inbox} row={row} showEnvironment={!current.environment} />
      ))}
    </>
  );
}

function InboxRow({
  inbox,
  row,
  showEnvironment,
}: {
  readonly inbox: WorkInbox;
  readonly row: WorkInbox["items"][number];
  readonly showEnvironment: boolean;
}) {
  const theme = useTheme();
  const { thread, previousUrl, notionUrl } = row;
  const { heading, summary, primaryUrl } = workTaskPreview(row, showEnvironment);
  const details = () => alert(heading, summary);
  const extra = (url: string | null | undefined, label: string) =>
    url && url !== primaryUrl ? (
      <Pressable accessibilityTitle={label} onPress={() => openUrl(url)} layout={ICON_BUTTON}>
        <Icon
          name={url === notionUrl ? "arrow.up.right" : "bubble.left"}
          size={16}
          color={theme.iconMuted}
        />
      </Pressable>
    ) : null;
  return (
    <View>
      <View layout={ACTION}>
        <Pressable
          onPress={
            thread
              ? () =>
                  openAppLink({
                    kind: "thread",
                    environmentId: thread.environmentId,
                    threadId: thread.id,
                  })
              : primaryUrl
                ? () => openUrl(primaryUrl)
                : details
          }
          onLongPress={details}
          layout={{
            ...ACTION,
            flex: 1,
            paddingTop: 10,
            paddingBottom: 10,
          }}
        >
          <View layout={{ flex: 1, gap: 3 }}>
            <Text fontSize={15} fontWeight="medium" color={theme.foreground} numberOfLines={2}>
              {heading}
            </Text>
            {summary ? (
              <Text fontSize={13} color={theme.muted} numberOfLines={2}>
                {summary}
              </Text>
            ) : null}
          </View>
          {primaryUrl || (thread && !notionUrl && !previousUrl) ? (
            <Icon
              name={primaryUrl ? "arrow.up.right" : "chevron.right"}
              size={14}
              color={theme.iconMuted}
            />
          ) : null}
        </Pressable>
        {extra(previousUrl, inbox.openLabel)}
        {extra(notionUrl, inbox.taskLabel)}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
    </View>
  );
}
