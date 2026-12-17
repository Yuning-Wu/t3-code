import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeEvents from "node:events";
import hook from "./release-empty.cjs";

function session() {
  let releases = 0;
  const lists = [new Set(), new Set()];
  const browser = {
    isConnected: () => !releases,
    contexts: () => lists.map((list) => ({ pages: () => [...list] })),
    close: async () => {
      releases++;
    },
  };
  function open(i = 0, alreadyClosed = false) {
    const page = new NodeEvents.EventEmitter();
    page.context = () => ({ browser: () => browser });
    page.isClosed = () => !lists[i].has(page);
    if (!alreadyClosed) lists[i].add(page);
    hook.default({ page });
    return () => {
      lists[i].delete(page);
      page.emit("close");
    };
  }
  return { open, browser, releases: () => releases };
}

NodeTest.test(
  "the last page releases only its own connection, including simultaneous closes",
  async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const a = session(),
      b = session();
    const closeFirst = a.open(),
      closeLast = a.open(1);
    b.open();
    closeFirst();
    closeLast();
    NodeAssert.equal(a.releases(), 0);
    t.mock.timers.tick(650);
    NodeAssert.equal(a.releases(), 1);
    NodeAssert.equal(b.releases(), 0);
  },
);
NodeTest.test("a remaining or replacement page keeps the connection alive", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = session(),
    b = session();
  a.open(1);
  a.open()();
  b.open()();
  const done = b.open();
  t.mock.timers.tick(650);
  NodeAssert.equal(a.releases(), 0);
  NodeAssert.equal(b.releases(), 0);
  done();
  t.mock.timers.tick(650);
  NodeAssert.equal(b.releases(), 1);
});
NodeTest.test("an early close is handled and an explicit disconnect is not repeated", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = session(),
    b = session();
  a.open(0, true);
  b.open()();
  await b.browser.close();
  t.mock.timers.tick(650);
  NodeAssert.equal(a.releases(), 1);
  NodeAssert.equal(b.releases(), 1);
});
