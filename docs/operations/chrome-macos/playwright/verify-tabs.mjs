import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import { task } from "./tabs.mjs";
const mark = "about:blank#t3-abcd1234";
function mock() {
  const group = { id: 10, windowId: 1, title: "T3 Code", color: "cyan" };
  const target = {
    id: 2,
    title: "Test",
    url: "https://example.org",
    windowId: 1,
    index: 0,
    groupId: -1,
  };
  const groups = [group, { id: 11, title: "T3 Code · 调试", color: "cyan", windowId: 1 }];
  const tabs = [{ id: 1, url: mark, windowId: 1, groupId: 10 }, target];
  const m = {
    tabs: {
      query: async ({ groupId }) => tabs.filter((t) => groupId == null || t.groupId === groupId),
      get: async (id) => ({ ...tabs.find((t) => t.id === id) }),
      group: async ({ groupId }) => (target.groupId = groupId),
      ungroup: async () => (target.groupId = -1),
    },
    tabGroups: {
      query: async () => groups,
      get: async (id) => groups.find((g) => g.id === id),
      update: async (id, opts) => Object.assign(group, opts),
    },
  };
  return { m, group, target, tabs, groups };
}
NodeTest.test("collision and return", async () => {
  const { m, target } = mock();
  const s = await task(m, mark, "调试");
  NodeAssert.equal(s.name, "T3 Code · 调试 2");
  const loan = await s.attach(target);
  NodeAssert.equal(target.groupId, 10);
  NodeAssert.deepEqual(await loan.restore(), { originalGroup: true, originalPosition: true });
});
NodeTest.test("ambiguous marker", async () => {
  const { m, tabs } = mock();
  tabs.push({ ...tabs[0], id: 3 });
  await NodeAssert.rejects(task(m, mark, "调试"), /ambiguous/);
});
for (const color of ["blue", "cyan"])
  NodeTest.test("leave native T3 group alone in " + color, async () => {
    const { m, groups, tabs, target } = mock();
    groups.push({ id: 13, title: "🔎 T3 · 查资料", color, windowId: 1 });
    target.groupId = 13;
    tabs.push({ ...target, id: 4, index: 1 });
    const s = await task(m, mark, "调试");
    await NodeAssert.rejects(s.attach(target), /another task/);
    NodeAssert.equal(target.groupId, 13);
  });
NodeTest.test("respects manual move", async () => {
  const { m, target } = mock();
  const loan = await (await task(m, mark, "调试")).attach(target);
  target.groupId = 20;
  await NodeAssert.rejects(loan.restore(), /moved/);
  NodeAssert.equal(target.groupId, 20);
});
for (const changes of [
  { windowId: 2 },
  { pinned: true },
  { incognito: true },
  { groupId: 11 },
  { url: "chrome://settings" },
  { groupId: 12 },
])
  NodeTest.test("refuse " + JSON.stringify(changes), async () => {
    const { m, target, groups } = mock();
    groups.push({ id: 12, shared: true, title: "Team" });
    Object.assign(target, changes);
    const s = await task(m, mark, "调试");
    await NodeAssert.rejects(s.attach(target));
    NodeAssert.notEqual(target.groupId, 10);
  });
