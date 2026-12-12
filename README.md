# Patchwork

Patchwork is a Chrome Manifest V3 extension for local, reversible website patches. The demo account portal has three bundled version 1 patches: add a shortcut, hide a section, and change heading text.

## Run the demo

1. Run `npm run demo`.
2. Open `chrome://extensions` and enable **Developer mode**. Select **Load unpacked** and choose the `extension` directory, or click **Reload** on Patchwork if it is already installed.
3. Open the unique-match fixture, reload the tab if it was already open, and click the Patchwork toolbar icon.
4. Click **Allow local demo site** and approve Chrome’s request if prompted. Use the three checkboxes to enable or disable the patches.

The shortcut starts enabled once site access is granted. **Hide billing tools** hides the Billing tools section, and **Rename account tools** changes the heading to **Your account tools**. Disabling a patch reverses its change on the open demo pages. Enabled settings and installed versions are stored in Chrome and survive reloads.

| Fixture | Shortcut behavior when enabled |
|---|---|
| [Unique match](http://127.0.0.1:4173/patchwork-demo/unique) | Adds one working shortcut. **Check again** keeps a single copy. |
| [Missing match](http://127.0.0.1:4173/patchwork-demo/missing) | Reports that no target matched and skips the shortcut. |
| [Ambiguous match](http://127.0.0.1:4173/patchwork-demo/ambiguous) | Reports that two targets matched and skips the shortcut. |

Chrome grants access by host. Patchwork checks the exact demo origin and path before changing the page. Each action is validated before use, and targets must match a CSS selector and an explicit ARIA label.

## Run the browser tests

```sh
npm ci
npx playwright install chromium
npm test
```

The browser suite checks the real extension with access withheld and uses a temporary extension copy with site access granted to exercise the patch controls.
