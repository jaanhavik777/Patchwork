import { hostPermission, patches, site, validAction } from "./demo-patch.js";
import { reconcile } from "./content.js";

// Serialize writes and page updates so an earlier check cannot reapply a disabled patch.
let pending = Promise.resolve();
function enqueue(task) {
  const result = pending.then(task);
  pending = result.catch(console.error);
  return result;
}

async function installedPatches() {
  const saved = await chrome.storage.local.get(patches.map(patch => patch.id));
  const initial = {};
  const installed = patches.map(patch => {
    const state = saved[patch.id] ?? { version: patch.version, enabled: patch.enabledByDefault };
    if (!Object.hasOwn(saved, patch.id)) initial[patch.id] = state;
    let problem;
    if (state.version !== patch.version) problem = "Installed version unavailable.";
    else if (typeof state.enabled !== "boolean" || !validAction(patch.action)) problem = "Invalid patch definition or setting.";
    return { ...patch, version: state.version, enabled: state.enabled === true, problem };
  });
  if (Object.keys(initial).length) await chrome.storage.local.set(initial);
  return installed;
}

function supported(tab) {
  return tab?.url?.startsWith(site.origin + site.pathPrefix);
}

async function updateTab(tab, installed) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: reconcile, args: [site, installed],
  });
  return frame.result;
}

async function updateOpenTabs(installed) {
  const tabs = await chrome.tabs.query({ url: hostPermission.origins });
  await Promise.all(tabs.filter(supported).map(async tab => {
    try { await updateTab(tab, installed); }
    catch (error) { console.debug("Could not update tab", tab.id, error.message); }
  }));
}

chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status !== "complete" && !change.url) return;
  if (!tab.url?.startsWith(site.origin + "/")) return;
  enqueue(async () => {
    if (await chrome.permissions.contains(hostPermission)) await updateTab(tab, await installedPatches());
  });
});

chrome.permissions.onAdded.addListener(() => enqueue(async () => {
  if (await chrome.permissions.contains(hostPermission)) await updateOpenTabs(await installedPatches());
}));

async function handle(request) {
  if (!await chrome.permissions.contains(hostPermission)) return { needsAccess: true };
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!supported(tab)) return { message: "No Patchwork patch for this page." };

  if (request.type === "set-enabled") {
    const patch = patches.find(item => item.id === request.id);
    if (!patch || typeof request.enabled !== "boolean") throw new Error("Invalid patch setting.");
    const current = (await installedPatches()).find(item => item.id === patch.id);
    await chrome.storage.local.set({ [patch.id]: { version: current.version, enabled: request.enabled } });
    await updateOpenTabs(await installedPatches());
  }
  return { patches: await updateTab(tab, await installedPatches()) };
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") ||
      !["check-active-tab", "set-enabled"].includes(request.type)) return;
  enqueue(() => handle(request)).then(respond, () => respond({ message: "Could not update this page. Check again." }));
  return true;
});
