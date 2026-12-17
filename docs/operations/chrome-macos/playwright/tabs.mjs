// Use only the browser's documented management capability. No background service.
// A unique local about:blank fragment binds this task to its own Playwright group.
const base = "T3 Code";
const ours = (title) => title === base || title?.startsWith(base + " · ");
const nativeTask = (title) => /^(?:\S+ )?T3 · /u.test(title ?? "");
const requireState = (ok, message) => {
  if (!ok) throw Error(message);
};
export async function task(m, marker, label) {
  requireState(/^about:blank#t3-[a-f0-9-]{8,64}$/.test(marker), "Use a fresh local marker");
  requireState(/^[\p{L}\p{N} -]{1,12}$/u.test(label), "Use a short, public task label");
  const matches = (await m.tabs.query({})).filter((t) => t.url === marker);
  requireState(matches.length === 1 && matches[0].groupId >= 0, "Missing or ambiguous marker");
  const { id: anchor, windowId, groupId } = matches[0];
  const groups = await m.tabGroups.query({});
  const current = groups.find((g) => g.id === groupId);
  requireState(
    ours(current?.title) && !current.shared && current.color !== "grey",
    "No active private T3 group",
  );
  const prefix = base + " · " + label;
  let name = prefix;
  for (let i = 2; groups.some((g) => g.id !== groupId && g.title === name); i++)
    name = prefix + " " + i;
  await m.tabGroups.update(groupId, { title: name, color: "cyan" });
  const check = async () => {
    const group = await m.tabGroups.get(groupId);
    requireState(
      group.title === name &&
        group.windowId === windowId &&
        group.color === "cyan" &&
        !group.shared,
      "Task group changed",
    );
  };
  await check();
  return {
    name,
    groupId,
    anchor,
    async attach(target) {
      await check();
      const tab = await m.tabs.get(target.id);
      requireState(
        tab.title === target.title &&
          tab.url === target.url &&
          tab.groupId === target.groupId &&
          tab.windowId === windowId &&
          !tab.pinned &&
          !tab.incognito &&
          /^https?:\/\//.test(tab.url),
        "Tab changed or not eligible",
      );
      requireState(tab.groupId !== groupId, "Already attached");
      const from = tab.groupId >= 0 ? await m.tabGroups.get(tab.groupId) : null;
      if (from) {
        requireState(
          !from.shared && !nativeTask(from.title) && !(ours(from.title) && from.color !== "grey"),
          "Shared or controlled by another task",
        );
        requireState(
          (await m.tabs.query({ groupId: from.id })).length > 1,
          "Cannot preserve a single-tab group",
        );
      }
      await m.tabs.group({ groupId, tabIds: [tab.id] });
      const moved = await m.tabs.get(tab.id);
      requireState(
        moved.groupId === groupId && moved.windowId === windowId,
        "Tab did not join group",
      );
      return {
        id: tab.id,
        async restore() {
          const now = await m.tabs.get(tab.id);
          requireState(
            now.windowId === windowId && now.groupId === groupId && !now.pinned,
            "Tab moved by user",
          );
          const g = await m.tabGroups.get(groupId);
          requireState(g.title === name && !g.shared, "Task group changed");
          if (from) {
            const old = await m.tabGroups.get(from.id);
            requireState(
              !old.shared &&
                old.windowId === windowId &&
                old.title === from.title &&
                old.color === from.color,
              "Original group changed",
            );
            await m.tabs.group({ groupId: from.id, tabIds: [tab.id] });
          } else await m.tabs.ungroup([tab.id]);
          const after = await m.tabs.get(tab.id);
          if (after.index !== tab.index) {
            const inWindow = await m.tabs.query({ windowId });
            const others = inWindow
              .filter((t) => t.id !== tab.id)
              .sort((a, b) => a.index - b.index);
            const left = others[tab.index - 1]?.groupId,
              right = others[tab.index]?.groupId;
            const safe = from
              ? left === from.id || right === from.id
              : !(left >= 0 && left === right);
            if (safe) await m.tabs.move(tab.id, { index: tab.index });
          }
          const end = await m.tabs.get(tab.id);
          return {
            originalGroup: end.groupId === tab.groupId,
            originalPosition: end.index === tab.index,
          };
        },
      };
    },
  };
}
