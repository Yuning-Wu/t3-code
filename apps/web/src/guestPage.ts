/** The page a guest link opens. It shows one shared thread to a browser with no T3 session. */
export const GUEST_PAGE_PATH = "/guest";

// The connection runtime sees the raw URL before the router normalizes it.
export function isGuestPage(pathname = window.location.pathname): boolean {
  try {
    const path = decodeURI(pathname).replace(/\/+/g, "/").replace(/\/$/, "");
    return path.toLowerCase() === GUEST_PAGE_PATH;
  } catch {
    return false;
  }
}
