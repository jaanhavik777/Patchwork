import { patches, sites, validPatchActions } from "./demo-patch.js";
import { reconcile } from "./content.js";

// Serialize writes and reconciliation so an earlier check cannot reapply a disabled patch.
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
    else if (typeof state.enabled !== "boolean" || !validPatchActions(patch.actions)) problem = "Invalid patch definition or setting.";
    return { ...patch, version: state.version, enabled: state.enabled === true, problem };
  });
  if (Object.keys(initial).length) await chrome.storage.local.set(initial);
  return installed;
}

function siteFor(url, includeOtherPaths = false) {
  return sites.find(site => url?.startsWith(site.origin + (includeOtherPaths ? "/" : site.pathPrefix)));
}

function hasAccess(site) {
  return chrome.permissions.contains({ origins: [site.host] });
}

async function updateTab(tabId, site, installed, documentId) {
  if (!await hasAccess(site)) return [];
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
  const [frame] = await chrome.scripting.executeScript({
    target, func: reconcile, args: [site, installed.filter(patch => patch.siteId === site.id)],
  });
  return frame.result;
}

async function updateOpenTabs(site, installed, skipTabId) {
  const tabs = await chrome.tabs.query({ url: site.host });
  await Promise.all(tabs.filter(tab => tab.id !== skipTabId && siteFor(tab.url) === site).map(async tab => {
    try { await updateTab(tab.id, site, installed); }
    catch (error) { console.debug("Could not update tab", tab.id, error.message); }
  }));
}

chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status !== "complete" && !change.url) return;
  const site = siteFor(tab.url, Boolean(change.url));
  if (site) enqueue(async () => updateTab(id, site, await installedPatches()));
});

chrome.permissions.onAdded.addListener(({ origins = [] }) => enqueue(async () => {
  for (const site of sites.filter(site => origins.includes(site.host))) {
    await updateOpenTabs(site, await installedPatches());
  }
}));

async function handle(request) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const site = siteFor(tab?.url);
  if (!site || !await hasAccess(site)) {
    const access = [];
    for (const candidate of site ? [site] : sites) {
      if (!await hasAccess(candidate)) access.push(candidate.id);
    }
    if (access.length && (!tab?.url || site)) return { access };
    return { message: "No Patchwork patch for this page." };
  }

  let installed = await installedPatches();
  if (request.type === "set-enabled") {
    const current = installed.find(item => item.id === request.id && item.siteId === site.id);
    if (!current || typeof request.enabled !== "boolean") throw new Error("Invalid patch setting.");
    await chrome.storage.local.set({ [current.id]: { version: current.version, enabled: request.enabled } });
    installed = await installedPatches();
    await updateOpenTabs(site, installed, tab.id);
  }
  return { message: site.name + " patches", patches: await updateTab(tab.id, site, installed) };
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request.type === "page-changed" && sender.id === chrome.runtime.id && sender.frameId === 0) {
    const site = siteFor(sender.url, true);
    if (!site || sender.tab?.id == null) return;
    enqueue(async () => updateTab(sender.tab.id, site, await installedPatches(), sender.documentId))
      .then(() => respond(true), () => respond(false));
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("popup.html") ||
      !["check-active-tab", "set-enabled"].includes(request.type)) return;
  enqueue(() => handle(request)).then(respond, () => respond({ message: "Could not update this page. Check again." }));
  return true;
});
