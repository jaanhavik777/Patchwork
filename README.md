# Patchwork

Patchwork is a local Chrome and Firefox extension for reversible website patches. Its on-page editor saves changes in the current browser profile. Patch Studio publishes immutable patch versions for the bundled demo sites and other HTTP or HTTPS website origins.

## Run the demo

1. For the full demo, copy `.env.example` to `.env`, set a local database password, and run `docker compose up --build`. This starts both fixture sites, Patch Studio, and PostgreSQL. To try the extension without the publishing service, run `npm run demo` instead.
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

## Edit directly on the page

Open a demo page and choose **Edit on page** in the Patchwork popup. Click a highlighted section or pick its name from the editor. Rename its heading, hide it, change its appearance, or add a shortcut to the page’s main destination. **Save change** applies the edit immediately and saves it in this browser. Choose the same section and change type to update it, or turn the change off in the popup to undo it.

On a regular website, open Patchwork and grant access to that site. Click **Edit on page** to rename plain headings, hide sections, or change their appearance. Appearance options include smaller or larger text, more space between lines, more or less space around sections, a narrower reading width, and a highlight outline. Patchwork highlights elements with a unique ID, test ID, or explicit accessibility label. Each change stays in this browser profile and applies to the same origin and page path where you created it.

The demo sites also support adding a shortcut to a known destination. Use Patch Studio to publish and share patches through the local service.

On regular websites, use **Text color**, **Background color**, **Font**, or **Font size (px)** to customize a section. The font picker uses common system fonts with fallbacks. **Add a shortcut** places a labeled link beside the selected section. Enter a path such as `/help` or a full HTTP or HTTPS URL for another website. Change the font, label, or destination later in **Manage Patchwork**.

Choose **Font, size and colors** to preview, save, or undo all four typography settings as a single edit. Check **Save as a reusable preset** and name it before saving. On another site, choose the same action and pick it from **Typography preset**. Each edit keeps its own copy of the settings. Manage Patchwork lets you revise a saved typography edit, remove a preset, and transfer presets in a backup.

To use a preset as the default for a whole website, open the Patchwork popup, expand **Website typography**, pick a preset, and click **Apply to entire site**. This works without selecting a section and creates one reversible edit for the current origin. Pick another preset to replace the site's typography, or turn off **Website typography** in the saved changes list. The page-wide defaults retain heading hierarchy and let section-specific edits take precedence.

In **Manage Patchwork → Typography presets**, use **Edit** to change a preset across its linked websites. On upgrade, Patchwork links older website typography to a preset when all four settings match exactly one saved preset. Use the popup to choose a preset for an older edit with no unique match. Changing typography directly on one website creates an independent edit. Section edits keep their own settings.

Each preset lists its linked sites. Select one or more websites and use **Link selected** or **Unlink selected**. Use **Select all** to select every website in a list. Unlinked websites keep their current typography settings as independent edits.

On a regular website, choose an action and click **Add to group** to collect up to 12 changes. Once you have at least two, **Preview group** and **Save group** apply the collection together. A missing or ambiguous target stops the group from applying. A saved group has one toggle and is included in backups.

In **Manage Patchwork**, compatibility warnings from open pages appear beside the affected edits. **Repair targets** opens the page picker so you can replace each target while keeping the saved settings. For a saved group, **Reuse group** opens a page on another website you have already allowed and guides you through picking new targets. The reused group is saved independently.

Use **Needs repair** to find saved compatibility warnings after closing a page. Open a group's **Edit** dialog to revise its settings, reorder its steps, remove a step, add a disabled edit from the same scope, or promote the group to **Entire site**. Sites with multiple edits also offer **Turn off all** and **Turn on all** in their card header. **Export for sharing** creates a JSON file containing just the selected local edit and its associated preset. A recipient can import that file in Manage Patchwork.

After the first successful manual sync on a site, Patchwork checks for published updates when the site finishes loading, at most once every five minutes. Cached patches remain available when Patch Studio is offline. In Patch Studio, choose **Another website** and enter its URL to publish a patch for that origin using the existing hide, heading, appearance, and same-page shortcut actions. For these websites, **Sync patches** also requests access to the local Patch Studio service.

Choose **Entire site** in **Apply to** to reuse an edit wherever its target matches uniquely on the same origin. **This page only** is the default. You can expand an existing page edit to the whole site from **Manage Patchwork**.

To rearrange a page, select a section and choose **Move section**. Pick **Before** or **After**, then click a nearby section or choose it from **Next to**. Save the move to reapply it on reload. Patchwork supports one active move per group of sibling elements. Turn the move off from the popup to restore the original order.

Use **Preview on page** to see any change in place before saving it. **Revert preview** restores the last saved view and keeps your draft open. **Cancel** or **Esc** restores the view and closes the editor.

Use a saved edit’s checkbox to turn it off temporarily. Choose **Remove** and confirm to delete the edit and undo it on open copies of the page.

Use **Site access → Remove site access** to revoke the current host’s permission. Patchwork restores open tabs and closes their editors. It also listens for permission removals from the browser’s settings. Grant access again to reuse saved edits.

Open **Manage Patchwork** from the popup to see saved edits and site access together, including sites with access turned off. Search by site, page path, or edit name. From there, open the original page, turn an edit on or off, remove an on-page edit, or change a site’s access. The page is also available from the extension’s options.

Use **Edit** beside an on-page change to update its name or settings while the website is closed. This can update replacement text, a shortcut label, an appearance preset, or the position of a move relative to its saved destination. To change the target or choose a different move destination, use the on-page editor.

Use **Export edits** and **Import edits** to move on-page changes between browser profiles. Backups include the text and targets of those edits and support files up to 16 MB. Import skips edits already saved and starts new edits off. Grant site access and enable each edit when you are ready.

Draft text is typed in an extension-owned input frame. If a site blocks the frame, the editor offers a browser text dialog. Previewing or saving makes the replacement text part of the page.

## Install the Firefox build

Use Firefox 145 or later. Run `npm run build:firefox`, then open `about:debugging#/runtime/this-firefox`. Choose **Load Temporary Add-on** and select `dist/firefox/manifest.json`. You can also select the packaged ZIP if one is available. Temporary add-ons unload when Firefox restarts. A permanent install on the standard release channel requires signing. [Mozilla temporary install guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)

## Create and version your own patches

1. Start the full demo as described above. For a native setup, create a PostgreSQL database and configure `PATCHWORK_DB_URL`, `PATCHWORK_DB_USER`, and `PATCHWORK_DB_PASSWORD`, then run `mvn -f backend/pom.xml spring-boot:run` with Java 21. Run `npm run demo` in a separate terminal for the fixture pages.
2. Open [Patch Studio](http://127.0.0.1:8080/) and create a local account. Choose a page and a named section. Use **Advanced targeting** for custom selectors or destinations.
3. Add any combination of **Hide section**, **Rename heading**, **Add a shortcut**, or **Change appearance**. Review the preview under each change, then publish the patch.
4. Reload the extension in your browser, open the relevant demo, and select **Sync patches** in the popup. New patches start disabled. Enable your patch and check the result.
5. Edit and publish again to create an immutable new version. To roll back, select an older version and click **Make version active**, then sync from the demo tab again. Existing toggles are preserved across syncs.

For a first custom patch, choose **Account tools**, select **Rename heading**, and type the new heading. Add another change and choose **Change appearance** to highlight the same section. An ambiguous target skips every action in that patch.

### API routes

| Method and route | Purpose |
|---|---|
| `GET /api/csrf` | Get the session token for write requests. |
| `POST /api/accounts`, `POST /login` | Register and start an author session. |
| `GET /api/patches` | Download active published definitions. |
| `GET /api/patches/{id}/versions` | Read immutable versions and see which is active. |
| `POST /api/patches` | Create a patch and publish its first version. |
| `POST /api/patches/{id}/versions` | Publish a revision as the owner. |
| `PUT /api/patches/{id}/active/{version}` | Activate an existing version as the owner. |

Catalog and version reads are available to clients that can reach the local service. Authoring and rollback require an authenticated session and a CSRF token. The running API serves the [OpenAPI contract](http://127.0.0.1:8080/openapi.yaml).

## Run the browser tests

```sh
npm ci
npx playwright install chromium
npm test
```

The browser suite checks the real extension with access withheld and uses a temporary extension copy with site access granted to exercise the patch controls.

For publishing and rollback coverage, start the API with a disposable test database and set `PATCHWORK_TEST_SERVICE=1` before running `npm test`. The test creates accounts and patch history in that database. If the test API uses a port other than 8080, set `PATCHWORK_TEST_SERVICE_PORT` to match. The GitHub Actions workflow runs these checks against its own PostgreSQL instance.
## Targeting, undo, and device backups

On regular sites, Patchwork can identify a repeated section by its unique heading or a text element by its exact visible text. Use **Find a section** to narrow the targets. A target based on its text supports styling, hiding, and moving. To rename text, choose a target with a stable identifier, class, role, or unique tag.

Use **URL rules** in a saved edit's **Edit** dialog to include or exclude exact paths or prefixes such as `/docs/*`. Set **Apply to** to **Entire site** when the include rule should match several pages. **Restore previous version** restores one of the ten latest saved revisions.

Use **Pause this site** in the popup to temporarily undo changes. For keyboard controls, assign a group in Manage Patchwork and then configure Patchwork commands in the browser’s extension shortcuts settings.

Use **Save to browser sync** and **Import from browser sync** in Manage Patchwork to transfer a backup through your browser account. The transfer is manual and limited to 7 KB. Imported edits start disabled and site access stays local to each browser profile.
