import { chromium, expect, test as base } from "@playwright/test";
import { fileURLToPath } from "node:url";

const extension = fileURLToPath(new URL("../extension", import.meta.url));
const fixture = "http://127.0.0.1:4173/patchwork-demo/";
const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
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
  await expect(popup.getByRole("status")).toHaveText(
    "Active. The account settings shortcut is on this page. Patch version 1.",
  );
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
    const original = await (await request.get(url)).text();
    await page.goto(url);
    await popup.getByRole("button", { name: "Check again" }).click();
    await expect(popup.getByRole("status")).toHaveText(message + " Patch version 1.");
    const expectedMain = original.match(/<main>([\s\S]*?)<\/main>/)[1];
    expect(await page.locator("main").innerHTML()).toBe(expectedMain);
  });
}
