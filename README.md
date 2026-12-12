# Patchwork

Patchwork's first milestone is a Chrome Manifest V3 extension with a bundled version 1 patch for a local account portal. The patch adds an account settings shortcut when exactly one section matches both the configured CSS selector and its explicit `aria-label`.

## Run the demo

1. Run `npm run demo`.
2. Open Chrome's extension manager at `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select the `extension` directory.
3. Open these fixture pages and click the Patchwork toolbar icon to see the result.

| Fixture | Result |
|---|---|
| [Unique match](http://127.0.0.1:4173/patchwork-demo/unique) | Adds one account settings shortcut. **Check again** reapplies the patch without adding a duplicate. |
| [Missing match](http://127.0.0.1:4173/patchwork-demo/missing) | Leaves the page unchanged and reports that no target matched. |
| [Ambiguous match](http://127.0.0.1:4173/patchwork-demo/ambiguous) | Leaves the page unchanged and reports that two targets matched. |

## Run the browser tests

```sh
npm ci
npx playwright install chromium
npm test
```

The extension applies the patch on page load and when requested from the popup. The bundled prototype is scoped to the fixture server and uses explicit ARIA labels for matching.
