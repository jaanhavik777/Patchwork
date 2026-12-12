import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  webServer: {
    command: "npm run demo",
    url: "http://127.0.0.1:4173/patchwork-demo/unique",
    reuseExistingServer: !process.env.CI,
  },
});
