// Playwright MCP --init-page runs here in Node, never in a web page.
// Only use this with our attached extension, never a launched/shared browser.
const fs = require("node:fs");
const path = require("node:path");

const pending = new WeakMap();
const trackedBrowsers = new WeakSet();

function ledgerPath() {
  const enabled =
    process.env.PLAYWRIGHT_MCP_RESUME_SESSION === "true" ||
    process.env.PLAYWRIGHT_MCP_CLOSE_TABS_ON_DISCONNECT === "true";
  if (!enabled) return null;
  const dir = process.env.PLAYWRIGHT_MCP_OUTPUT_DIR || "/tmp/playwright-mcp";
  return path.join(dir, `owned-pages-${process.pid}.json`);
}

function syncLedger(browser) {
  const file = ledgerPath();
  if (!file) return;
  try {
    if (!browser.isConnected()) {
      fs.rmSync(file, { force: true });
      return;
    }
    const urls = [];
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (typeof p.isClosed === "function" && p.isClosed()) continue;
        const u = typeof p.url === "function" ? p.url() : "";
        if (u) urls.push(u);
      }
    }
    if (!urls.length) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({
        pid: process.pid,
        sessionName: process.env.PLAYWRIGHT_MCP_SESSION_NAME || "T3 Code",
        closeTabs: process.env.PLAYWRIGHT_MCP_CLOSE_TABS_ON_DISCONNECT === "true",
        updatedAt: Date.now(),
        urls,
      }),
      { mode: 0o600 },
    );
    fs.renameSync(tmp, file);
  } catch {
    // Best-effort crash recovery ledger must never break page initialization.
  }
}

function registerBrowserLifecycle(browser) {
  if (trackedBrowsers.has(browser) || !ledgerPath()) return;
  trackedBrowsers.add(browser);
  const clear = () => {
    const file = ledgerPath();
    if (file) {
      try {
        fs.rmSync(file, { force: true });
      } catch {}
    }
  };
  if (typeof browser.once === "function") browser.once("disconnected", clear);
  process.once("exit", clear);
}

function watch({ page }) {
  const browser = page.context().browser();
  if (!browser) return;
  registerBrowserLifecycle(browser);
  if (typeof page.on === "function") {
    page.on("framenavigated", (frame) => {
      if (typeof page.mainFrame !== "function" || frame === page.mainFrame()) syncLedger(browser);
    });
  }
  syncLedger(browser);

  function onClose() {
    syncLedger(browser);
    if (!browser.isConnected()) return;
    clearTimeout(pending.get(browser));
    // Let the tool finish its reply and allow a replacement tab to appear.
    const timer = setTimeout(() => {
      pending.delete(browser);
      syncLedger(browser);
      if (!browser.isConnected() || browser.contexts().some((c) => c.pages().length)) return;
      // Same release path as Playwright's idle timer. Do not close any pages.
      browser.close().catch(() => {
        if (browser.isConnected())
          console.error("T3 Playwright: disconnect failed, idle timeout still active");
      });
    }, 500);
    timer.unref();
    pending.set(browser, timer);
  }

  if (page.isClosed()) onClose();
  else page.once("close", onClose);
}

exports.default = watch;
