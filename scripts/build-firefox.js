import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const source = new URL("../extension/", import.meta.url);
const output = new URL("../dist/firefox/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
manifest.background = { scripts: [manifest.background.service_worker], type: "module" };
manifest.browser_specific_settings = {
  gecko: {
    id: "patchwork@patchwork.local",
    strict_min_version: "145.0",
    data_collection_permissions: { required: ["none"] },
  },
};
for (const resource of manifest.web_accessible_resources) delete resource.use_dynamic_url;
await mkdir(output, { recursive: true });
await cp(source, output, { recursive: true });
await writeFile(new URL("manifest.json", output), JSON.stringify(manifest, null, 2) + "\n");
console.log("Firefox version built in dist/firefox");
