# Personal Mac signing

This is not Developer ID signing or notarization. Only use it with the existing local signing identity for this personal fork. Never transfer keys, credentials or the machine's certificate pin. This tool does not install a certificate or change trust.

Install the reviewed `activate.py` beside the Mac's private `sign-mac.cjs` helper and `yo-signing.sha1` in `~/Library/Application Support/yo-workbench-data/tools/signing` (private directory, mode 700). Back up the existing script and app first. Run as the Mac user, never as root.

The build produces `Closure.app`, but the installed path stays `/Applications/T3 Code.app`. Update the private helper's exact bundle-name allowlist to include `Closure.app` alongside `T3 Code.app` and `Yo Workbench.app`. Keep the existing signing identity, bundle ID (`com.yuningwu.yoworkbench`), and path checks.

1. Run `/usr/bin/python3 -IB activate.py --check` there. This checks the bundle ID and executable, checks a clean copy of Contents, and rehearses the swap and rollback without signing or closing the app. No arguments also means check only.
2. Run `/usr/bin/python3 -IB activate.py --prepare` interactively. Only the copy is signed. Check the application and identity in any macOS keychain prompt. Cancel if unexpected. A local self-signed certificate may be outside the system trust chain; the verifier pins the expected leaf and bundle ID separately. Do not change system trust for this step.
3. After all work has finished, quit the personal app normally. From a separate terminal run `/usr/bin/python3 -IB activate.py --install`. It refuses a running app, a concurrent deployment, an unmatched copy or a conflicting hook. If the app updated, prepare again. The swap preserves the outer app's custom icon. On verification failure it swaps back. The previous Contents remain in the printed private backup directory.
4. Open the app normally and verify connectivity, sessions and the executable's signing identity. The build hook applies to subsequent trusted local directory builds, not already cached artifacts. Never overlay these backups on a different version or on a running app.

Run `/usr/bin/python3 -B test_activate.py` in the source directory on macOS for isolated tests. They use temporary fixtures and never sign or open an app.
