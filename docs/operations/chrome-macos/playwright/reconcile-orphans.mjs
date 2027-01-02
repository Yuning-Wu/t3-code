import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const LEDGER_RE = /^owned-pages-(\d+)\.json$/;

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function planOrphanTabCleanup(ledgers, tabs, options = {}) {
  const isPidAlive = options.isPidAlive ?? defaultIsPidAlive;
  const sessionName = options.sessionName ?? "T3 Code";
  const keepOneForResume = options.keepOneForResume === true;

  const liveUrls = new Set();
  const deadRecords = [];
  const staleFiles = [];

  for (const item of ledgers) {
    const pid = Number(item.data?.pid ?? item.pid);
    if (isPidAlive(pid)) {
      for (const u of item.data?.urls ?? []) if (u) liveUrls.add(u);
      continue;
    }
    staleFiles.push(item.file);
    if ((item.data?.sessionName ?? "T3 Code") !== sessionName) continue;
    deadRecords.push({
      closeTabs: item.data?.closeTabs === true,
      updatedAt: Number(item.data?.updatedAt ?? 0),
      urls: (item.data?.urls ?? []).filter(Boolean),
    });
  }

  if (!deadRecords.length) return { closeTabIds: [], staleFiles };

  const deadCloseAll = deadRecords.every((r) => r.closeTabs) && !keepOneForResume;
  const deadUrlCounts = new Map();
  for (const rec of deadRecords) {
    for (const u of rec.urls) {
      if (liveUrls.has(u)) continue;
      deadUrlCounts.set(u, (deadUrlCounts.get(u) ?? 0) + 1);
    }
  }

  // Only inactive, unpinned tabs matching a dead session's recorded URL are eligible.
  const candidates = [];
  for (const tab of tabs) {
    if (tab.active || tab.pinned) continue;
    const count = deadUrlCounts.get(tab.url);
    if (!count) continue;
    candidates.push(tab);
    deadUrlCounts.set(tab.url, count - 1);
  }

  if (!deadCloseAll && candidates.length > 0) {
    // Keep the newest candidate so Playwright's single-match --resume-session succeeds.
    candidates.pop();
  }
  return {
    closeTabIds: candidates.map((t) => String(t.id)),
    staleFiles,
  };
}

export function reconcileChromeOrphans(env = process.env) {
  const dir = env.PLAYWRIGHT_MCP_OUTPUT_DIR || "/tmp/playwright-mcp";
  if (!NodeFS.existsSync(dir)) return { closed: 0, cleanedLedgers: 0 };

  const ledgers = [];
  for (const entry of NodeFS.readdirSync(dir)) {
    const match = LEDGER_RE.exec(entry);
    if (!match) continue;
    const file = NodePath.join(dir, entry);
    try {
      const data = JSON.parse(NodeFS.readFileSync(file, "utf8"));
      ledgers.push({ file, pid: Number(match[1]), data });
    } catch {
      try {
        NodeFS.rmSync(file, { force: true });
      } catch {}
    }
  }
  if (!ledgers.length) return { closed: 0, cleanedLedgers: 0 };

  let tabs = [];
  try {
    const raw = NodeChildProcess.execFileSync(
      "/usr/bin/osascript",
      [
        "-l",
        "JavaScript",
        "-e",
        [
          'const app = Application("Google Chrome");',
          "if (!app.running()) { JSON.stringify([]); } else {",
          "  const out = [];",
          "  app.windows().forEach((w) => {",
          "    const activeId = String(w.activeTab().id());",
          "    w.tabs().forEach((t) => {",
          "      out.push({ id: String(t.id()), url: t.url() || '', active: String(t.id()) === activeId, pinned: false });",
          "    });",
          "  });",
          "  JSON.stringify(out);",
          "}",
        ].join("\n"),
      ],
      { encoding: "utf8", timeout: 3000 },
    );
    tabs = JSON.parse(raw.trim() || "[]");
  } catch {
    tabs = [];
  }

  const keepOneForResume =
    env.PLAYWRIGHT_MCP_RESUME_SESSION === "true" &&
    env.PLAYWRIGHT_MCP_CLOSE_TABS_ON_DISCONNECT !== "true";
  const plan = planOrphanTabCleanup(ledgers, tabs, {
    sessionName: env.PLAYWRIGHT_MCP_SESSION_NAME || "T3 Code",
    keepOneForResume,
  });

  if (plan.closeTabIds.length > 0) {
    try {
      NodeChildProcess.execFileSync(
        "/usr/bin/osascript",
        [
          "-l",
          "JavaScript",
          "-e",
          [
            "function run(argv) {",
            "  const targets = new Set(argv);",
            '  const app = Application("Google Chrome");',
            "  if (!app.running()) return '0';",
            "  let closed = 0;",
            "  app.windows().forEach((w) => {",
            "    const activeId = String(w.activeTab().id());",
            "    const list = w.tabs();",
            "    for (let i = list.length - 1; i >= 0; i--) {",
            "      const id = String(list[i].id());",
            "      if (id !== activeId && targets.has(id)) { list[i].close(); closed++; }",
            "    }",
            "  });",
            "  return String(closed);",
            "}",
          ].join("\n"),
          ...plan.closeTabIds,
        ],
        { encoding: "utf8", timeout: 3000 },
      );
    } catch {}
  }

  for (const file of plan.staleFiles) {
    try {
      NodeFS.rmSync(file, { force: true });
    } catch {}
  }
  return { closed: plan.closeTabIds.length, cleanedLedgers: plan.staleFiles.length };
}

if (
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url)
) {
  reconcileChromeOrphans();
}
