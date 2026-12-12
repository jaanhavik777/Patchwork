# Patchwork

Patchwork is a Chrome Manifest V3 extension for local, reversible website patches. The account portal demo has three bundled version 1 patches for adding a shortcut, hiding a section, and changing heading text. The workspace dashboard demo combines two actions in a single version 1 patch.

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

## Try a layout change

Restart the demo server if it was running before this update. Open the [dynamic workspace fixture](http://localhost:4173/workspace-demo/dynamic) and select **Allow workspace demo site** in Patchwork. The workspace patch hides **Suggestions** and adds **Open projects**.

1. Click **Duplicate project tools**. Patchwork restores **Suggestions** and removes the shortcut automatically. Reopen the popup or click **Check again** to see which target became ambiguous.
2. Click **Restore project tools**. Both changes return and the page has one shortcut.
3. Click **Remove project tools**. Both changes are reversed and the popup reports the missing target.

The workspace also has [missing-target](http://localhost:4173/workspace-demo/missing) and [ambiguous-target](http://localhost:4173/workspace-demo/ambiguous) fixtures that start in an incompatible state.

Chrome grants access separately for the two demo hosts. Patchwork checks the exact origin and path before modifying a page. It validates every action and resolves every required target in a patch before applying any of its changes.

## Run the browser tests

```sh
npm ci
npx playwright install chromium
npm test
```

The browser suite checks the real extension with access withheld and uses a temporary extension copy with site access granted to exercise the patch controls.
