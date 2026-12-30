import { sites } from "./demo-patch.js";

const browser = globalThis.browser ?? globalThis.chrome;

const status = document.querySelector("#status");
const list = document.querySelector("#patches");
const grant = document.querySelector("#grant");
const recheck = document.querySelector("#recheck");
const sync = document.querySelector("#sync");
const edit = document.querySelector("#edit");
const pauseSite = document.querySelector("#pause-site");
const siteSettings = document.querySelector("#site-settings");
const revoke = document.querySelector("#revoke");
const typography = document.querySelector("#website-typography");
const typographyForm = document.querySelector("#website-typography-form");
const preset = document.querySelector("#website-preset");
const applyPreset = document.querySelector("#apply-website-preset");
const allowSite = document.createElement("button");
allowSite.type = "button";
allowSite.hidden = true;
grant.append(allowSite);
let requestedHost;
let grantedHost;
let typographySite;

allowSite.addEventListener("click", async () => {
  const host = requestedHost;
  if (!host) return;
  allowSite.disabled = true;
  try {
    if (await browser.permissions.request({ origins: [host] })) await refresh();
    else status.textContent = "Site access declined. You can request it again here.";
  } catch {
    status.textContent = "Your browser could not grant site access.";
  } finally {
    allowSite.disabled = false;
  }
});

const accessButtons = sites.map(site => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = site.accessLabel;
  button.hidden = true;
  button.addEventListener("click", async () => {
    try {
      if (await browser.permissions.request({ origins: [site.host] })) await refresh();
      else status.textContent = "Site access declined. You can request it again here.";
    } catch {
      status.textContent = "Your browser could not grant site access.";
    }
  });
  grant.append(button);
  return { site, button };
});

async function refresh(request = { type: "check-active-tab" }) {
  recheck.disabled = true;
  sync.disabled = true;
  edit.disabled = true;
  pauseSite.disabled = true;
  revoke.disabled = true;
  preset.disabled = applyPreset.disabled = true;
  list.inert = true;
  let focusTarget;
  try {
    const result = await browser.runtime.sendMessage(request);
    sync.hidden = !result.canSync;
    edit.hidden = !result.canEdit;
    grantedHost = result.siteHost;
    pauseSite.hidden = !grantedHost || !result.siteId;
    pauseSite.textContent = result.paused ? "Resume this site" : "Pause this site";
    const selection = typographySite === result.siteId ? preset.value : "";
    typographySite = result.siteId;
    const presets = result.typographyPresets ?? [];
    typography.hidden = !presets.length;
    if (typography.hidden) typography.open = false;
    preset.replaceChildren(new Option("Choose a preset", ""), ...presets.map(item => new Option(item.name, item.id)));
    preset.value = presets.some(item => item.id === selection) ? selection : "";
    siteSettings.hidden = !grantedHost;
    if (siteSettings.hidden) siteSettings.open = false;
    requestedHost = result.siteAccess?.host;
    allowSite.hidden = !requestedHost;
    allowSite.textContent = requestedHost ? "Allow access to " + result.siteAccess.name : "";
    for (const { site, button } of accessButtons) button.hidden = !result.access?.includes(site.id);
    list.replaceChildren();
    status.textContent = result.message ?? (result.siteAccess ? "Allow access, then choose Edit on page. The local demo server is optional." :
      "Allow access to the demo site to use its patches.");
    for (const patch of result.paused ? [] : result.patches ?? []) {
      const section = document.createElement("section");
      const label = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = patch.enabled;
      toggle.addEventListener("change", () => refresh({ type: "set-enabled", id: patch.id, enabled: toggle.checked }));
      label.append(toggle, " " + patch.name);
      const detail = document.createElement("p");
      detail.id = patch.id + "-status";
      toggle.setAttribute("aria-describedby", detail.id);
      detail.toggleAttribute("data-incompatible", patch.message.startsWith("Incompatible."));
      detail.textContent = `${patch.message} Patch version ${patch.version}.`;
      section.append(label, detail);
      if (patch.removable) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove-edit";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", "Remove " + patch.name);
        const confirmation = document.createElement("div");
        confirmation.className = "remove-confirmation";
        confirmation.hidden = true;
        const prompt = document.createElement("p");
        prompt.textContent = "Remove this saved edit and undo its change?";
        const keep = document.createElement("button");
        keep.type = "button";
        keep.textContent = "Keep edit";
        const confirm = document.createElement("button");
        confirm.type = "button";
        confirm.textContent = "Remove edit";
        const toggleConfirmation = open => {
          confirmation.hidden = !open;
          remove.hidden = open;
          (open ? keep : remove).focus();
        };
        remove.onclick = () => toggleConfirmation(true);
        keep.onclick = () => toggleConfirmation(false);
        confirm.onclick = () => refresh({ type: "remove-page-edit", id: patch.id });
        confirmation.append(prompt, keep, confirm);
        section.append(remove, confirmation);
      }
      list.append(section);
      if (request.id === patch.id) focusTarget = toggle;
    }
  } catch {
    status.textContent = "Patchwork could not check this page.";
  } finally {
    recheck.disabled = false;
    sync.disabled = false;
    edit.disabled = false;
    pauseSite.disabled = false;
    revoke.disabled = false;
    preset.disabled = applyPreset.disabled = false;
    list.inert = false;
    if (request.type === "revoke-site") {
      const grantButton = grant.querySelector("button:not([hidden])");
      (grantButton ?? (siteSettings.hidden ? recheck : revoke)).focus();
    } else if (request.type === "remove-page-edit") (edit.hidden ? recheck : edit).focus();
    else focusTarget?.focus();
  }
}
pauseSite.addEventListener("click", () => refresh({ type: "toggle-site-pause", siteId: typographySite }));

recheck.addEventListener("click", () => refresh());
typographyForm.addEventListener("submit", event => {
  event.preventDefault();
  if (preset.value && typographySite) {
    void refresh({ type: "apply-site-typography", siteId: typographySite, presetId: preset.value });
  }
});
sync.addEventListener("click", async () => {
  if (typographySite?.startsWith("http")) {
    if (!await browser.permissions.request({ origins: ["http://127.0.0.1/*"] })) {
      status.textContent = "Local Patch Studio access declined. Grant it to sync patches for this site.";
      return;
    }
  }
  await refresh({ type: "sync-patches" });
});
edit.addEventListener("click", async () => {
  edit.disabled = true;
  try {
    const result = await browser.runtime.sendMessage({ type: "edit-page" });
    if (!result.editing) {
      status.textContent = result.message ?? "Patchwork could not open the editor. Reload this page and try again.";
    } else if (!await browser.tabs.getCurrent()) {
      window.close();
    } else {
      status.textContent = "Choose a section on the page.";
    }
  } catch {
    status.textContent = "Patchwork could not open the page editor.";
  } finally {
    edit.disabled = false;
  }
});
revoke.addEventListener("click", () => refresh({ type: "revoke-site", host: grantedHost }));
document.querySelector("#manage-link").addEventListener("click", event => {
  event.preventDefault();
  browser.runtime.openOptionsPage().catch(() => {
    status.textContent = "Patchwork could not open the management page.";
  });
});
refresh();
