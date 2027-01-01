import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  focusedWorkGroup,
  workTaskPreview,
  type WorkInbox,
} from "@t3tools/client-runtime/state/thread-inbox";
import { swarmCopy, swarmLinks } from "@t3tools/client-runtime/swarm-desk";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { swarmUrlAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { OpenThread } from "./HostPressurePill";

type OpenTask = (thread: EnvironmentThreadShell) => void;
type Group = WorkInbox["groups"][number];
const rail = "mx-4 my-1 flex-row items-center rounded-2xl bg-subtle";

/** The same two destinations stay available without a connected work host. */
export function SwarmLinks({ compact = false }: { readonly compact?: boolean }) {
  const m = useMessages();
  const links = swarmLinks(useAtomValue(swarmUrlAtom));
  if (!links.length) return null;
  if (compact) {
    return (
      <Menu
        title={m(swarmCopy.web)}
        actions={links.map(({ href, label }) => ({ id: href, title: m(label) }))}
        onPressAction={({ nativeEvent }) => {
          const link = links.find(({ href }) => href === nativeEvent.event);
          if (link) void tryOpenExternalUrl(link.href);
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={m(swarmCopy.web)}
          className="size-11 items-center justify-center active:opacity-60"
        >
          <SymbolView
            name="globe"
            size={17}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </Menu>
    );
  }
  return (
    <View className={rail}>
      {links.map(({ href, label, shortLabel }, index) => (
        <Pressable
          key={href}
          accessibilityRole="link"
          accessibilityLabel={m(label)}
          className="min-h-12 flex-1 flex-row items-center justify-center gap-2 px-2 active:opacity-60"
          onPress={() => void tryOpenExternalUrl(href)}
        >
          <SymbolView
            name={index === 0 ? "checklist" : "bubble.left"}
            size={17}
            tintColorClassName="accent-primary-text"
            type="monochrome"
          />
          <Text className="shrink font-t3-medium text-sm text-foreground">{m(shortLabel)}</Text>
          <SymbolView
            name="arrow.up.right"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      ))}
    </View>
  );
}

export function WorkInboxHeader({
  inbox,
  onOpenThread,
  onOpenAssistant,
}: {
  readonly inbox: WorkInbox;
  readonly onOpenThread: OpenTask;
  readonly onOpenAssistant: OpenThread;
}) {
  const m = useMessages();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = useAtomCommand(serverEnvironment.openWorkAssistant, { reportFailure: false });
  const { assistant } = inbox;
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<Group["key"]>();
  const { group, caption } = focusedWorkGroup(inbox, selected, m);
  const openAssistant = async () => {
    if (!assistant || opening) return;
    setOpening(true);
    setFailed(false);
    const result = await open({
      environmentId: assistant.environmentId,
      input: { threadId: assistant.threadId, title: assistant.title, source: "mobile" },
    });
    setOpening(false);
    if (result._tag === "Success") onOpenAssistant(result.value);
    else setFailed(true);
  };
  return (
    <View>
      <View className={assistant ? rail : "flex-row items-center px-5"}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className={
            assistant
              ? "min-h-12 flex-1 flex-row items-center gap-2 pl-3 active:opacity-60"
              : "min-h-11 flex-1 flex-row items-center gap-2 active:opacity-60"
          }
          onPress={() => setExpanded(!expanded)}
        >
          {assistant && (
            <SymbolView
              name="checklist"
              size={18}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          )}
          <Text className="shrink font-t3-medium text-base text-foreground">
            {assistant ? m(swarmCopy.tasksShort) : inbox.title}
          </Text>
          {inbox.items.length > 0 && (
            <Text className="font-t3-medium text-sm text-warning-foreground">
              {inbox.items.length}
            </Text>
          )}
          {!expanded && inbox.warning && (
            <SymbolView
              name="exclamationmark.triangle"
              size={14}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
          )}
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
        {assistant && (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: opening }}
              disabled={opening}
              onPress={() => void openAssistant()}
              className="min-h-11 max-w-[42%] flex-row items-center gap-1.5 px-3 active:opacity-60"
            >
              <SymbolView
                name="bubble.left"
                size={17}
                tintColorClassName="accent-primary-text"
                type="monochrome"
              />
              <Text numberOfLines={1} className="shrink font-t3-medium text-sm text-foreground">
                {opening ? "…" : m(swarmCopy.assistantShort)}
              </Text>
            </Pressable>
            <SwarmLinks compact />
          </>
        )}
      </View>
      {assistant && failed && (
        <Text accessibilityRole="alert" className="px-5 py-2 text-sm text-warning-foreground">
          {inbox.failed}
        </Text>
      )}
      {expanded && (
        <>
          {inbox.warning && (
            <Text accessibilityRole="alert" className="px-5 py-2 text-sm text-warning-foreground">
              {inbox.warning}
            </Text>
          )}
          {assistant && group && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 4 }}
            >
              {inbox.groups.map(({ key, label, rows }) => {
                const active = group.key === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => select(key)}
                    className="min-h-11 justify-center active:opacity-60"
                  >
                    <View
                      className={
                        active
                          ? "flex-row items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5"
                          : "flex-row items-center gap-1.5 px-2 py-1.5"
                      }
                    >
                      <Text
                        className={
                          active
                            ? "font-t3-medium text-sm text-primary-text"
                            : "text-sm text-foreground-muted"
                        }
                      >
                        {label}
                      </Text>
                      <Text
                        className={
                          active ? "text-xs text-primary-text" : "text-xs text-foreground-muted"
                        }
                      >
                        {rows.length}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          <View className="px-5">
            {caption && (
              <Text numberOfLines={1} className="py-1 text-xs text-foreground-muted">
                {caption}
              </Text>
            )}
            {group?.rows.map((row) => (
              <TaskRow
                key={row.key}
                row={row}
                inbox={inbox}
                showHost={!group.environment}
                onOpenThread={onOpenThread}
              />
            ))}
          </View>
        </>
      )}
    </View>
  );
}

function TaskRow({
  row,
  inbox,
  showHost,
  onOpenThread,
}: {
  readonly row: Group["rows"][number];
  readonly inbox: WorkInbox;
  readonly showHost: boolean;
  readonly onOpenThread: OpenTask;
}) {
  const { thread, previousUrl, notionUrl } = row;
  const { heading, summary: detail, primaryUrl } = workTaskPreview(row, showHost);
  const showDetails = () => Dialog.alert(heading, detail);
  const extra = (url: string | null | undefined, label: string) =>
    url && url !== primaryUrl ? (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        className="size-11 items-center justify-center active:opacity-60"
        onPress={() => void tryOpenExternalUrl(url)}
      >
        <SymbolView
          name={url === notionUrl ? "arrow.up.right" : "bubble.left"}
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    ) : null;
  return (
    <View className="flex-row items-center border-b border-border-subtle">
      <Pressable
        accessibilityRole={primaryUrl ? "link" : "button"}
        accessibilityHint={
          thread || previousUrl ? inbox.openLabel : notionUrl ? inbox.taskLabel : undefined
        }
        className="min-h-12 flex-1 flex-row items-center gap-2 py-3 active:opacity-60"
        onLongPress={showDetails}
        onPress={
          thread
            ? () => onOpenThread(thread)
            : primaryUrl
              ? () => void tryOpenExternalUrl(primaryUrl)
              : showDetails
        }
      >
        <View className="flex-1 gap-1">
          <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
            {heading}
          </Text>
          {!!detail && (
            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
              {detail}
            </Text>
          )}
        </View>
        {(primaryUrl || (thread && !notionUrl && !previousUrl)) && (
          <SymbolView
            name={primaryUrl ? "arrow.up.right" : "chevron.right"}
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        )}
      </Pressable>
      {extra(previousUrl, inbox.openLabel)}
      {extra(notionUrl, inbox.taskLabel)}
    </View>
  );
}
