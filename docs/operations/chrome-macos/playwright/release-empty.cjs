// Playwright MCP --init-page runs here in Node, never in a web page.
// Only use this with our attached extension, never a launched/shared browser.
const pending = new WeakMap();

function watch({ page }) {
  const browser = page.context().browser();
  if (!browser) return;

  function onClose() {
    if (!browser.isConnected()) return;
    clearTimeout(pending.get(browser));
    // Let the tool finish its reply and allow a replacement tab to appear.
    const timer = setTimeout(() => {
      pending.delete(browser);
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
