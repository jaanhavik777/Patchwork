import { randomUUID } from "node:crypto";
import { chromium, expect, test as base } from "@playwright/test";
import { cp, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validAction, validPatchActions, validShortcutDestination, validShortcutPath } from "../extension/demo-patch.js";

const extension = fileURLToPath(new URL("../extension", import.meta.url));
const fixture = "http://127.0.0.1:4173/patchwork-demo/";
const workspace = "http://localhost:4173/workspace-demo/";
const customPage = "https://journal.example.test";
const secondCustomSite = "https://reading.example.test";
const customMarkup = '<!doctype html><main><h1 id="journal-name">Daily journal</h1><div data-testid="intro"><h2>Introduction</h2></div></main>';
const servicePort = process.env.PATCHWORK_TEST_SERVICE_PORT || "8080";

async function originalMain(page, request, url) {
  const response = await request.get(url);
  expect(response.ok()).toBe(true);
  return page.evaluate(html => new DOMParser().parseFromString(html, "text/html")
    .querySelector("main").innerHTML, await response.text());
}

const test = base.extend({
  siteAccess: [true, { option: true }],
  inspectPicker: [true, { option: true }],
  simulateRevocation: [false, { option: true }],
  blockTextFrame: [false, { option: true }],
  context: async ({ siteAccess, inspectPicker, simulateRevocation, blockTextFrame }, use, testInfo) => {
    const directory = testInfo.outputPath("extension");
    await cp(extension, directory, { recursive: true });
    const manifestPath = testInfo.outputPath("extension", "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    // The test opens the popup as a tab, so model URL access and selected grants separately.
    manifest.permissions.push("tabs");
    if (siteAccess) manifest.host_permissions = ["http://127.0.0.1/*", "http://localhost/*", customPage + "/*", secondCustomSite + "/*"];
    await writeFile(manifestPath, JSON.stringify(manifest));
    if (inspectPicker || blockTextFrame) {
      const pickerPath = testInfo.outputPath("extension", "picker.js");
      let source = await readFile(pickerPath, "utf8");
      if (inspectPicker) source = source.replace('attachShadow({ mode: "closed" })', 'attachShadow({ mode: "open" })');
      if (blockTextFrame) source = source.replace('frame.src = url.href;', 'frame.src = "about:blank";');
      await writeFile(pickerPath, source);
    }
    if (simulateRevocation) {
      // Test cleanup with the equivalent permission state without opening Chrome's native grant dialog.
      const workerPath = testInfo.outputPath("extension", "background.js");
      const source = await readFile(workerPath, "utf8");
      await writeFile(workerPath, `
        const revoked = new Set();
        const readGrants = chrome.permissions.getAll.bind(chrome.permissions);
        const removalListeners = [];
        const listenForRemoval = chrome.permissions.onRemoved.addListener.bind(chrome.permissions.onRemoved);
        chrome.permissions.onRemoved.addListener = listener => {
          removalListeners.push(listener);
          listenForRemoval(listener);
        };
        globalThis.revokeFromBrowser = host => {
          revoked.add(host);
          for (const listener of removalListeners) listener({ origins: [host] });
        };
        chrome.permissions.getAll = async () => {
          const result = await readGrants();
          result.origins = result.origins.filter(origin => !revoked.has(origin));
          return result;
        };
        chrome.permissions.remove = async ({ origins }) => {
          for (const origin of origins) revoked.add(origin);
          return true;
        };
      ` + source);
    }
    if (servicePort !== "8080") {
      const servicePath = testInfo.outputPath("extension", "service.js");
      const source = await readFile(servicePath, "utf8");
      await writeFile(servicePath, source.replace('endpoint.port = "8080"', "endpoint.port = " + JSON.stringify(servicePort)));
    }
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${directory}`, `--load-extension=${directory}`],
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
  popup: async ({ context, page }, use) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const popup = await context.newPage();
    await popup.goto(new URL("/popup.html", worker.url()).href);
    await page.bringToFront();
    await use(popup);
  },
});

test("adds one working shortcut even when the popup rechecks the page", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  const shortcut = page.getByRole("link", { name: "Open account settings" });
  await expect(shortcut).toHaveCount(1);
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByText("Active. The account settings shortcut is on this page. Patch version 1.")).toBeVisible();
  await expect(shortcut).toHaveCount(1);
  await shortcut.click();
  await expect(page).toHaveURL(fixture + "unique#account-settings");
});

test.describe("removing optional site access", () => {
  test.use({ simulateRevocation: true });
  test("restores open tabs and keeps edits inactive after reload", async ({ context, page, popup }) => {
    const url = fixture + "unique";
    const second = await context.newPage();
    const shortcut = tab => tab.getByRole("link", { name: "Open account settings" });
    for (const tab of [second, page]) {
      await tab.goto(url);
      await tab.bringToFront();
      await popup.getByRole("button", { name: "Check again" }).click();
      await expect(shortcut(tab)).toBeVisible();
    }
    await popup.getByText("Site access", { exact: true }).click();
    await popup.getByRole("button", { name: "Remove site access" }).click();
    await expect(popup.getByRole("status")).toContainText("Access removed.");
    await expect(popup.getByRole("button", { name: "Allow local demo site" })).toBeVisible();
    await expect(shortcut(page)).toHaveCount(0);
    await expect(shortcut(second)).toHaveCount(0);
    await page.reload();
    await expect(shortcut(page)).toHaveCount(0);
    expect(await popup.evaluate(() => chrome.storage.local.get("account-settings-shortcut"))).toEqual({
      "account-settings-shortcut": { enabled: true, version: 1 },
    });
  });

  test("manages saved edits and site access from the library while another tab is active", async ({ context, page, popup }) => {
    await page.route(customPage + "/today", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
    await page.goto(customPage + "/today");
    await popup.getByRole("button", { name: "Check again" }).click();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    const editor = page.getByRole("dialog");
    await expect(editor).toBeVisible();
    await page.locator("main h1").click();
    await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("My journal");
    await editor.getByRole("button", { name: "Save change" }).click();
    await expect(page.locator("main h1")).toHaveText("My journal");

    const [manager] = await Promise.all([
      context.waitForEvent("page"),
      popup.getByRole("link", { name: "Manage Patchwork" }).click(),
    ]);
    await expect(manager.getByRole("heading", { name: "Saved edits & site access" })).toBeVisible();
    await expect(manager.getByRole("region", { name: "http://127.0.0.1", exact: true })).toBeVisible();
    const search = manager.getByRole("searchbox", { name: "Find a site or edit" });
    await search.fill("/today");
    await expect(manager.getByRole("region", { name: "http://127.0.0.1", exact: true })).toHaveCount(0);
    const journal = manager.getByRole("region", { name: customPage, exact: true });
    await expect(journal.getByRole("link", { name: "/today" })).toHaveAttribute("href", customPage + "/today");
    const toggle = journal.getByRole("checkbox", { name: "Enable Rename Daily journal" });
    await toggle.uncheck();
    await expect(page.locator("main h1")).toHaveText("Daily journal");
    await toggle.check();
    await expect(page.locator("main h1")).toHaveText("My journal");
    await journal.getByRole("button", { name: "Remove access", exact: true }).click();
    await manager.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(journal.getByText("Access off", { exact: true })).toBeVisible();
    await expect(journal.getByRole("button", { name: "Allow access", exact: true })).toBeVisible();
    await expect(page.locator("main h1")).toHaveText("Daily journal");
    await expect(toggle).toBeChecked();
    await journal.getByRole("button", { name: "Remove Rename Daily journal", exact: true }).click();
    await manager.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(manager.getByRole("status")).toContainText("Removed Rename Daily journal.");
    await expect(toggle).toHaveCount(0);
  });

  test("reverses changes and closes the editor after browser-level site access removal", async ({ context, page, popup }) => {
    await page.goto(fixture + "unique");
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByRole("link", { name: "Open account settings" })).toBeVisible();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await context.serviceWorkers()[0].evaluate(() => globalThis.revokeFromBrowser("http://127.0.0.1/*"));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open account settings" })).toHaveCount(0);
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByRole("button", { name: "Allow local demo site" })).toBeVisible();
  });
});

test.describe("production editor isolation", () => {
  test.use({ inspectPicker: false });
  test("keeps draft input and keystrokes inside the extension frame", async ({ page, popup }) => {
    await page.goto(fixture + "unique");
    await popup.getByRole("button", { name: "Check again" }).click();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    const host = page.locator("[data-patchwork-editor]");
    await expect(host).toBeAttached();
    expect(await host.evaluate(element => element.shadowRoot === null)).toBe(true);
    await page.getByRole("heading", { name: "Billing tools" }).click();
    const fieldFrame = () => page.frames().find(frame => frame.url().startsWith("chrome-extension://") &&
      frame.url().includes("/editor-input.html#"));
    await expect.poll(() => Boolean(fieldFrame())).toBe(true);
    const frame = fieldFrame();
    const token = new URL(frame.url()).hash.slice(1);
    expect(await page.evaluate(value => performance.getEntriesByType("resource")
      .some(entry => entry.name.includes(value)), token)).toBe(false);
    const field = frame.getByRole("textbox", { name: "New heading" });
    await page.evaluate(() => {
      window.receivedKeys = [];
      document.addEventListener("keydown", event => window.receivedKeys.push(event.key), true);
    });
    await field.fill("");
    await field.pressSequentially("Draft");
    expect(await page.evaluate(() => window.receivedKeys)).toEqual([]);
    await expect(page.locator("main").getByRole("heading", { name: "Billing tools" })).toBeVisible();
    await field.press("Escape");
    await expect(host).toHaveCount(0);
  });
});

test("edits and transfers saved changes from Manage Patchwork with the website closed", async ({ context, page, popup }) => {
  const id = "d98a2701-1514-45a6-b839-f1d63c079414";
  await popup.evaluate(({ id, siteId }) => {
    const patch = { id, siteId, pagePath: "/today", version: 1, name: "Journal heading",
      actions: [{ type: "change-text", target: { selector: "h1[id]", attribute: "id", label: "journal-name" },
        selector: ":self", text: "Saved journal" }] };
    return chrome.storage.local.set({ ["page-edits:" + siteId]: [patch], [id]: { version: 1, enabled: true } });
  }, { id, siteId: customPage });
  await page.close();
  const [manager] = await Promise.all([
    context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click(),
  ]);
  await manager.getByRole("button", { name: "Edit Journal heading" }).click();
  const dialog = manager.getByRole("dialog", { name: "Edit saved change" });
  await dialog.getByLabel("Edit name").fill("My journal heading");
  await dialog.getByLabel("Replacement text").fill("My revised journal");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(manager.getByRole("status")).toHaveText("Saved My journal heading.");
  const [download] = await Promise.all([
    manager.waitForEvent("download"),
    manager.getByRole("button", { name: "Export edits" }).click(),
  ]);
  const backup = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(backup.edits).toHaveLength(1);
  expect(backup.edits[0].action.text).toBe("My revised journal");
  backup.edits.push({ ...backup.edits[0], name: "Hide the intro", action: {
    type: "hide", target: { selector: "div[data-testid]", attribute: "data-testid", label: "intro" },
  } });
  backup.edits.push({ ...backup.edits[0], name: "Site-wide journal color", pagePath: null, siteWide: true,
    action: { type: "text-color", value: "#123456", target: backup.edits[0].action.target } });
  backup.edits.push(...Array(499).fill(backup.edits[0]));
  await manager.locator("#backup-file").setInputFiles({
    name: "patchwork-edits.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });
  await manager.getByRole("dialog", { name: "Import saved edits?" }).getByRole("button", { name: "Import edits" }).click();
  await expect(manager.getByRole("status")).toHaveText("Imported 2 edits. 500 already saved.");
  await expect(manager.getByRole("checkbox", { name: "Enable Hide the intro" })).not.toBeChecked();
  await expect(manager.getByRole("checkbox", { name: "Enable Site-wide journal color" })).not.toBeChecked();
  await expect(manager.getByRole("listitem").filter({ hasText: "Site-wide journal color" })).toContainText("Entire site");
  const reopened = await context.newPage();
  await reopened.route(customPage + "/today", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
  await reopened.goto(customPage + "/today");
  await expect(reopened.locator("main h1")).toHaveText("My revised journal", { timeout: 15000 });
  await expect(reopened.getByRole("heading", { name: "Introduction" })).toBeVisible();
});

test("previews, saves and revises extra appearance options on a regular website", async ({ context, page, popup }) => {
  await page.route(customPage + "/today", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
  await page.goto(customPage + "/today");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  const intro = page.locator('[data-testid="intro"]');
  await intro.getByRole("heading").click();
  await editor.getByLabel("What should change?").selectOption("style");
  await editor.locator('select[name="preset"]').selectOption("relaxed-lines");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(intro).toHaveAttribute("style", "line-height: 1.75;");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  const [manager] = await Promise.all([
    context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click(),
  ]);
  await manager.getByRole("button", { name: /^Edit Style/ }).click();
  await manager.getByRole("dialog", { name: "Edit saved change" }).getByLabel("Appearance").selectOption("reading-width");
  await manager.getByRole("button", { name: "Save changes" }).click();
  await expect(intro).toHaveAttribute("style", "max-inline-size: 65ch;");
});

test("applies colors, font size and same-site shortcuts across pages by choice", async ({ context, page, popup }) => {
  for (const invalid of ["javascript:alert(1)", "//elsewhere.test/", "/\\elsewhere.test", "/../help"]) {
    expect(validShortcutPath(invalid)).toBe(false);
  }
  for (const invalid of ["javascript:alert(1)", "data:text/html,hi", "https://user:pass@example.org/",
    "https://@example.org/", "https:///example.org/", "//elsewhere.test/"]) {
    expect(validShortcutDestination(invalid)).toBe(false);
  }
  await context.route(customPage + "/**", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
  await page.goto(customPage + "/today");
  const intro = page.locator('[data-testid="intro"]');
  const editor = page.getByRole("dialog");
  async function begin(type, wholeSite = false) {
    await popup.getByRole("button", { name: "Check again" }).click();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    await expect(editor).toBeVisible();
    await intro.getByRole("heading").click();
    await editor.getByLabel("What should change?").selectOption(type);
    if (wholeSite) await editor.getByLabel("Apply to").selectOption("site");
  }
  async function save() {
    await editor.getByRole("button", { name: "Save change" }).click();
    await expect(editor).toHaveCount(0);
  }
  await begin("text-color", true);
  await editor.locator('input[type="color"]').fill("#123456");
  await save();
  await begin("background-color");
  await editor.locator('input[type="color"]').fill("#fedcba");
  await save();
  await begin("font-size", true);
  await editor.locator('input[type="number"]').fill("24");
  await save();
  await begin("font-family", true);
  await editor.locator('select[name="customValue"]').selectOption("serif");
  await save();
  await begin("add-site-shortcut", true);
  await editor.frameLocator('iframe[title="Shortcut label"]').getByRole("textbox").fill("Open journal archive");
  const path = editor.frameLocator('iframe[title="Destination URL or path"]').getByRole("textbox");
  await path.fill("//elsewhere.test/");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(editor.getByRole("status")).toContainText("starting with one slash");
  await path.fill("/archive#past");
  await save();
  await begin("add-site-shortcut", true);
  await editor.frameLocator('iframe[title="Shortcut label"]').getByRole("textbox").fill("Open documentation");
  await editor.frameLocator('iframe[title="Destination URL or path"]').getByRole("textbox").fill("https://docs.example.org/guide");
  await save();
  await expect(intro).toHaveCSS("background-color", "rgb(254, 220, 186)");
  await page.goto(customPage + "/week");
  await expect(intro).toHaveCSS("color", "rgb(18, 52, 86)");
  await expect(intro).toHaveCSS("font-size", "24px");
  await expect(intro).toHaveCSS("font-family", "Georgia, serif");
  await expect(intro).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("link", { name: "Open journal archive" })).toHaveAttribute("href", customPage + "/archive#past");
  await expect(page.getByRole("link", { name: "Open documentation" })).toHaveAttribute("href", "https://docs.example.org/guide");

  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  await manager.getByRole("button", { name: /^Edit Background color/ }).click();
  await manager.getByLabel("Apply to").selectOption("site");
  await manager.getByRole("button", { name: "Save changes" }).click();
  await expect(intro).toHaveCSS("background-color", "rgb(254, 220, 186)");
  await manager.getByRole("button", { name: /^Edit Font for/ }).click();
  await manager.getByRole("dialog", { name: "Edit saved change" }).locator('select[name="value"]').selectOption("sans");
  await manager.getByRole("button", { name: "Save changes" }).click();
  await expect(intro).toHaveCSS("font-family", "Arial, sans-serif");
  await manager.getByRole("button", { name: "Edit Shortcut to Open documentation" }).click();
  await manager.getByRole("dialog", { name: "Edit saved change" }).getByLabel("Destination URL or path")
    .fill("https://docs.example.org/reference");
  await manager.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("link", { name: "Open documentation" })).toHaveAttribute("href", "https://docs.example.org/reference");
});

test("saves, transfers and reuses one typography edit and preset across sites", async ({ context, page, popup }) => {
  for (const site of [customPage, secondCustomSite]) {
    await context.route(site + "/**", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
  }
  const editor = page.getByRole("dialog");
  const intro = page.locator("[data-testid=intro]");
  async function openTypography(site) {
    await page.goto(site + "/today");
    await page.bringToFront();
    await popup.getByRole("button", { name: "Check again" }).click();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    await expect(editor).toBeVisible();
    await intro.getByRole("heading").click();
    await editor.getByLabel("What should change?").selectOption("typography");
  }
  async function expectTypography() {
    await expect(intro).toHaveCSS("font-family", "Georgia, serif");
    await expect(intro).toHaveCSS("font-size", "23px");
    await expect(intro).toHaveCSS("color", "rgb(18, 52, 86)");
    await expect(intro).toHaveCSS("background-color", "rgb(254, 220, 186)");
  }
  await openTypography(customPage);
  await editor.locator('[name="font-family"]').selectOption("serif");
  await editor.locator('[name="font-size"]').fill("23");
  await editor.locator('[name="text-color"]').fill("#123456");
  await editor.locator('[name="background-color"]').fill("#fedcba");
  await editor.getByLabel("Save as a reusable preset").check();
  await editor.frameLocator('iframe[title="Preset name"]').getByRole("textbox").fill("Quiet reading");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expectTypography();
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);

  await openTypography(secondCustomSite);
  await editor.getByLabel("Typography preset").selectOption({ label: "Quiet reading" });
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  await expectTypography();

  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  const group = manager.getByRole("region", { name: secondCustomSite, exact: true });
  const toggle = group.getByRole("checkbox", { name: /^Enable Typography for/ });
  await toggle.uncheck();
  await expect(intro).not.toHaveAttribute("style");
  await toggle.check();
  await expectTypography();
  const [download] = await Promise.all([manager.waitForEvent("download"),
    manager.getByRole("button", { name: "Export edits" }).click()]);
  const backup = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(backup.presets).toEqual([{ name: "Quiet reading", values: {
    "font-family": "serif", "font-size": "23", "text-color": "#123456", "background-color": "#fedcba",
  } }]);
  await manager.getByRole("button", { name: "Remove preset Quiet reading" }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(manager.getByRole("button", { name: "Remove preset Quiet reading" })).toHaveCount(0);
  await expectTypography();
  await manager.locator("#backup-file").setInputFiles({ name: "backup.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)) });
  await manager.getByRole("dialog").getByRole("button", { name: "Import edits" }).click();
  await expect(manager.getByRole("button", { name: "Remove preset Quiet reading" })).toBeVisible();
  await group.getByRole("button", { name: /^Edit Typography for/ }).click();
  const form = manager.getByRole("dialog", { name: "Edit saved change" });
  await form.locator('[name="font-size"]').fill("27");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(intro).toHaveCSS("font-size", "27px");
  await openTypography(secondCustomSite);
  await editor.getByLabel("Typography preset").selectOption({ label: "Quiet reading" });
  await expect(editor.locator('[name="font-size"]')).toHaveValue("23");
});

test("applies, replaces and turns off one preset for a whole website without a selected section", async ({ context, page, popup }) => {
  for (const site of [customPage, secondCustomSite]) {
    await context.route(site + "/**", route => route.fulfill({
      contentType: "text/html",
      headers: { "Content-Security-Policy": "style-src 'none'" },
      body: "<!doctype html><main><h1>Reading</h1><p>Contents</p></main>",
    }));
  }
  await popup.evaluate(() => chrome.storage.local.set({ "typography-presets": [
    { id: "reading", name: "Reading", values: {
      "font-family": "serif", "font-size": "24", "text-color": "#123456", "background-color": "#fedcba",
    } },
    { id: "simple", name: "Simple", values: {
      "font-family": "sans", "font-size": "19", "text-color": "#252525", "background-color": "#eeeeee",
    } },
  ] }));
  await page.goto(customPage + "/first");
  await popup.getByRole("button", { name: "Check again" }).click();
  async function apply(name) {
    const panel = popup.locator("#website-typography");
    await expect(panel).toBeVisible();
    if (!await panel.evaluate(details => details.open)) await panel.locator("summary").click();
    await popup.getByLabel("Typography preset").selectOption({ label: name });
    await popup.getByRole("button", { name: "Apply to entire site" }).click();
    await expect(popup.getByRole("status")).toContainText("Applied " + name);
  }
  await apply("Reading");
  await expect(page.getByText("Contents")).toHaveCSS("font-size", "24px");
  await expect(page.getByRole("heading")).toHaveCSS("font-family", "Georgia, serif");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(254, 220, 186)");
  const second = await context.newPage();
  await second.goto(customPage + "/second");
  await expect(second.getByText("Contents")).toHaveCSS("color", "rgb(18, 52, 86)");
  await page.bringToFront();
  await apply("Simple");
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "19px");
  const toggle = popup.getByRole("checkbox", { name: "Website typography" });
  await expect(toggle).toHaveCount(1);
  await toggle.uncheck();
  await expect(page.getByText("Contents")).toHaveCSS("font-size", "16px");
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "16px");
  await toggle.check();
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "19px");
  await second.goto(secondCustomSite + "/second");
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "16px");
  await second.bringToFront();
  await popup.getByRole("button", { name: "Check again" }).click();
  await apply("Simple");
  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  await expect(manager.getByRole("region", { name: "Typography presets" })).toContainText("2 linked sites");
  await manager.getByRole("button", { name: "Edit preset Simple" }).click();
  const presetEditor = manager.getByRole("dialog", { name: "Edit typography preset" });
  await presetEditor.getByLabel("Preset name").fill("Larger reading");
  await presetEditor.locator('[name="font-size"]').fill("27");
  await presetEditor.getByRole("button", { name: "Save changes" }).click();
  await expect(manager.getByRole("status")).toContainText("Updated 2 linked sites.");
  await expect(page.getByText("Contents")).toHaveCSS("font-size", "27px");
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "27px");
  const [download] = await Promise.all([manager.waitForEvent("download"),
    manager.getByRole("button", { name: "Export edits" }).click()]);
  const backup = await readFile(await download.path());
  expect(JSON.parse(backup.toString()).edits.map(edit => edit.presetName)).toEqual(["Larger reading", "Larger reading"]);
  await popup.evaluate(sites => chrome.storage.local.remove(["typography-presets", ...sites.map(site => "page-edits:" + site)]),
    [customPage, secondCustomSite]);
  await expect(manager.getByRole("button", { name: "Edit preset Larger reading" })).toHaveCount(0);
  await manager.locator("#backup-file").setInputFiles({ name: "website-presets.json", mimeType: "application/json", buffer: backup });
  await manager.getByRole("dialog").getByRole("button", { name: "Import edits" }).click();
  const presetList = manager.getByRole("region", { name: "Typography presets" });
  await expect(presetList).toContainText("2 linked sites");
  const row = presetList.getByRole("listitem").filter({ has: manager.getByRole("button", { name: "Edit preset Larger reading" }) });
  const linked = row.getByRole("group", { name: "Linked websites" });
  const available = row.getByRole("group", { name: "Websites to link" });
  await expect(linked.getByRole("link", { name: "Open " + secondCustomSite })).toBeVisible();
  await linked.getByRole("button", { name: "Select all" }).click();
  await linked.getByRole("button", { name: "Unlink selected" }).click();
  await expect(manager.getByRole("status")).toContainText("Unlinked 2 websites.");
  await expect(linked).toHaveCount(0);
  await available.getByRole("checkbox", { name: customPage, exact: true }).check();
  await available.getByRole("checkbox", { name: secondCustomSite, exact: true }).check();
  await available.getByRole("button", { name: "Link selected" }).click();
  await expect(manager.getByRole("status")).toContainText("Linked 2 websites");
  await linked.getByRole("checkbox", { name: secondCustomSite, exact: true }).check();
  await linked.getByRole("button", { name: "Unlink selected" }).click();
  await expect(linked.getByRole("link", { name: "Open " + secondCustomSite })).toHaveCount(0);
  await expect(presetList).toContainText("1 linked site");
  const secondGroup = manager.getByRole("region", { name: secondCustomSite, exact: true });
  const siteToggle = secondGroup.getByRole("checkbox", { name: "Enable Website typography" });
  await expect(siteToggle).not.toBeChecked();
  await siteToggle.check();
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "27px");
  await presetList.getByRole("button", { name: "Edit preset Larger reading" }).click();
  await presetEditor.locator('[name="font-size"]').fill("29");
  await presetEditor.getByRole("button", { name: "Save changes" }).click();
  await expect(manager.getByRole("status")).toContainText("Updated 1 linked site.");
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "27px");
  await available.getByRole("checkbox", { name: secondCustomSite, exact: true }).check();
  await available.getByRole("button", { name: "Link selected" }).click();
  await expect(linked.getByRole("link", { name: "Open " + secondCustomSite })).toBeVisible();
  await expect(second.getByText("Contents")).toHaveCSS("font-size", "29px");
});

test("links only older website typography with one exact preset match", async ({ context }) => {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const sites = [customPage, secondCustomSite, "https://unmatched.example.test", "https://independent.example.test"];
  const ids = await worker.evaluate(sites => {
    const values = { "font-family": "serif", "font-size": "22", "text-color": "#123456", "background-color": "#fedcba" };
    const ambiguous = { ...values, "font-size": "23" };
    const data = { "typography-presets": [
      { id: "reading", name: "Reading", values },
      { id: "similar-a", name: "Similar A", values: ambiguous },
      { id: "similar-b", name: "Similar B", values: ambiguous },
    ] };
    const ids = sites.map((siteId, index) => {
      const id = crypto.randomUUID();
      data["page-edits:" + siteId] = [{ id, siteId, name: "Website typography", version: 2, siteWide: true,
        ...(index === 3 ? { presetId: null } : {}),
        actions: [{ type: "site-typography", target: { selector: "html", label: "Entire website" },
          values: [values, ambiguous, { ...values, "font-size": "24" }, values][index] }],
      }];
      data[id] = { version: 2, enabled: false };
      return id;
    });
    return chrome.storage.local.set(data).then(() => ids);
  }, sites);
  const manager = await context.newPage();
  await manager.goto(new URL("/manage.html", worker.url()).href);
  await expect(manager.getByRole("region", { name: "Typography presets" })).toContainText("1 linked site");
  const entries = await worker.evaluate(async ({ sites, ids }) => {
    const keys = sites.map(site => "page-edits:" + site);
    const saved = await chrome.storage.local.get([...keys, ...ids]);
    return keys.map((key, index) => [saved[key][0].presetId ?? null, saved[ids[index]]]);
  }, { sites, ids });
  expect(entries).toEqual(["reading", null, null, null].map(id => [id, { version: 2, enabled: false }]));
});

test("groups changes, repairs a missing target and reuses the group on another site", async ({ context, page, popup }) => {
  test.setTimeout(120000);
  let sidebarId = "sidebar";
  const markup = id => `<!doctype html><main><section id="${id}"><h2>Sidebar</h2></section>
    <section id="articles"><h2>Articles</h2></section><section id="tools"><h2>Tools</h2></section></main>`;
  await context.route(customPage + "/**", route => route.fulfill({ contentType: "text/html", body: markup(sidebarId) }));
  await context.route(secondCustomSite + "/**", route => route.fulfill({ contentType: "text/html", body: markup("resources") }));
  await page.goto(customPage + "/today");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const original = page.getByRole("dialog");
  await expect(original).toBeVisible();
  const select = (editor, label) => editor.getByLabel("Page section").selectOption({ label });
  await select(original, "Sidebar");
  await original.getByLabel("What should change?").selectOption("hide");
  await original.getByRole("button", { name: "Add to group" }).click();
  await select(original, "Tools");
  await original.getByLabel("What should change?").selectOption("move");
  await original.getByLabel("Next to").selectOption({ label: "Articles" });
  await original.getByRole("button", { name: "Add to group" }).click();
  await select(original, "Articles");
  await original.getByLabel("What should change?").selectOption("add-site-shortcut");
  await original.frameLocator('iframe[title="Shortcut label"]').getByRole("textbox").fill("Read more");
  await original.frameLocator('iframe[title="Destination URL or path"]').getByRole("textbox").fill("/more");
  await original.getByRole("button", { name: "Add to group" }).click();
  await original.getByRole("button", { name: "Preview group" }).click();
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("main > section").nth(1)).toHaveAttribute("id", "tools");
  await expect(page.getByRole("link", { name: "Read more" })).toBeVisible();
  await original.getByRole("button", { name: "Save group" }).click();
  await expect(original).toHaveCount(0);
  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  const toggle = manager.getByRole("checkbox", { name: "Enable Group of 3 changes" });
  await toggle.uncheck();
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("main > section").nth(1)).toHaveAttribute("id", "articles");
  await expect(page.getByRole("link", { name: "Read more" })).toHaveCount(0);
  await toggle.check();
  sidebarId = "new-sidebar";
  await page.reload();
  await expect(manager.getByText("Incompatible. sidebar — No target matched.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Read more" })).toHaveCount(0);
  await page.close();
  await manager.reload();
  await expect(manager.getByText("Needs repair (1)")).toBeVisible();
  await manager.getByRole("checkbox", { name: "Needs repair" }).check();
  await expect(manager.getByText("Incompatible. sidebar — No target matched.")).toBeVisible();
  await manager.getByRole("checkbox", { name: "Needs repair" }).uncheck();

  async function retarget(target, saveButton) {
    const editor = target.getByRole("dialog");
    await expect(editor).toBeVisible();
    const use = editor.getByRole("button", { name: "Use this target" });
    await select(editor, "Sidebar");
    await use.click();
    await select(editor, "Tools");
    await editor.getByLabel("Next to").selectOption({ label: "Articles" });
    await use.click();
    await select(editor, "Articles");
    await use.click();
    await editor.getByRole("button", { name: saveButton }).click();
    await expect(editor).toHaveCount(0);
  }
  const [repair] = await Promise.all([context.waitForEvent("page"),
    manager.getByRole("button", { name: "Repair targets for Group of 3 changes" }).click()]);
  await expect(manager.getByRole("status")).toContainText("Choose the replacement targets", { timeout: 20000 });
  await retarget(repair, "Save repair");
  await expect(manager.getByText("Needs repair (1)")).toHaveCount(0);
  await expect(repair.locator("#new-sidebar")).toBeHidden();
  await expect(repair.getByRole("link", { name: "Read more" })).toHaveAttribute("href", customPage + "/more");
  await manager.getByRole("button", { name: "Reuse group Group of 3 changes" }).click();
  await manager.getByLabel("Destination page URL").fill(secondCustomSite + "/today");
  const [copy] = await Promise.all([context.waitForEvent("page"),
    manager.getByRole("button", { name: "Open page picker" }).click()]);
  await expect(manager.getByRole("status")).toContainText("Choose the replacement targets", { timeout: 20000 });
  await retarget(copy, "Save group");
  await expect(copy.locator("#resources")).toBeHidden();
  await expect(copy.locator("main > section").nth(1)).toHaveAttribute("id", "tools");
  await expect(copy.getByRole("link", { name: "Read more" })).toHaveAttribute("href", secondCustomSite + "/more");
  const [download] = await Promise.all([manager.waitForEvent("download"),
    manager.getByRole("button", { name: "Export edits" }).click()]);
  const backup = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(backup.edits.map(edit => edit.actions.map(action => action.type))).toEqual(
    Array.from({ length: 2 }, () => ["hide", "move", "add-site-shortcut"]));
  const reused = manager.getByRole("region", { name: secondCustomSite, exact: true });
  await reused.getByRole("button", { name: "Edit Group of 3 changes" }).click();
  const groupEditor = manager.getByRole("dialog", { name: "Edit saved change" });
  await groupEditor.getByLabel("Shortcut label").fill("  More articles  ");
  await groupEditor.getByRole("button", { name: "Move down Hide section for resources" }).click();
  await expect(groupEditor.locator("legend").first()).toContainText("1. Move section");
  await groupEditor.getByRole("button", { name: "Move up Hide section for resources" }).click();
  await expect(groupEditor.locator("legend").first()).toContainText("1. Hide section");
  await groupEditor.getByLabel("Apply to").selectOption("site");
  await groupEditor.getByRole("button", { name: "Save changes" }).click();
  await expect(copy.getByRole("link", { name: "More articles" })).toBeVisible();
  await expect(reused.getByText("On-page edit · Entire site ·")).toBeVisible();
  const [shared] = await Promise.all([manager.waitForEvent("download"),
    reused.getByRole("button", { name: "Export Group of 3 changes for sharing" }).click()]);
  const sharedBackup = JSON.parse(await readFile(await shared.path(), "utf8"));
  expect(sharedBackup.edits).toHaveLength(1);
  expect(sharedBackup.edits[0].siteId).toBe(secondCustomSite);
});

test.describe("protected input fallback", () => {
  test.use({ blockTextFrame: true });
  test("offers a browser text dialog if the input frame does not load", async ({ page, popup }) => {
    await page.route(customPage + "/private-draft", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
    await page.goto(customPage + "/private-draft");
    await popup.getByRole("button", { name: "Check again" }).click();
    await popup.getByRole("button", { name: "Edit on page" }).click();
    const editor = page.getByRole("dialog");
    await expect(editor).toBeVisible();
    await page.locator("main h1").click();
    await expect(editor.getByRole("button", { name: "Enter text in a dialog" })).toBeVisible();
    page.once("dialog", dialog => dialog.accept("Private draft"));
    await editor.getByRole("button", { name: "Enter text in a dialog" }).click();
    await expect(editor.getByText("Text entered. Preview it or save your change.")).toBeVisible();
    await expect(page.locator("main h1")).toHaveText("Daily journal");
    await editor.getByRole("button", { name: "Preview on page" }).click();
    await expect(page.locator("main h1")).toHaveText("Private draft");
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("main h1")).toHaveText("Daily journal");
  });
});

for (const [state, message] of [
  ["missing", "Incompatible. No target matched."],
  ["ambiguous", "Incompatible. 2 targets matched."],
]) {
  test(`leaves the ${state} fixture untouched and explains why`, async ({ page, popup, request }) => {
    const url = fixture + state;
    await page.goto(url);
    const expectedMain = await originalMain(page, request, url);
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByText(message + " Patch version 1.")).toBeVisible();
    expect(await page.locator("main").innerHTML()).toBe(expectedMain);
  });
}

test.describe("without site access", () => {
  test.use({ siteAccess: false });
  test("offers permission before making any changes", async ({ page, popup }) => {
    await page.goto(fixture + "unique");
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByRole("button", { name: "Allow local demo site" })).toBeVisible();
    expect(await popup.evaluate(() => chrome.permissions.getAll())).toMatchObject({ origins: [] });
    await expect(page.getByRole("link", { name: "Open account settings" })).toHaveCount(0);
  });

  test("offers access to the active website before it can be edited", async ({ page, popup }) => {
    await page.route(customPage + "/**", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
    await page.goto(customPage + "/today");
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByRole("button", { name: "Allow access to journal.example.test" })).toBeVisible();
    await expect(popup.getByRole("button", { name: "Edit on page" })).toBeHidden();
    expect(await popup.evaluate(() => chrome.permissions.getAll())).toMatchObject({ origins: [] });
  });
});

test("persists toggles on reload and restores the original page when disabled", async ({ page, popup, request }) => {
  const url = fixture + "unique";
  await page.goto(url);
  const expectedMain = await originalMain(page, request, url);
  await popup.getByRole("button", { name: "Check again" }).click();
  const hide = popup.getByRole("checkbox", { name: "Hide billing tools" });
  const rename = popup.getByRole("checkbox", { name: "Rename account tools" });
  const shortcut = popup.getByRole("checkbox", { name: "Account settings shortcut" });
  await hide.check();
  await rename.check();
  const link = page.getByRole("link", { name: "Open account settings" });
  await expect(link).toHaveCount(1);
  await shortcut.uncheck();
  await expect(link).toHaveCount(0);
  await page.reload();
  const billing = page.locator('[aria-label="Billing tools"]');
  await expect(billing).toBeHidden();
  await expect(page.getByRole("heading", { name: "Your account tools" })).toBeVisible();
  await expect(link).toHaveCount(0);
  expect(await popup.evaluate(() => chrome.storage.local.get("rename-account-tools"))).toEqual({
    "rename-account-tools": { version: 1, enabled: true },
  });

  await hide.uncheck();
  await rename.uncheck();
  await expect(page.getByRole("heading", { name: "Account tools", exact: true })).toBeVisible();
  await expect(billing).toBeVisible();
  expect(await page.locator("main").innerHTML()).toBe(expectedMain);
});

test("requires the demo path even when the host is allowed", async ({ page, popup }) => {
  await page.route("http://127.0.0.1:4173/elsewhere", route => route.fulfill({
    contentType: "text/html",
    body: '<section data-account-tools aria-label="Account tools"></section><h2 id="account-settings">Account settings</h2>',
  }));
  await page.goto("http://127.0.0.1:4173/elsewhere");
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByRole("status")).toHaveText("No Patchwork patch for this page.");
  await expect(page.getByRole("link", { name: "Open account settings" })).toHaveCount(0);
});

test("validates all three declared actions", () => {
  expect(validAction({ type: "hide" })).toBe(true);
  expect(validAction({ type: "change-text", text: "Updated", selector: "h2" })).toBe(true);
  expect(validAction({ type: "add-shortcut", label: "Settings", fragment: "settings" })).toBe(true);
  expect(validAction({ type: "hide", script: "alert(1)" })).toBe(false);
  expect(validAction({ type: "change-text", text: "Updated" })).toBe(false);
  expect(validAction({ type: "add-shortcut", label: "Settings", fragment: "https://example.com" })).toBe(false);
  expect(validPatchActions([])).toBe(false);
  expect(validPatchActions([null])).toBe(false);
  expect(validPatchActions([{ type: "hide", target: { selector: "section", label: "Tools" } }])).toBe(true);
  const anchor = { selector: "section[aria-label]", label: "Tools" };
  expect(validAction({ type: "move", position: "before", anchor })).toBe(true);
  expect(validAction({ type: "move", position: "inside", anchor })).toBe(false);
  expect(validAction({ type: "move", position: "after", anchor: { label: "Tools" } })).toBe(false);
});

for (const [layout, detail] of [
  ["missing", "No target matched."],
  ["ambiguous", "2 targets matched."],
]) {
  test(`skips the entire workspace patch when project tools are ${layout}`, async ({ page, popup, request }) => {
    const url = workspace + layout;
    await page.goto(url);
    const expectedMain = await originalMain(page, request, url);
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByText(`Incompatible. Project tools — ${detail} Patch version 1.`)).toBeVisible();
    expect(await page.locator("main").innerHTML()).toBe(expectedMain);
  });
}

test("rolls back and recovers both workspace actions as the layout changes", async ({ page, popup }) => {
  await page.goto(workspace + "dynamic");
  const suggestions = page.locator('[aria-label="Suggestions"]');
  const shortcut = page.getByRole("link", { name: "Open projects" });
  await expect(shortcut).toHaveCount(1);
  await expect(suggestions).toBeHidden();

  await page.getByRole("button", { name: "Duplicate project tools" }).click();
  await expect(shortcut).toHaveCount(0);
  await expect(suggestions).toBeVisible();
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByText("Incompatible. Project tools — 2 targets matched. Patch version 1.")).toBeVisible();

  await page.getByRole("button", { name: "Restore project tools" }).click();
  await expect(shortcut).toHaveCount(1);
  await expect(suggestions).toBeHidden();

  await page.getByRole("button", { name: "Restore project tools" }).click();
  await expect(shortcut).toHaveCount(1);
  await shortcut.click();
  await expect(page).toHaveURL(workspace + "dynamic#projects");
  await page.getByRole("button", { name: "Remove project tools" }).click();
  await expect(suggestions).toBeVisible();
  await expect(shortcut).toHaveCount(0);
});

test("edits a clicked section in place and undoes the saved change from the popup", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  await popup.getByRole("button", { name: "Check again" }).click();
  const open = popup.getByRole("button", { name: "Edit on page" });
  await open.click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "Account tools", exact: true }).click();
  await expect(editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" })).toHaveValue("Account tools");
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("My account");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "My account", exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "My account", exact: true })).toBeVisible();
  await open.click();
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "My account", exact: true }).click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("My settings");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByRole("heading", { name: "My settings", exact: true })).toBeVisible();
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByText("Active. Your on-page change is applied. Patch version 2.")).toBeVisible();
  const toggle = popup.getByRole("checkbox", { name: "Rename Account tools", exact: true });
  await expect(toggle).toHaveCount(1);
  await toggle.uncheck();
  await expect(page.getByRole("heading", { name: "Account tools", exact: true })).toBeVisible();
});

test("the page editor refuses ambiguous sections and cancels with Escape", async ({ page, popup }) => {
  await page.goto(fixture + "ambiguous");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "Account tools", exact: true }).first().click();
  await expect(editor.getByRole("status")).toContainText("uniquely named section");
  await expect(editor.getByRole("button", { name: "Save change" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Account tools", exact: true })).toHaveCount(2);
});

test("edits a regular website and keeps the saved change on its original page", async ({ page, popup }) => {
  await page.route(customPage + "/**", route => route.fulfill({
    contentType: "text/html",
    headers: { "Content-Security-Policy": "style-src 'none'" },
    body: customMarkup,
  }));
  await page.goto(customPage + "/today");
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByRole("button", { name: "Sync patches" })).toBeVisible();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toHaveCSS("position", "fixed");
  await page.getByRole("heading", { name: "Daily journal" }).click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("My journal");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByRole("heading", { name: "My journal" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "My journal" })).toBeVisible();
  await page.evaluate(() => history.pushState(null, "", "/archive"));
  await expect(page.getByRole("heading", { name: "Daily journal" })).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.getByRole("heading", { name: "My journal" })).toBeVisible();
  await page.goto(customPage + "/archive");
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("heading", { name: "Daily journal" })).toBeVisible();
  await expect(popup.getByRole("checkbox", { name: "Rename Daily journal" })).toHaveCount(0);
  const otherSite = "https://another.example.test";
  await page.route(otherSite + "/**", route => route.fulfill({ contentType: "text/html", body: customMarkup }));
  await page.goto(otherSite + "/today");
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByRole("button", { name: "Allow access to another.example.test" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Daily journal" })).toBeVisible();
});

test("edits an unlabelled article on a regular website", async ({ page, popup }) => {
  const url = customPage + "/plain-article";
  await page.route(url, route => route.fulfill({ contentType: "text/html",
    body: "<main><article><h2>Original title</h2><p>First paragraph</p><p>Second paragraph</p></article></main>" }));
  await page.goto(url);
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  const search = editor.getByRole("searchbox", { name: "Find a section" });
  await search.fill("no such section");
  await expect(editor.getByText("No matching sections.")).toBeVisible();
  await search.fill("ORIGINAL TITLE (article)");
  await expect(editor.getByText("1 matching section")).toBeVisible();
  await search.press("Enter");
  await expect(editor.getByRole("heading", { name: "Original title" })).toBeVisible();
  await editor.getByLabel("What should change?").selectOption("hide");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator("article")).toBeHidden();
  await page.reload();
  await expect(page.locator("article")).toBeHidden();
});

test("finds repeated semantic sections by heading and supports scope, history, pause and sync backup", async ({ context, page, popup }) => {
  await context.route(customPage + "/**", route => route.fulfill({ contentType: "text/html",
    body: "<main><article><h2>First story</h2></article><article><h2>Second story</h2></article></main>" }));
  await page.goto(customPage + "/docs/start");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Page section").selectOption({ label: "Second story (article)" });
  await editor.getByLabel("What should change?").selectOption("hide");
  await editor.getByLabel("Apply to").selectOption("site");
  await editor.getByRole("button", { name: "Save change" }).click();
  const story = page.locator("article").nth(1);
  await expect(story).toBeHidden();
  await page.bringToFront();
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Pause this site" }).click();
  await expect(story).toBeVisible();
  await popup.getByRole("button", { name: "Resume this site" }).click();
  await expect(story).toBeHidden();
  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  await manager.getByRole("button", { name: "Edit Hide Second story" }).click();
  const dialog = manager.getByRole("dialog", { name: "Edit saved change" });
  await dialog.getByText("URL rules", { exact: true }).click();
  await dialog.getByLabel("Include path").fill("/docs/*");
  await dialog.getByLabel("Exclude path").fill("/docs/private/*");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto(customPage + "/docs/private/start");
  await expect(story).toBeVisible();
  await manager.getByRole("button", { name: "Restore previous version" }).click();
  await manager.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(story).toBeHidden();
  await manager.getByRole("button", { name: "Save to browser sync" }).click();
  await manager.getByRole("button", { name: "Save backup", exact: true }).click();
  await expect(manager.getByRole("status")).toContainText("Saved a backup to browser sync.");
  await manager.getByRole("button", { name: "Remove Hide Second story", exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(story).toBeVisible();
  await manager.getByRole("button", { name: "Import from browser sync" }).click();
  await manager.getByRole("button", { name: "Import backup", exact: true }).click();
  await expect(manager.getByRole("checkbox", { name: "Enable Hide Second story" })).not.toBeChecked();
});

test("moves a clicked section, preserves its position on reload, and restores it when disabled", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "Billing tools" }).click();
  await editor.getByLabel("What should change?").selectOption("move");
  await page.getByRole("heading", { name: "Account tools" }).click();
  await expect(editor.getByText("Billing tools will move before Account tools.")).toBeVisible();
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  const sections = page.locator("main > section[data-account-tools]");
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await page.reload();
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await popup.getByRole("button", { name: "Edit on page" }).click();
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "Account tools" }).click();
  await editor.getByLabel("What should change?").selectOption("move");
  await editor.getByLabel("Next to").selectOption({ label: "Billing tools" });
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor.getByRole("status")).toContainText("Turn off the other move in this group first.");
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await page.keyboard.press("Escape");
  await popup.getByRole("checkbox", { name: "Move Billing tools" }).uncheck();
  await expect(sections).toHaveText(["Account tools", "Billing tools"]);
});

test("reverses a move when the destination leaves its group and recovers when it returns", async ({ page, popup }) => {
  await page.route(customPage + "/layout", route => route.fulfill({
    contentType: "text/html",
    body: '<main><section id="start"><h2>Start</h2></section><section id="middle"><h2>Middle</h2></section>' +
      '<section id="end"><h2>End</h2></section></main><aside></aside>',
  }));
  await page.goto(customPage + "/layout");
  const check = popup.getByRole("button", { name: "Check again" });
  await check.click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "End" }).click();
  await editor.getByLabel("What should change?").selectOption("move");
  await editor.getByLabel("Place it").selectOption("after");
  await editor.getByLabel("Next to").selectOption({ label: "Start" });
  await editor.getByRole("button", { name: "Save change" }).click();
  const headings = page.locator("main h2");
  await expect(headings).toHaveText(["Start", "End", "Middle"]);
  await page.evaluate(() => document.querySelector("aside").append(document.querySelector("#start")));
  await expect(headings).toHaveText(["Middle", "End"]);
  await check.click();
  await expect(popup.getByText(/must be in the same group/)).toBeVisible();
  await page.evaluate(() => document.querySelector("main").prepend(document.querySelector("#start")));
  await expect(headings).toHaveText(["Start", "End", "Middle"]);
});

test("previews a rename without saving it and saves only when requested", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  const check = popup.getByRole("button", { name: "Check again" });
  await check.click();
  const open = popup.getByRole("button", { name: "Edit on page" });
  const heading = name => page.locator("main").getByRole("heading", { name, exact: true });
  const editor = page.getByRole("dialog");

  await open.click();
  await expect(editor).toBeVisible();
  await heading("Billing tools").click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("Payment center");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(heading("Payment center")).toBeVisible();
  await expect(editor.getByRole("status")).toContainText("Preview only");
  await check.click();
  await expect(popup.getByRole("checkbox", { name: "Rename Billing tools", exact: true })).toHaveCount(0);
  await expect(heading("Payment center")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(heading("Billing tools")).toBeVisible();

  await open.click();
  await expect(editor).toBeVisible();
  await heading("Billing tools").click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("New billing");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(heading("New billing")).toBeVisible();
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(heading("New billing")).toBeVisible();
});

test("reverting a move preview restores the previously saved order", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  await popup.getByRole("button", { name: "Check again" }).click();
  const open = popup.getByRole("button", { name: "Edit on page" });
  const editor = page.getByRole("dialog");
  const sections = page.locator("main > section[data-account-tools]");
  async function draftMove(position) {
    await open.click();
    await expect(editor).toBeVisible();
    await page.locator("main").getByRole("heading", { name: "Billing tools", exact: true }).click();
    await editor.getByLabel("What should change?").selectOption("move");
    await editor.getByLabel("Place it").selectOption(position);
    await editor.getByLabel("Next to").selectOption({ label: "Account tools" });
  }

  await draftMove("before");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(editor).toHaveCount(0);
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await draftMove("after");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(sections).toHaveText(["Account tools", "Billing tools"]);
  await editor.getByRole("button", { name: "Revert preview" }).click();
  await expect(sections).toHaveText(["Billing tools", "Account tools"]);
  await expect(editor.getByRole("status")).toHaveText("Preview reverted.");
  await expect(editor.getByLabel("Place it")).toHaveValue("after");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
});

test("ends a preview if the website makes the target ambiguous", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.getByRole("heading", { name: "Billing tools" }).click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("Temporary heading");
  await editor.getByRole("button", { name: "Preview on page" }).click();
  await expect(page.getByRole("heading", { name: "Temporary heading" })).toBeVisible();
  await expect(editor.getByRole("status")).toContainText("Preview only");
  await page.evaluate(() => {
    const duplicate = document.createElement("section");
    duplicate.setAttribute("aria-label", "Billing tools");
    document.querySelector("main").append(duplicate);
  });
  await expect(page.getByRole("heading", { name: "Billing tools" })).toBeVisible();
  await expect(editor.getByRole("status")).toHaveText("Incompatible. 2 targets matched.");
  await expect(editor.getByRole("button", { name: "Preview on page" })).toBeEnabled();
});

test("removes a local edit and restores the page after confirmation", async ({ page, popup }) => {
  await page.goto(fixture + "unique");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  const heading = name => page.locator("main").getByRole("heading", { name, exact: true });
  await expect(editor).toBeVisible();
  await heading("Billing tools").click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox", { name: "New heading" }).fill("Temporary billing");
  await editor.getByRole("button", { name: "Save change" }).dispatchEvent("click");
  await expect(editor).toBeVisible();
  await expect(heading("Billing tools")).toBeVisible();
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByRole("heading", { name: "Temporary billing" })).toBeVisible();
  await popup.getByRole("button", { name: "Check again" }).click();
  const remove = popup.getByRole("button", { name: "Remove Rename Billing tools", exact: true });
  await remove.click();
  await popup.getByRole("button", { name: "Keep edit" }).click();
  await expect(page.getByRole("heading", { name: "Temporary billing" })).toBeVisible();
  await remove.click();
  await popup.getByRole("button", { name: "Remove edit", exact: true }).click();
  await expect(popup.getByRole("status")).toHaveText("Removed Rename Billing tools.");
  await expect(page.getByRole("heading", { name: "Billing tools", exact: true })).toBeVisible();
  await page.reload();
  await popup.getByRole("button", { name: "Check again" }).click();
  await expect(popup.getByRole("checkbox", { name: "Rename Billing tools", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Billing tools", exact: true })).toBeVisible();
});

test("publishes a custom patch, syncs a revision and rolls it back", async ({ context, page, popup, playwright }) => {
  test.skip(!process.env.PATCHWORK_TEST_SERVICE, "Start the API with a test database and set PATCHWORK_TEST_SERVICE=1.");
  test.setTimeout(90000);

  const baseURL = "http://127.0.0.1:" + servicePort + "/";
  const studio = await context.newPage();
  await studio.goto(baseURL);
  const username = "author-" + Date.now();
  await studio.getByLabel("Username").fill(username);
  await studio.getByLabel("Password").fill(randomUUID());
  await studio.getByRole("button", { name: "Create account" }).click();
  await expect(studio.getByRole("heading", { name: "Your patches" })).toBeVisible();

  const patchName = "Custom account tools " + Date.now();
  await studio.getByLabel("Patch name").fill(patchName);
  const action = studio.getByRole("group", { name: "Page change", exact: true });
  await action.getByLabel("What should change?").selectOption("change-text");
  await action.getByLabel("Which section?").selectOption("Account tools");
  await expect(action.getByLabel("Text element selector")).toBeHidden();
  await action.getByLabel("New heading").fill("My account tools");
  await expect(action.getByText("Account tools → My account tools")).toBeVisible();
  await studio.getByRole("button", { name: "Add another change" }).click();
  const style = action.nth(1);
  await style.getByLabel("What should change?").selectOption("style");
  await style.getByLabel("Which section?").selectOption("Account tools");
  await studio.getByRole("button", { name: "Publish version" }).click();
  await expect(studio.getByRole("status")).toContainText("Published version 1");

  await page.goto(fixture + "unique");
  await page.bringToFront();
  await popup.getByRole("button", { name: "Check again" }).click();
  const sync = popup.getByRole("button", { name: "Sync patches" });
  await sync.click();
  const toggle = popup.getByRole("checkbox", { name: patchName });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(page.getByRole("heading", { name: "My account tools" })).toBeVisible();
  await expect(page.locator('section[aria-label="Account tools"]')).toHaveCSS("outline-style", "solid");

  await expect(action.first().getByLabel("Which section?")).toHaveValue("Account tools");
  await expect(action.first().getByLabel("Target CSS selector")).toBeHidden();
  await action.first().getByLabel("New heading").fill("Updated account tools");
  await studio.getByRole("button", { name: "Publish version" }).click();
  await expect(studio.getByRole("status")).toContainText("Published version 2");
  await page.bringToFront();
  await context.serviceWorkers()[0].evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 301000;
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Updated account tools" })).toBeVisible();

  const versionSelect = studio.getByLabel("Version history");
  await versionSelect.selectOption("1");
  await studio.getByRole("button", { name: "Make version active" }).click();
  await expect(studio.getByRole("status")).toContainText("Version 1 is active");
  await page.bringToFront();
  await sync.click();
  await expect(page.getByRole("heading", { name: "My account tools" })).toBeVisible();
  await toggle.uncheck();
  await expect(page.getByRole("heading", { name: "Account tools", exact: true })).toBeVisible();
  await expect(page.locator('section[aria-label="Account tools"]')).toHaveCSS("outline-style", "none");

  const other = await playwright.request.newContext({ baseURL });
  try {
    const contract = await other.get("/openapi.yaml");
    expect(contract.ok()).toBe(true);
    expect(await contract.text()).toContain("/api/patches/{id}/active/{version}");
    const catalog = await (await other.get("/api/patches")).json();
    const patch = catalog.find(item => item.name === patchName);
    expect(patch).toMatchObject({ version: 1, activeVersion: 1 });
    const history = await (await other.get("/api/patches/" + patch.id + "/versions")).json();
    expect(history.map(entry => entry.actions[0].text)).toEqual(["Updated account tools", "My account tools"]);

    async function csrf() {
      const { header, token } = await (await other.get("/api/csrf")).json();
      return { [header]: token };
    }
    const credentials = { username: "other-" + Date.now(), password: randomUUID() };
    expect((await other.post("/api/accounts", { headers: await csrf(), data: credentials })).status()).toBe(201);
    expect((await other.post("/login", { headers: await csrf(), form: credentials })).status()).toBe(204);
    expect((await other.put("/api/patches/" + patch.id + "/active/2", { headers: await csrf() })).status()).toBe(403);
    expect((await other.post("/api/patches", {
      headers: await csrf(), data: { siteId: "account", name: "Invalid", actions: [{ type: "unknown" }] },
    })).status()).toBe(400);
    expect((await other.post("/api/patches", {
      headers: await csrf(),
      data: { siteId: "account", name: "Invalid", actions: [{
        type: "change-text", target: { selector: "section", label: "Account tools" }, selector: ":self", text: "Invalid",
      }] },
    })).status()).toBe(400);
  } finally {
    await other.dispose();
  }
  await studio.getByRole("button", { name: "New patch" }).click();
  const websitePatch = "Journal patch " + Date.now();
  await studio.getByLabel("Patch name").fill(websitePatch);
  await studio.getByLabel("Page to customize").selectOption("__custom");
  await studio.getByLabel("Website URL").fill(customPage + "/daily");
  await action.getByLabel("What should change?").selectOption("hide");
  await action.getByLabel("Which section?").selectOption({ label: "Custom section…" });
  await action.getByLabel("Target CSS selector").fill("section");
  await action.getByLabel("Target aria-label").fill("Sidebar");
  await studio.getByRole("button", { name: "Publish version" }).click();
  await expect(studio.getByRole("status")).toContainText("Published version 1");
  await page.route(customPage + "/**", route => route.fulfill({ contentType: "text/html",
    body: '<main><section aria-label="Sidebar"><h2>Sidebar</h2></section></main>' }));
  await page.goto(customPage + "/daily");
  await page.bringToFront();
  await popup.getByRole("button", { name: "Check again" }).click();
  await sync.click();
  const publishedToggle = popup.getByRole("checkbox", { name: websitePatch });
  await expect(publishedToggle).not.toBeChecked();
  await publishedToggle.check();
  await expect(page.getByRole("region", { name: "Sidebar" })).toBeHidden();
});


test("hides flex sections on regular websites and toggles all edits for a site", async ({ context, page, popup }) => {
  await page.route(customPage + "/flex", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><style>#banner { display: flex; }</style><main><h1 id="title">Welcome</h1><section id="banner"><h2>Banner</h2></section></main>',
  }));
  await page.goto(customPage + "/flex");
  await popup.getByRole("button", { name: "Check again" }).click();
  await popup.getByRole("button", { name: "Edit on page" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor).toBeVisible();
  await page.locator("#banner").click();
  await editor.getByLabel("What should change?").selectOption("hide");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(page.locator("#banner")).toBeHidden();

  await popup.getByRole("button", { name: "Edit on page" }).click();
  await expect(editor).toBeVisible();
  await page.locator("#title").click();
  await editor.frameLocator('iframe[title="New heading"]').getByRole("textbox").fill("Updated title");
  await editor.getByRole("button", { name: "Save change" }).click();
  await expect(page.locator("#title")).toHaveText("Updated title");

  const [manager] = await Promise.all([context.waitForEvent("page"),
    popup.getByRole("link", { name: "Manage Patchwork" }).click()]);
  const site = manager.getByRole("region", { name: customPage, exact: true });
  await site.getByRole("button", { name: "Turn off all" }).click();
  await expect(page.locator("#banner")).toBeVisible();
  await expect(page.locator("#title")).toHaveText("Welcome");
  await expect(site.getByRole("button", { name: "Turn on all" })).toBeVisible();
  await site.getByRole("button", { name: "Turn on all" }).click();
  await expect(page.locator("#banner")).toBeHidden();
  await expect(page.locator("#title")).toHaveText("Updated title");
});
