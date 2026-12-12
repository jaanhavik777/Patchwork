import { sites } from "./demo-patch.js";

const status = document.querySelector("#status");
const list = document.querySelector("#patches");
const grant = document.querySelector("#grant");
const recheck = document.querySelector("#recheck");

const accessButtons = sites.map(site => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = site.accessLabel;
  button.hidden = true;
  button.addEventListener("click", async () => {
    try {
      if (await chrome.permissions.request({ origins: [site.host] })) await refresh();
      else status.textContent = "Site access declined. You can request it again here.";
    } catch {
      status.textContent = "Chrome could not grant site access.";
    }
  });
  grant.append(button);
  return { site, button };
});

async function refresh(request = { type: "check-active-tab" }) {
  recheck.disabled = true;
  list.inert = true;
  let focusTarget;
  try {
    const result = await chrome.runtime.sendMessage(request);
    for (const { site, button } of accessButtons) button.hidden = !result.access?.includes(site.id);
    list.replaceChildren();
    status.textContent = result.access ? "Allow access to the demo site you want to patch." : result.message;
    for (const patch of result.patches ?? []) {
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
      list.append(section);
      if (request.id === patch.id) focusTarget = toggle;
    }
  } catch {
    status.textContent = "Patchwork could not check this page.";
  } finally {
    recheck.disabled = false;
    list.inert = false;
    focusTarget?.focus();
  }
}

recheck.addEventListener("click", () => refresh());
refresh();
