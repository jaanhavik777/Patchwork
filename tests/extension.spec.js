import { chromium, expect, test as base } from "@playwright/test";
import { cp, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validAction, validPatchActions } from "../extension/demo-patch.js";

const extension = fileURLToPath(new URL("../extension", import.meta.url));
const fixture = "http://127.0.0.1:4173/patchwork-demo/";
const workspace = "http://localhost:4173/workspace-demo/";

async function originalMain(page, request, url) {
  const response = await request.get(url);
  expect(response.ok()).toBe(true);
  return page.evaluate(html => new DOMParser().parseFromString(html, "text/html")
    .querySelector("main").innerHTML, await response.text());
}

const test = base.extend({
  siteAccess: [true, { option: true }],
  context: async ({ siteAccess }, use, testInfo) => {
    let directory = extension;
    if (siteAccess) {
      // Model an accepted grant without depending on Chromium's native permission dialog.
      directory = testInfo.outputPath("extension");
      await cp(extension, directory, { recursive: true });
      const manifestPath = testInfo.outputPath("extension", "manifest.json");
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      manifest.host_permissions = manifest.optional_host_permissions;
      delete manifest.optional_host_permissions;
      await writeFile(manifestPath, JSON.stringify(manifest));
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
  await expect(page.getByRole("heading", { name: "Account tools" })).toBeVisible();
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
