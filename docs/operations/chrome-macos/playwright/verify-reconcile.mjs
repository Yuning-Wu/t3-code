import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { planOrphanTabCleanup } from "./reconcile-orphans.mjs";

NodeTest.test(
  "closes dead closeTabs session tabs while protecting active, live, and user tabs",
  () => {
    const ledgers = [
      {
        file: "/tmp/playwright-mcp/owned-pages-101.json",
        pid: 101,
        data: {
          pid: 101,
          sessionName: "T3 Code · Gemini",
          closeTabs: true,
          urls: ["https://example.org/a", "https://example.org/b"],
        },
      },
      {
        file: "/tmp/playwright-mcp/owned-pages-102.json",
        pid: 102,
        data: {
          pid: 102,
          sessionName: "T3 Code · Gemini",
          closeTabs: true,
          urls: ["https://example.org/live"],
        },
      },
    ];
    const tabs = [
      { id: "1", url: "https://dash.cloudflare.com", active: true, pinned: false },
      { id: "2", url: "https://example.org/a", active: false, pinned: false },
      { id: "3", url: "https://example.org/b", active: true, pinned: false },
      { id: "4", url: "https://example.org/live", active: false, pinned: false },
    ];
    const plan = planOrphanTabCleanup(ledgers, tabs, {
      sessionName: "T3 Code · Gemini",
      isPidAlive: (pid) => pid === 102,
    });
    NodeAssert.deepEqual(plan.closeTabIds, ["2"]);
    NodeAssert.deepEqual(plan.staleFiles, ["/tmp/playwright-mcp/owned-pages-101.json"]);
  },
);

NodeTest.test(
  "keeps newest orphan candidate when resume-only mode collapses duplicate grey groups",
  () => {
    const ledgers = [
      {
        file: "/tmp/playwright-mcp/owned-pages-201.json",
        pid: 201,
        data: {
          pid: 201,
          sessionName: "T3 Code · Gemini",
          closeTabs: false,
          urls: ["https://example.org/1"],
        },
      },
      {
        file: "/tmp/playwright-mcp/owned-pages-202.json",
        pid: 202,
        data: {
          pid: 202,
          sessionName: "T3 Code · Gemini",
          closeTabs: false,
          urls: ["https://example.org/2"],
        },
      },
    ];
    const tabs = [
      { id: "10", url: "https://example.org/1", active: false, pinned: false },
      { id: "11", url: "https://example.org/2", active: false, pinned: false },
    ];
    const plan = planOrphanTabCleanup(ledgers, tabs, {
      sessionName: "T3 Code · Gemini",
      keepOneForResume: true,
      isPidAlive: () => false,
    });
    NodeAssert.deepEqual(plan.closeTabIds, ["10"]);
    NodeAssert.equal(plan.staleFiles.length, 2);
  },
);
