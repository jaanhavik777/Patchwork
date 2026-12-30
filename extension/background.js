import { customFields, demoAppearance, patches, semanticVisualTags, siteAppearance, sites, typographyKeys, validPatchActions, validShortcutDestination,
  validTypography, validVisualTarget, visualTags } from "./demo-patch.js";
import { reconcile } from "./content.js";
import { backupByteLimit, catalogKey, fetchCatalog, validPatchVersion, validPublishedPatch } from "./service.js";
import { openPicker } from "./picker.js";

const browser = globalThis.browser ?? globalThis.chrome;

const visualKey = siteId => "page-edits:" + siteId;
const visualSelector = "section[aria-label]";
const visualActive = "Active. Your on-page change is applied.";
const tabStatuses = new Map();
const historyKey = id => "edit-history:" + id;
const deviceBackupKey = "personal-edits-backup";
const sitePauseKey = site => "site-pause:" + site.id;
const siteShortcutKey = site => "site-shortcut:" + site.id;

function validUrlRules(rules) {
  return rules === undefined || (rules && ["include", "exclude"].every(key =>
    typeof rules[key] === "string" && (!rules[key] || /^\/[a-zA-Z0-9_./~%+-]*\*?$/.test(rules[key])) &&
    rules[key].length <= 300));
}

async function rememberEdit(patch) {
  const key = historyKey(patch.id);
  const saved = await browser.storage.local.get(key);
  return { [key]: [patch, ...(saved[key] ?? [])].slice(0, 10) };
}
const catalogChecks = new Map();
const repairKey = id => "compatibility-issue:" + id;
const presetKey = "typography-presets";
const presetMigrationKey = "website-typography-preset-links-migrated";
const presetLimit = 50;
const siteTypographyTarget = { selector: "html", label: "Entire website" };
const editableFields = { "change-text": "text", "add-shortcut": "label", "add-site-shortcut": "label",
  style: "preset", move: "position", "text-color": "value", "background-color": "value", "font-size": "value", "font-family": "value" };
const visualNames = {
  "change-text": "Rename",
  hide: "Hide",
  style: "Style",
  move: "Move",
  "add-shortcut": "Add shortcut near",
  "add-site-shortcut": "Add shortcut near",
  "text-color": "Text color for",
  "background-color": "Background color for",
  "font-size": "Font size for",
  "font-family": "Font for",
  typography: "Typography for",
};

// Serialize writes and reconciliation so an earlier check cannot reapply a disabled patch.
const storageReady = browser.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
let pending = Promise.resolve();
let presetMigrationChecked = false;
function enqueue(task) {
  const result = pending.then(async () => {
    await storageReady;
    if (!presetMigrationChecked) {
      await linkLegacySitePresets();
      presetMigrationChecked = true;
    }
    return task();
  });
  pending = result.catch(console.error);
  return result;
}

async function installedPatches(site) {
  const { [catalogKey(site.id)]: catalog, [visualKey(site.id)]: edits } =
    await browser.storage.local.get([catalogKey(site.id), visualKey(site.id)]);
  const published = Array.isArray(catalog) ? catalog.filter(patch => validPublishedPatch(patch, site.id)).map(patch => ({
    ...patch, enabledByDefault: false, activeMessage: "Active. The published patch is on this page.",
  })) : [];
  const visual = Array.isArray(edits) ? edits.filter(patch => validLocalEdit(patch, site)).map(patch => ({
    ...patch, enabledByDefault: true, activeMessage: visualActive, removable: true,
  })) : [];
  const definitions = [...patches.filter(patch => patch.siteId === site.id), ...published, ...visual];
  const saved = await browser.storage.local.get(definitions.map(patch => patch.id));
  const initial = {};
  const installed = definitions.map(patch => {
    const state = saved[patch.id] ?? { version: patch.version, enabled: patch.enabledByDefault };
    if (!Object.hasOwn(saved, patch.id)) initial[patch.id] = state;
    let problem;
    if (state.version !== patch.version) problem = "Installed version unavailable.";
    else if (typeof state.enabled !== "boolean" || !validPatchActions(patch.actions)) problem = "Invalid patch definition or setting.";
    return { ...patch, version: state.version, enabled: state.enabled === true, problem };
  });
  if (Object.keys(initial).length) await browser.storage.local.set(initial);
  return installed;
}

function validLocalEdit(patch, site) {
  return validPatchVersion(patch, site.id) &&
    validUrlRules(patch.urlRules) &&
    (!patch.actions.some(action => action.type === "site-typography") ||
      (patch.actions.length === 1 && validSiteTypography(site, patch.actions[0], patch.siteWide, patch.pagePath))) &&
    (!site.custom || (typeof patch.pagePath === "string" && patch.pagePath.startsWith("/")) ||
      (patch.siteWide === true && patch.pagePath === undefined));
}

function validSiteTypography(site, action, siteWide, pagePath) {
  return site.custom && siteWide === true && pagePath === undefined && validPatchActions([action]) &&
    action.target.selector === siteTypographyTarget.selector && action.target.label === siteTypographyTarget.label &&
    !action.target.attribute;
}

function validOnPageAction(site, action) {
  const localTarget = target => site.custom ? validVisualTarget(target) :
    target.selector === visualSelector && !target.attribute;
  return validPatchActions([action]) && action.type !== "site-typography" && localTarget(action.target) &&
    !(action.type === "change-text" && action.target.attribute?.endsWith("-text")) &&
    !(site.custom && action.type === "add-shortcut") &&
    (site.custom || (action.type !== "add-site-shortcut" && action.type !== "typography" && !Object.hasOwn(customFields, action.type))) &&
    (site.custom || action.type !== "style" || Object.hasOwn(demoAppearance, action.preset)) &&
    (action.type !== "move" || localTarget(action.anchor));
}

function localEditKey(pagePath, action) {
  return JSON.stringify([pagePath ?? null, action.type, action.target.selector, action.target.label,
    action.type === "add-site-shortcut" ? action.path : null]);
}

function editIdentity(pagePath, actions) {
  return JSON.stringify(actions.map(action => localEditKey(pagePath, action)));
}

function savedSectionEdit(site, patch) {
  return site?.custom && validLocalEdit(patch, site) && patch.actions.every(action => validOnPageAction(site, action));
}

function siteFor(url, includeOtherPaths = false) {
  if (!url || !URL.canParse(url)) return;
  const { protocol, origin, hostname, pathname } = new URL(url);
  if (!["http:", "https:"].includes(protocol) || !hostname || hostname.includes("*")) return;
  const demo = sites.find(site => site.origin === origin);
  if (demo) return includeOtherPaths || pathname.startsWith(demo.pathPrefix) ? demo : undefined;
  return {
    id: origin, origin, name: hostname, pathPrefix: "/", host: protocol + "//" + hostname + "/*", custom: true,
  };
}

function siteById(id) {
  if (typeof id !== "string") return;
  const site = sites.find(item => item.id === id) ?? siteFor(id + "/", true);
  return site?.id === id ? site : undefined;
}

function siteByHost(host) {
  if (typeof host !== "string" || !host.endsWith("/*")) return;
  const site = siteFor(host.slice(0, -1), true);
  return site?.host === host ? site : undefined;
}

function presetName(value) {
  return typeof value === "string" && value.trim().length <= 60 ? value.trim() : "";
}

function readPresets(saved) {
  return Array.isArray(saved) ? saved.filter(item => presetName(item?.name) &&
    typeof item.id === "string" && validTypography(item.values)) : [];
}

function sameTypography(first, second) {
  return typographyKeys.every(key => first[key] === second[key]);
}

async function linkLegacySitePresets() {
  const { [presetMigrationKey]: migrated } = await browser.storage.local.get(presetMigrationKey);
  if (migrated) return;
  const saved = await browser.storage.local.get(null);
  const presets = readPresets(saved[presetKey]);
  const changes = { [presetMigrationKey]: true };
  for (const [key, definitions] of Object.entries(saved)) {
    if (!key.startsWith(visualKey("")) || !Array.isArray(definitions)) continue;
    const site = siteById(key.slice(visualKey("").length));
    if (!site?.custom) continue;
    const next = definitions.map(patch => {
      if (Object.hasOwn(patch ?? {}, "presetId") || !validLocalEdit(patch, site) ||
          patch.actions[0].type !== "site-typography") return patch;
      const matches = presets.filter(item => sameTypography(item.values, patch.actions[0].values));
      return matches.length === 1 ? { ...patch, presetId: matches[0].id } : patch;
    });
    if (next.some((patch, index) => patch !== definitions[index])) changes[key] = next;
  }
  await browser.storage.local.set(changes);
}

async function library(message) {
  const [saved, { origins = [] }] = await Promise.all([
    browser.storage.local.get(null),
    browser.permissions.getAll(),
  ]);
  const grants = new Set(origins);
  const groups = new Map();
  const typographySites = new Set();
  const presets = readPresets(saved[presetKey]).map(preset => ({ ...preset, sites: [] }));
  function groupFor(site) {
    if (site.custom) typographySites.add(site.origin);
    if (!groups.has(site.host)) {
      groups.set(site.host, {
        host: site.host, label: site.host.slice(0, -2), granted: grants.has(site.host), edits: [],
      });
    }
    return groups.get(site.host);
  }
  for (const host of grants) {
    const site = siteByHost(host);
    if (site) groupFor(site);
  }
  function add(site, patch, source) {
    const state = saved[patch.id];
    groupFor(site).edits.push({
      id: patch.id, siteId: site.id, siteName: site.name, name: patch.name, source,
      url: site.origin + (patch.pagePath ?? (site.custom ? "/" : site.pathPrefix + (site.id === "workspace" ? "dynamic" : "unique"))),
      path: patch.pagePath ?? null,
      urlRules: patch.urlRules,
      canUndo: source === "local" && Boolean(saved[historyKey(patch.id)]?.length),
      isShortcut: saved[siteShortcutKey(site)] === patch.id,
      enabled: typeof state?.enabled === "boolean" ? state.enabled :
        (source === "local" || (source === "demo" && patch.enabledByDefault)),
      revision: source === "local" ? patch.version : undefined,
      actionType: source === "local" ? patch.actions[0].type : undefined,
      value: source === "local" ? patch.actions[0][["typography", "site-typography"].includes(patch.actions[0].type) ?
        "values" : editableFields[patch.actions[0].type]] : undefined,
      custom: site.custom === true,
      siteWide: patch.siteWide === true,
      presetName: presets.find(item => item.id === patch.presetId)?.name,
      shortcutPath: source === "local" ? patch.actions[0].path : undefined,
      actionCount: patch.actions.length,
      actions: source === "local" ? patch.actions : undefined,
      repairable: source === "local" && savedSectionEdit(site, patch),
      issue: [...tabStatuses.values()].flat().find(status => status.id === patch.id && status.version === patch.version &&
        status.enabled && status.message.startsWith("Incompatible."))?.message ??
        (saved[repairKey(patch.id)]?.version === patch.version ? saved[repairKey(patch.id)].message : undefined),
    });
  }
  const visualPrefix = visualKey("");
  const catalogPrefix = catalogKey("");
  for (const [key, entries] of Object.entries(saved)) {
    if (!Array.isArray(entries)) continue;
    const local = key.startsWith(visualPrefix);
    if (!local && !key.startsWith(catalogPrefix)) continue;
    const site = siteById(key.slice((local ? visualPrefix : catalogPrefix).length));
    if (!site) continue;
    for (const patch of entries) {
      const valid = local ? validLocalEdit(patch, site) : validPublishedPatch(patch, site.id);
      if (valid) {
        add(site, patch, local ? "local" : "synced");
        if (local && patch.actions[0].type === "site-typography") {
          presets.find(item => item.id === patch.presetId)?.sites.push(site.origin);
        }
      }
    }
  }
  for (const patch of patches) {
    const site = siteById(patch.siteId);
    if (grants.has(site.host) || Object.hasOwn(saved, patch.id)) add(site, patch, "demo");
  }
  const ordered = [...groups.values()].sort((first, second) => first.label.localeCompare(second.label));
  for (const group of ordered) group.edits.sort((first, second) => first.name.localeCompare(second.name));
  return { groups: ordered, presets, typographySites: [...typographySites].sort(), message };
}

function websitePresetChanges(site, preset, stored, previous, enabled) {
  const key = visualKey(site.id);
  const patch = { id: previous?.id ?? crypto.randomUUID(), siteId: site.id, name: previous?.name ?? "Website typography",
    version: (previous?.version ?? 0) + 1, siteWide: true, presetId: preset.id,
    actions: [{ type: "site-typography", target: siteTypographyTarget, values: preset.values }] };
  return {
    [key]: previous ? stored.map(item => item.id === patch.id ? patch : item) : [...stored, patch],
    [patch.id]: { version: patch.version, enabled },
  };
}

async function changePresetSite(request) {
  if (!Array.isArray(request.siteIds) || !request.siteIds.length) return { error: "Select at least one website." };
  const [saved, { origins = [] }] = await Promise.all([browser.storage.local.get(null), browser.permissions.getAll()]);
  const preset = readPresets(saved[presetKey]).find(item => item.id === request.id);
  if (!preset) return { error: "This preset is no longer available." };
  const grants = new Set(origins);
  const siteIds = new Set(request.siteIds);
  const unlink = request.type === "library-unlink-preset-site";
  const changes = {};
  const refresh = [];
  let count = 0;
  for (const siteId of siteIds) {
    const site = siteById(siteId);
    if (!site?.custom) return { error: "Choose websites from the list." };
    const key = visualKey(site.id);
    const stored = Array.isArray(saved[key]) ? saved[key] : [];
    const access = grants.has(site.host);
    const local = stored.filter(item => validLocalEdit(item, site));
    if (!access && !local.length) return { error: "A selected website is no longer available. Refresh and try again." };
    const previous = local.find(item => item.actions[0].type === "site-typography");
    if (unlink) {
      if (previous?.presetId !== preset.id) continue;
      changes[key] = stored.map(item => item.id === previous.id ? { ...item, presetId: null } : item);
    } else {
      if (previous?.presetId === preset.id) continue;
      Object.assign(changes, websitePresetChanges(site, preset, stored, previous, saved[previous?.id]?.enabled !== false));
      if (access) refresh.push(site);
    }
    count++;
  }
  if (!count) return library("The selected websites already have that link status.");
  await browser.storage.local.set(changes);
  await Promise.allSettled(refresh.map(async site => updateOpenTabs(site, await installedPatches(site))));
  const sites = count === 1 ? "website" : "websites";
  return library(unlink ? `Unlinked ${count} ${sites}. Their current typography was kept.` :
    `Linked ${count} ${sites} to ${preset.name}.`);
}

async function editPreset(request) {
  const saved = await browser.storage.local.get(null);
  const presets = readPresets(saved[presetKey]);
  const preset = presets.find(item => item.id === request.id);
  const name = presetName(request.name);
  if (!preset || !name || !validTypography(request.values)) return { error: "Enter a valid preset name and typography settings." };
  if ((preset.revision ?? 0) !== request.revision) return { error: "This preset changed in another tab. Reopen it and try again." };
  if (presets.some(item => item.id !== preset.id && item.name.toLowerCase() === name.toLowerCase())) {
    return { error: "A preset with that name already exists." };
  }
  const revision = { ...preset, name, values: request.values, revision: (preset.revision ?? 0) + 1 };
  const changes = { [presetKey]: presets.map(item => item.id === preset.id ? revision : item) };
  const affected = [];
  for (const [key, definitions] of Object.entries(saved)) {
    if (!key.startsWith(visualKey("")) || !Array.isArray(definitions)) continue;
    const site = siteById(key.slice(visualKey("").length));
    if (!site?.custom) continue;
    const next = definitions.map(patch => {
      if (patch?.presetId !== preset.id || !validLocalEdit(patch, site) || patch.actions[0].type !== "site-typography") return patch;
      const version = patch.version + 1;
      changes[patch.id] = { version, enabled: saved[patch.id]?.enabled ?? true };
      return { ...patch, version, actions: [{ ...patch.actions[0], values: revision.values }] };
    });
    if (next.some((patch, index) => patch !== definitions[index])) {
      changes[key] = next;
      affected.push(site);
    }
  }
  await browser.storage.local.set(changes);
  await Promise.allSettled(affected.map(async site => {
    if (await hasAccess(site)) await updateOpenTabs(site, await installedPatches(site));
  }));
  return library(`Saved ${name}. Updated ${affected.length} linked ${affected.length === 1 ? "site" : "sites"}.`);
}

async function hasAccess(site) {
  // activeTab is used to identify the page. Only a durable host grant can apply saved edits.
  const { origins = [] } = await browser.permissions.getAll();
  return origins.includes(site.host);
}

async function updateTab(tabId, site, installed, documentId, candidateId, preview = null) {
  if (!await hasAccess(site)) return [];
  const pauseKey = sitePauseKey(site);
  const { [pauseKey]: paused } = await browser.storage.local.get(pauseKey);
  if (paused && !candidateId && !preview?.patch) {
    installed = installed.map(patch => ({ ...patch, enabled: false }));
  }
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
  const [frame] = await browser.scripting.executeScript({
    target, injectImmediately: true, func: reconcile, args: [site, siteAppearance, customFields, installed, candidateId ?? null, preview],
  });
  if (!Array.isArray(frame?.result)) throw frame?.error ?? new Error("Patchwork could not reach the page.");
  if (!preview?.patch && !preview?.revoke && !candidateId) {
    const tracked = frame.result.filter(item => item.removable && item.enabled);
    const savedIssues = await browser.storage.local.get(tracked.map(item => repairKey(item.id)));
    const issues = {};
    const resolved = [];
    for (const status of tracked) {
      const key = repairKey(status.id);
      const failed = status.message.startsWith("Incompatible.");
      if (failed && (savedIssues[key]?.version !== status.version || savedIssues[key]?.message !== status.message)) {
        issues[key] = { version: status.version, message: status.message };
      } else if (status.message === visualActive && savedIssues[key]) {
        resolved.push(key);
      }
    }
    if (Object.keys(issues).length) await browser.storage.local.set(issues);
    if (resolved.length) await browser.storage.local.remove(resolved);
    const previous = tabStatuses.get(tabId);
    tabStatuses.set(tabId, frame.result);
    if (JSON.stringify(previous) !== JSON.stringify(frame.result)) {
      browser.runtime.sendMessage({ type: "edit-status-changed" }).catch(() => {});
    }
  }
  return frame.result;
}

async function applyPageChange(request, sender, site) {
  const { label, pagePath: requestedPath } = request;
  const preview = request.type === "preview-page-change";
  const { editorSession } = request;
  if (!site || !/^[a-f0-9]{48}$/.test(editorSession) || !await hasAccess(site)) {
    return { message: "This change is unavailable on this page." };
  }
  if ((await browser.storage.local.get(sitePauseKey(site)))[sitePauseKey(site)]) {
    return { message: "Resume Patchwork on this site before saving an edit." };
  }
  let actions = request.actions ?? [request.action];
  let source;
  const workflow = request.workflow;
  const repair = workflow?.type === "repair";
  if (workflow) {
    const sourceSite = siteById(workflow.siteId);
    const { [visualKey(workflow.siteId)]: definitions = [] } = await browser.storage.local.get(visualKey(workflow.siteId));
    source = definitions.find(patch => patch.id === workflow.id && patch.version === workflow.revision);
    if (!savedSectionEdit(sourceSite, source) || (repair && sourceSite.id !== site.id) ||
        (!repair && (workflow.type !== "reuse" || source.actions.length < 2)) ||
        !Array.isArray(actions) || actions.length !== source.actions.length) {
      return { message: "This saved edit changed or is unavailable. Open the page picker again." };
    }
    actions = source.actions.map((action, index) => {
      const replacement = actions[index];
      return { ...action, target: replacement?.target,
        ...(action.type === "move" ? { anchor: replacement?.anchor } : {}),
        ...(action.type === "change-text" ? { selector: replacement?.selector } : {}) };
    });
  }
  if (!validPatchActions(actions) || !actions.every(action => validOnPageAction(site, action))) {
    return { message: "Check the targets and values for every change, including any shortcut destination." };
  }
  const [action] = actions;
  if (repair && source.pagePath && source.pagePath !== requestedPath) return { message: "Open the saved edit’s original page." };
  const key = visualKey(site.id);
  const { [key]: stored = [], [presetKey]: rawPresets } = await browser.storage.local.get([key, presetKey]);
  let newPresets;
  if (!preview && actions.length === 1 && action.type === "typography" && request.presetName !== undefined) {
    const name = presetName(request.presetName);
    const presets = readPresets(rawPresets);
    if (!name) return { message: "Enter a preset name between 1 and 60 characters." };
    if (presets.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      return { message: "A preset with that name already exists. Use a different name." };
    }
    if (presets.length >= presetLimit) return { message: "Remove a preset in Manage Patchwork before saving another." };
    newPresets = [...presets, { id: crypto.randomUUID(), name, values: action.values }];
  }
  if (new URL(sender.url).pathname !== requestedPath) return { message: "The page changed. Open the editor again." };
  const siteWide = site.custom && (repair ? source.siteWide === true : request.siteWide === true);
  const pagePath = site.custom && !siteWide ? requestedPath : undefined;
  const identity = editIdentity(pagePath, actions);
  const previous = repair ? stored.find(patch => patch.id === source.id) : stored.find(patch =>
    editIdentity(patch.pagePath, patch.actions) === identity);
  if (repair && stored.some(patch => patch.id !== source.id && editIdentity(patch.pagePath, patch.actions) === identity)) {
    return { message: "Another saved edit already uses those targets." };
  }
  const targetName = typeof label === "string" && label.trim() ? label.trim() : action.target.label;
  const name = source?.name ?? (actions.length > 1 ? `Group of ${actions.length} changes` :
    action.type === "add-site-shortcut" ? "Shortcut to " + action.label : visualNames[action.type] + " " + targetName);
  const patch = {
    id: previous?.id ?? crypto.randomUUID(),
    siteId: site.id,
    name: previous?.name ?? name.slice(0, 80),
    version: (previous?.version ?? 0) + 1,
    actions,
  };
  if (pagePath) patch.pagePath = pagePath;
  if (siteWide) patch.siteWide = true;
  if (repair && source.urlRules) patch.urlRules = source.urlRules;
  const current = await installedPatches(site);
  const enabled = !repair || current.find(item => item.id === patch.id)?.enabled === true;
  const candidate = { ...patch, enabled: true, activeMessage: visualActive, removable: true };
  const next = previous
    ? current.map(item => item.id === patch.id ? candidate : item)
    : [...current, candidate];
  const tabId = sender.tab.id;
  try {
    const statuses = preview
      ? await updateTab(tabId, site, current, sender.documentId, null, { path: requestedPath, patch: candidate, editorSession })
      : await updateTab(tabId, site, next, sender.documentId, patch.id, { reset: true, editorSession });
    const result = statuses.find(item => item.id === patch.id);
    if (result?.message !== visualActive) {
      await updateTab(tabId, site, current, sender.documentId, null, { reset: true, editorSession });
      return { message: result?.message ?? "Open the page again to try this change." };
    }
    if (preview) return { previewed: true };
    await browser.storage.local.set({
      ...(previous ? await rememberEdit(previous) : {}),
      [key]: previous ? stored.map(item => item.id === patch.id ? patch : item) : [...stored, patch],
      [patch.id]: { version: patch.version, enabled },
      ...(newPresets ? { [presetKey]: newPresets } : {}),
    });
    if (previous) await browser.storage.local.remove(repairKey(patch.id)).catch(console.debug);
  } catch (error) {
    await updateTab(tabId, site, current, sender.documentId, null, { reset: true, editorSession }).catch(() => {});
    throw error;
  }
  const applied = enabled ? next : next.map(item => item.id === patch.id ? { ...item, enabled: false } : item);
  if (!enabled) await updateTab(tabId, site, applied).catch(console.debug);
  await updateOpenTabs(site, applied, tabId).catch(console.debug);
  return { saved: true };
}

async function updateOpenTabs(site, installed, skipTabId, preview = null) {
  const tabs = await browser.tabs.query({ url: site.host });
  await Promise.all(tabs.filter(tab => tab.id !== skipTabId && siteFor(tab.url)?.id === site.id).map(async tab => {
    try { await updateTab(tab.id, site, installed, undefined, null, preview); }
    catch (error) { console.debug("Could not update tab", tab.id, error.message); }
  }));
}

async function removeSavedEdit(site, id) {
  const key = visualKey(site.id);
  const { [key]: stored = [] } = await browser.storage.local.get(key);
  await browser.storage.local.set({ [key]: stored.filter(patch => patch.id !== id) });
  await browser.storage.local.remove([id, repairKey(id), historyKey(id)]).catch(console.debug);
}

function accessPrompt(site, message) {
  return site.custom ? { siteAccess: { name: site.name, host: site.host }, message } :
    { access: [site.id], message };
}

async function revokeAccess(site, activeTabId) {
  const tabs = await browser.tabs.query({ url: site.host });
  const affected = tabs.flatMap(tab => {
    const target = siteFor(tab.url, true);
    return target?.host === site.host ? [{ id: tab.id, site: target }] : [];
  });
  const cleanup = await Promise.allSettled(affected.map(tab =>
    updateTab(tab.id, tab.site, [], undefined, null, { revoke: true })));
  await browser.permissions.remove({ origins: [site.host] }).catch(console.debug);
  if (!await hasAccess(site)) {
    const failed = cleanup.some(result => result.status === "rejected");
    return accessPrompt(site, failed ? "Access removed. Reload any open pages that still show a change." :
      "Access removed. Grant it again to use your saved edits.");
  }
  const restored = await Promise.allSettled(affected.map(async tab => updateTab(tab.id, tab.site, await installedPatches(tab.site))));
  const active = restored[affected.findIndex(tab => tab.id === activeTabId)];
  return { message: "Patchwork could not remove access. Check your browser’s site access settings.", patches: active?.value ?? [],
    canSync: !site.custom, canEdit: true, siteHost: site.host };
}

async function manage(request) {
  if (request.type === "library-device-backup") {
    if (!browser.storage.sync) return { error: "Browser sync storage is unavailable in this browser." };
    if (request.direction === "upload") {
      const { backup } = await exportEdits();
      if (typeof backup !== "string" || new TextEncoder().encode(backup).length > 7000) {
        return { error: "This backup exceeds the 7 KB limit for browser sync. Use Export edits instead." };
      }
      await browser.storage.sync.set({ [deviceBackupKey]: JSON.parse(backup) });
      return library("Saved a backup to browser sync.");
    }
    if (request.direction === "download") {
      const { [deviceBackupKey]: backup } = await browser.storage.sync.get(deviceBackupKey);
      return backup ? importEdits(backup) : { error: "There is no synced backup available on this device." };
    }
  }
  if (request.type === "list-library") return library();
  if (request.type === "library-export") return exportEdits(request);
  if (request.type === "library-import") return importEdits(request.backup);
  if (request.type === "library-edit-preset") return editPreset(request);
  if (request.type === "library-link-preset-site" || request.type === "library-unlink-preset-site") {
    return changePresetSite(request);
  }
  if (request.type === "library-remove-preset") {
    const { [presetKey]: stored } = await browser.storage.local.get(presetKey);
    await browser.storage.local.set({ [presetKey]: readPresets(stored).filter(item => item.id !== request.id) });
    return library("Preset removed.");
  }
  if (request.type === "library-revoke") {
    const site = siteByHost(request.host);
    if (!site || !await hasAccess(site)) return library("This site does not have active access.");
    const result = await revokeAccess(site);
    return library(result.message);
  }
  if (request.type === "library-set-site-enabled" && typeof request.enabled === "boolean") {
    const ids = [...new Set(Array.isArray(request.siteIds) ? request.siteIds : [request.siteId])];
    const targets = ids.map(siteById).filter(Boolean);
    if (!targets.length) return library("This site is no longer available.");
    let count = 0;
    for (const target of targets) {
      const installed = await installedPatches(target);
      const changes = {};
      for (const patch of installed) {
        if (patch.enabled !== request.enabled) {
          changes[patch.id] = { version: patch.version, enabled: request.enabled };
          count += 1;
        }
      }
      if (Object.keys(changes).length) {
        await browser.storage.local.set(changes);
        await updateOpenTabs(target, await installedPatches(target));
      }
    }
    const verb = request.enabled ? "Turned on " : "Turned off ";
    const name = targets.length === 1 ? targets[0].name : targets[0].host.slice(0, -2);
    return library(count ? `${verb}${count} ${count === 1 ? "edit" : "edits"} for ${name}.` :
      `All edits for ${name} are already ${request.enabled ? "on" : "off"}.`);
  }
  const site = siteById(request.siteId);
  if (!site) return library("This edit is no longer available.");
  let installed = await installedPatches(site);
  const patch = installed.find(item => item.id === request.id);
  if (!patch) return library("This edit is no longer available.");
  if (request.type === "library-group-shortcut" && patch.removable && patch.actions.length > 1) {
    const key = siteShortcutKey(site);
    if (request.enabled) await browser.storage.local.set({ [key]: patch.id });
    else await browser.storage.local.remove(key);
    return library(request.enabled ? "Group shortcut assigned. Set its keys in your browser’s extension shortcuts." :
      "Group shortcut cleared.");
  }
  if (request.type === "library-undo" && patch.removable) {
    const key = visualKey(site.id);
    const history = historyKey(patch.id);
    const { [key]: stored = [], [history]: revisions = [] } = await browser.storage.local.get([key, history]);
    const [previous, ...remaining] = revisions;
    if (!validLocalEdit(previous, site)) return { error: "No previous version is available." };
    const revision = { ...previous, version: patch.version + 1 };
    await browser.storage.local.set({
      [key]: stored.map(item => item.id === patch.id ? revision : item),
      [history]: remaining,
      [patch.id]: { version: revision.version, enabled: patch.enabled },
    });
    await updateOpenTabs(site, await installedPatches(site), undefined, { discardId: patch.id });
    return library("Restored the previous version of " + revision.name + ".");
  }
  if (request.type === "library-repair" || request.type === "library-reuse") {
    const repair = request.type === "library-repair";
    if (!patch.removable || !savedSectionEdit(site, patch) || (!repair && patch.actions.length < 2)) {
      return { error: "This edit cannot be used in the page picker." };
    }
    const openTabs = repair && patch.siteWide ? await browser.tabs.query({ url: site.host }) : [];
    const matchingTabs = openTabs.filter(tab => siteFor(tab.url)?.id === site.id);
    const problemTab = matchingTabs.find(tab => tabStatuses.get(tab.id)?.some(item =>
      item.id === patch.id && item.message.startsWith("Incompatible.")));
    const url = repair ? (problemTab ?? matchingTabs[0])?.url ?? site.origin + (patch.pagePath ?? "/") : request.url;
    const destination = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
    const targetSite = destination && !destination.username && !destination.password && siteFor(destination.href);
    if (!targetSite?.custom || !await hasAccess(targetSite)) {
      return { error: "Grant Patchwork access to the destination website from its popup first." };
    }
    const tab = await browser.tabs.create({ url: "about:blank" });
    await browser.tabs.update(tab.id, { url: destination.href });
    await waitForTab(tab.id);
    const current = await browser.tabs.get(tab.id);
    if (!current.url || new URL(current.url).origin !== targetSite.origin ||
        (repair && patch.pagePath && new URL(current.url).pathname !== patch.pagePath)) {
      return { error: "The destination redirected. Check the URL and try again." };
    }
    const workflow = { type: repair ? "repair" : "reuse", siteId: site.id, id: patch.id, revision: patch.version,
      actions: patch.actions, name: patch.name };
    const result = await openSitePicker(tab.id, targetSite, workflow);
    return result.editing ? library("Choose the replacement targets in the opened tab.") :
      { error: "Patchwork could not open the page picker." };
  }
  if (request.type === "library-edit" && patch.removable) {
    const key = visualKey(site.id);
    const { [key]: stored = [] } = await browser.storage.local.get(key);
    const definition = stored.find(item => item.id === patch.id);
    if (definition?.version !== request.revision) return { error: "This edit changed in another tab. Reopen it and try again." };
    const name = typeof request.name === "string" ? request.name.trim() : "";
    if (!name || name.length > 80) return { error: "Enter an edit name between 1 and 80 characters." };
    const urlRules = site.custom && typeof request.includePath === "string" && typeof request.excludePath === "string" ?
      { include: request.includePath.trim(), exclude: request.excludePath.trim() } : definition.urlRules;
    if (!validUrlRules(urlRules)) return { error: "Use a path like /docs or a prefix like /docs/*." };
    if (definition.actions.length > 1) {
      const actions = Array.isArray(request.actions) ? request.actions.map(item => {
        if (!item || typeof item !== "object") return item;
        const copy = { ...item };
        for (const prop of ["text", "label", "path"]) {
          if (typeof copy[prop] === "string") copy[prop] = copy[prop].trim();
        }
        return copy;
      }) : definition.actions;
      if (!validPatchActions(actions) || !actions.every(action => validOnPageAction(site, action))) {
        return { error: "Keep at least one valid change and fix any invalid settings." };
      }
      const siteWide = site.custom && (definition.siteWide === true || request.scope === "site");
      const identity = editIdentity(siteWide ? undefined : definition.pagePath, actions);
      if (stored.some(item => item.id !== patch.id && editIdentity(item.pagePath, item.actions) === identity)) {
        return { error: "A matching edit already exists for this scope." };
      }
      const revision = { ...definition, name, actions, version: definition.version + 1 };
      if (urlRules) revision.urlRules = urlRules;
      if (siteWide) {
        delete revision.pagePath;
        revision.siteWide = true;
      }
      await browser.storage.local.set({
        ...await rememberEdit(definition),
        [key]: stored.map(item => item.id === patch.id ? revision : item),
        [patch.id]: { version: revision.version, enabled: patch.enabled },
      });
      await browser.storage.local.remove(repairKey(patch.id)).catch(console.debug);
      await updateOpenTabs(site, await installedPatches(site), undefined, { discardId: patch.id });
      return library("Saved " + name + ".");
    }
    const [original] = definition.actions;
    const field = editableFields[original.type];
    const action = ["typography", "site-typography"].includes(original.type) ? { ...original, values: request.values } :
      field ? { ...original, [field]: typeof request.value === "string" ? request.value.trim() : null } : original;
    if (action.type === "add-site-shortcut" && typeof request.shortcutPath === "string") action.path = request.shortcutPath.trim();
    if (action.type === "add-site-shortcut" && !validShortcutDestination(action.path)) {
      return { error: "Enter a valid site path or an HTTP or HTTPS URL without sign-in details." };
    }
    const valid = action.type === "site-typography" ?
      validSiteTypography(site, action, definition.siteWide, definition.pagePath) : validOnPageAction(site, action);
    if (!valid) return { error: "Enter a valid value for this change." };
    const siteWide = site.custom && (definition.siteWide === true || request.scope === "site");
    const identity = localEditKey(siteWide ? null : definition.pagePath, action);
    if (stored.some(item => item.id !== patch.id && localEditKey(item.pagePath, item.actions[0]) === identity)) {
      return { error: "A matching edit already exists for this scope." };
    }
    const revision = { ...definition, name, version: definition.version + 1, actions: [action] };
    if (urlRules) revision.urlRules = urlRules;
    if (action.type === "site-typography" && !sameTypography(action.values, original.values)) revision.presetId = null;
    if (siteWide) {
      delete revision.pagePath;
      revision.siteWide = true;
    }
    await browser.storage.local.set({
      ...await rememberEdit(definition),
      [key]: stored.map(item => item.id === patch.id ? revision : item),
      [patch.id]: { version: revision.version, enabled: patch.enabled },
    });
    await browser.storage.local.remove(repairKey(patch.id)).catch(console.debug);
    await updateOpenTabs(site, await installedPatches(site), undefined, { discardId: patch.id });
    return library("Saved " + name + ".");
  }
  if (request.type === "library-remove" && patch.removable) {
    await removeSavedEdit(site, patch.id);
    await updateOpenTabs(site, installed.filter(item => item.id !== patch.id), undefined, { discardId: patch.id });
    return library("Removed " + patch.name + ".");
  }
  if (request.type === "library-toggle" && typeof request.enabled === "boolean") {
    await browser.storage.local.set({ [patch.id]: { version: patch.version, enabled: request.enabled } });
    installed = await installedPatches(site);
    await updateOpenTabs(site, installed, undefined, { discardId: patch.id });
    return library((request.enabled ? "Turned on " : "Turned off ") + patch.name + ".");
  }
  return library("That change is unavailable for this patch.");
}

async function exportEdits(request = {}) {
  const saved = await browser.storage.local.get(null);
  const prefix = visualKey("");
  const edits = [];
  const linkedPresets = readPresets(saved[presetKey]);
  const selected = request.id !== undefined;
  for (const [key, definitions] of Object.entries(saved)) {
    if (!key.startsWith(prefix) || !Array.isArray(definitions)) continue;
    const site = siteById(key.slice(prefix.length));
    if (!site) continue;
    for (const patch of definitions) {
      if (selected && (site.id !== request.siteId || patch.id !== request.id)) continue;
      if (validLocalEdit(patch, site) &&
          (patch.actions[0].type === "site-typography" || patch.actions.every(action => validOnPageAction(site, action)))) {
        const entry = { siteId: site.id, name: patch.name, pagePath: patch.pagePath ?? null };
        if (patch.actions.length === 1) entry.action = patch.actions[0];
        else entry.actions = patch.actions;
        if (patch.siteWide) entry.siteWide = true;
        if (patch.urlRules) entry.urlRules = patch.urlRules;
        const preset = linkedPresets.find(item => item.id === patch.presetId);
        if (entry.action?.type === "site-typography" && preset) entry.presetName = preset.name;
        edits.push(entry);
      }
    }
  }
  const presets = linkedPresets.filter(preset => !selected || edits.some(edit => edit.presetName === preset.name))
    .map(({ name, values }) => ({ name, values }));
  const backup = JSON.stringify({ format: "patchwork-on-page-edits", version: 1, edits, presets });
  if (new TextEncoder().encode(backup).length > backupByteLimit) return { error: "Your edits exceed the 16 MB backup limit." };
  return { backup, count: edits.length + presets.length };
}

async function importEdits(backup) {
  if (backup?.format !== "patchwork-on-page-edits" || backup.version !== 1 ||
      !Array.isArray(backup.edits) || new TextEncoder().encode(JSON.stringify(backup)).length > backupByteLimit) {
    return { error: "Choose a Patchwork backup of up to 16 MB." };
  }
  const saved = await browser.storage.local.get(null);
  const changes = {};
  const presets = readPresets(saved[presetKey]);
  const incoming = backup.presets === undefined ? [] : backup.presets;
  if (!Array.isArray(incoming) || incoming.length > presetLimit ||
      !incoming.every(item => presetName(item?.name) && validTypography(item.values))) {
    return { error: "The backup contains invalid typography presets." };
  }
  let presetsAdded = 0;
  for (const item of incoming) {
    const name = presetName(item.name);
    if (presets.some(existing => existing.name.toLowerCase() === name.toLowerCase())) continue;
    if (presets.length >= presetLimit) return { error: "There is room for up to 50 presets. Remove a saved preset and try again." };
    presets.push({ id: crypto.randomUUID(), name, values: item.values });
    presetsAdded++;
  }
  if (presetsAdded) changes[presetKey] = presets;
  const identities = new Map();
  let imported = 0;
  for (const [index, entry] of backup.edits.entries()) {
    const site = siteById(entry?.siteId);
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    const path = entry?.pagePath;
    const siteWide = entry?.siteWide === true;
    const actions = entry?.actions ?? [entry?.action];
    const validAction = site && validPatchActions(actions) && (actions[0].type === "site-typography" ?
      actions.length === 1 && validSiteTypography(site, actions[0], siteWide, path === null ? undefined : path) :
      actions.every(action => validOnPageAction(site, action)));
    if (!validAction || !name || name.length > 80 || !validUrlRules(entry.urlRules) ||
        (siteWide ? !site.custom || path !== null :
          site.custom ? typeof path !== "string" || path.length > 2048 || !path.startsWith("/") ||
            new URL(site.origin + path).pathname !== path : path !== null)) {
      return { error: `Edit ${index + 1} is invalid. Nothing was imported.` };
    }
    const key = visualKey(site.id);
    if (!identities.has(key)) {
      const existing = Array.isArray(saved[key]) ? saved[key] : [];
      identities.set(key, new Set(existing.filter(item => validLocalEdit(item, site))
        .map(item => editIdentity(item.pagePath, item.actions))));
    }
    const known = identities.get(key);
    const identity = editIdentity(path, actions);
    if (known.has(identity)) continue;
    known.add(identity);
    const id = crypto.randomUUID();
    const patch = { id, siteId: site.id, name, version: 1, actions };
    if (entry.urlRules) patch.urlRules = entry.urlRules;
    if (siteWide) patch.siteWide = true;
    else if (site.custom) patch.pagePath = path;
    if (actions[0].type === "site-typography" && typeof entry.presetName === "string") {
      const preset = presets.find(item => item.name.toLowerCase() === entry.presetName.toLowerCase() &&
        sameTypography(item.values, actions[0].values));
      if (preset) patch.presetId = preset.id;
    }
    changes[key] ??= Array.isArray(saved[key]) ? saved[key].slice() : [];
    changes[key].push(patch);
    changes[id] = { version: 1, enabled: false };
    imported++;
  }
  if (imported || presetsAdded) await browser.storage.local.set(changes);
  const skipped = backup.edits.length - imported;
  const presetMessage = incoming.length ? ` Added ${presetsAdded} ${presetsAdded === 1 ? "preset" : "presets"}.` : "";
  return library(`Imported ${imported} ${imported === 1 ? "edit" : "edits"}. ${skipped} already saved.${presetMessage}`);
}

browser.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url) tabStatuses.delete(id);
  if (change.status !== "complete" && !change.url) return;
  const site = siteFor(tab.url, Boolean(change.url));
  if (site) enqueue(async () => {
    if (!await hasAccess(site)) return;
    const installed = await installedPatches(site);
    if (installed.length) await updateTab(id, site, installed);
    if (change.status === "complete" && (!site.custom ||
        await browser.permissions.contains({ origins: ["http://127.0.0.1/*"] }))) {
      const key = catalogKey(site.id);
      const saved = await browser.storage.local.get(key);
      if (Array.isArray(saved[key]) && Date.now() - (catalogChecks.get(site.id) ?? 0) >= 300000) {
        catalogChecks.set(site.id, Date.now());
        try {
          if (await syncCatalog(site)) await updateOpenTabs(site, await installedPatches(site));
        } catch { /* Keep the cached published patches when the local service is unavailable. */ }
      }
    }
  });
});
browser.tabs.onRemoved.addListener(id => tabStatuses.delete(id));

browser.permissions.onAdded.addListener(({ origins = [] }) => enqueue(async () => {
  if (!origins.length) return;
  const tabs = await browser.tabs.query({ url: origins });
  const sitesByOrigin = new Map();
  for (const tab of tabs) {
    const site = siteFor(tab.url);
    if (site && origins.includes(site.host)) sitesByOrigin.set(site.origin, site);
  }
  for (const site of sitesByOrigin.values()) {
    const installed = await installedPatches(site);
    if (installed.length) await updateOpenTabs(site, installed);
  }
}));

browser.permissions.onRemoved.addListener(({ origins = [] }) => {
  if (!origins.length) return;
  enqueue(async () => {
    const { origins: granted = [] } = await browser.permissions.getAll();
    const hosts = origins.filter(host => !granted.includes(host));
    if (!hosts.length) return;
    const tabs = await browser.tabs.query({});
    await Promise.allSettled(tabs.map(tab =>
      browser.tabs.sendMessage(tab.id, { type: "site-access-removed", hosts }, { frameId: 0 })));
  });
});

function waitForTab(tabId) {
  return new Promise((resolve, reject) => {
    const done = error => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(listener);
      if (error) reject(error);
      else resolve();
    };
    const listener = (id, change, tab) => {
      if (id === tabId && change.status === "complete" && siteFor(tab.url, true)) done();
    };
    const timer = setTimeout(() => done(new Error("The website took too long to load.")), 15000);
    browser.tabs.onUpdated.addListener(listener);
    browser.tabs.get(tabId).then(tab => {
      if (tab.status === "complete" && siteFor(tab.url, true)) done();
    }, done);
  });
}

async function openSitePicker(tabId, site, workflow) {
  await updateTab(tabId, site, await installedPatches(site), undefined, null, false);
  const { [presetKey]: presets } = await browser.storage.local.get(presetKey);
  const [frame] = await browser.scripting.executeScript({
    target: { tabId }, injectImmediately: true, func: openPicker,
    args: [site, visualSelector, visualTags, site.custom ? siteAppearance : demoAppearance, customFields,
      typographyKeys, site.custom ? readPresets(presets) : [], workflow ?? null, semanticVisualTags],
  });
  return { editing: frame?.result === true };
}

async function syncCatalog(site, force = false) {
  const key = catalogKey(site.id);
  const catalog = await fetchCatalog(site);
  const settings = await browser.storage.local.get([key, ...catalog.map(patch => patch.id)]);
  if (!force && JSON.stringify(settings[key]) === JSON.stringify(catalog)) return false;
  const changes = { [key]: catalog };
  for (const patch of catalog) {
    changes[patch.id] = { version: patch.version, enabled: settings[patch.id]?.enabled === true };
  }
  await browser.storage.local.set(changes);
  return true;
}

async function handle(request) {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  const site = siteFor(tab?.url);
  if (!site) return { message: siteFor(tab?.url, true) ? "No Patchwork patch for this page." :
    "Open an HTTP or HTTPS website and click Patchwork there. Browser settings and Chrome Web Store pages are protected." };
  if (!await hasAccess(site)) return accessPrompt(site);
  const pauseKey = sitePauseKey(site);
  if (request.type === "toggle-site-pause" && request.siteId === site.id) {
    const { [pauseKey]: paused } = await browser.storage.local.get(pauseKey);
    await browser.storage.local.set({ [pauseKey]: !paused });
  }
  const { [pauseKey]: paused = false } = await browser.storage.local.get(pauseKey);
  if (request.type === "revoke-site") {
    if (request.host !== site.host) return { message: "The active site changed. Check again to manage its access." };
    return revokeAccess(site, tab.id);
  }
  if (request.type === "edit-page") {
    if (paused) return { message: "Resume Patchwork before opening the editor." };
    try {
      return await openSitePicker(tab.id, site);
    } catch {
      return { message: "Chrome blocked access to this page. Check Patchwork’s site access in Chrome, then reload the page." };
    }
  }

  let syncMessage;
  if (request.type === "sync-patches") {
    if (site.custom && !await browser.permissions.contains({ origins: ["http://127.0.0.1/*"] })) {
      return { message: "Grant local Patch Studio access to sync this website.", canSync: true, canEdit: true,
        siteHost: site.host, siteId: site.id };
    }
    try {
      await syncCatalog(site, true);
      catalogChecks.set(site.id, Date.now());
      const { [catalogKey(site.id)]: catalog } = await browser.storage.local.get(catalogKey(site.id));
      syncMessage = `Synced ${catalog.length} published ${catalog.length === 1 ? "patch" : "patches"} for ${site.name}.`;
    } catch {
      syncMessage = "Could not sync the patch service. Check that Patch Studio is running.";
    }
  }
  let installed = await installedPatches(site);
  let preview = null;
  const { [presetKey]: storedPresets } = site.custom ? await browser.storage.local.get(presetKey) : {};
  const presets = readPresets(storedPresets);
  if (request.type === "apply-site-typography") {
    const preset = presets.find(item => item.id === request.presetId);
    if (!site.custom || request.siteId !== site.id || !preset) {
      syncMessage = "Choose a saved preset for the current website.";
    } else {
      const key = visualKey(site.id);
      const { [key]: stored = [] } = await browser.storage.local.get(key);
      const previous = stored.find(item => validLocalEdit(item, site) && item.actions[0].type === "site-typography");
      await browser.storage.local.set(websitePresetChanges(site, preset, stored, previous, true));
      installed = await installedPatches(site);
      syncMessage = "Applied " + preset.name + " to " + site.name + ".";
    }
  }
  if (request.type === "remove-page-edit") {
    const current = installed.find(patch => patch.id === request.id && patch.removable &&
      (!patch.pagePath || patch.pagePath === new URL(tab.url).pathname));
    if (!current) throw new Error("This edit is unavailable on this page.");
    await removeSavedEdit(site, current.id);
    installed = installed.filter(patch => patch.id !== current.id);
    preview = { discardId: current.id };
    syncMessage = "Removed " + current.name + ".";
  }
  if (request.type === "set-enabled") {
    const current = installed.find(item => item.id === request.id && item.siteId === site.id);
    if (!current || typeof request.enabled !== "boolean" ||
        (current.pagePath && current.pagePath !== new URL(tab.url).pathname)) throw new Error("Invalid patch setting.");
    if (request.enabled && !current.enabled && current.actions[0].type === "move") {
      const next = installed.map(patch => patch.id === current.id ? { ...patch, enabled: true } : patch);
      const trial = await updateTab(tab.id, site, next);
      const result = trial.find(patch => patch.id === current.id);
      if (result?.message !== current.activeMessage) {
        const statuses = await updateTab(tab.id, site, installed);
        return { message: result?.message ?? "Could not move that section.", patches: statuses,
          canSync: true, canEdit: true, siteHost: site.host, siteId: site.id };
      }
    }
    await browser.storage.local.set({ [current.id]: { version: current.version, enabled: request.enabled } });
    installed = await installedPatches(site);
  }
  if (request.type !== "check-active-tab") await updateOpenTabs(site, installed, tab.id, preview);
  const statuses = installed.length || preview ? await updateTab(tab.id, site, installed, undefined, null, preview) : [];
  return { message: syncMessage ?? site.name + " patches", patches: statuses,
    canSync: true, canEdit: !paused, siteHost: site.host, siteId: site.id, paused,
    typographyPresets: presets.map(({ id, name }) => ({ id, name })) };
}

browser.commands.onCommand.addListener((command, tab) => {
  const site = siteFor(tab?.url);
  if (!site) return;
  enqueue(async () => {
    if (command === "toggle-site-pause") return handle({ type: command, siteId: site.id });
    if (command !== "toggle-saved-group" || !await hasAccess(site)) return;
    const key = siteShortcutKey(site);
    const { [key]: id } = await browser.storage.local.get(key);
    const patch = (await installedPatches(site)).find(item => item.id === id && item.removable && item.actions.length > 1);
    if (!patch || (patch.pagePath && new URL(tab.url).pathname !== patch.pagePath)) return;
    await browser.storage.local.set({ [id]: { version: patch.version, enabled: !patch.enabled } });
    await updateOpenTabs(site, await installedPatches(site), undefined, { discardId: id });
  }).catch(console.debug);
});

browser.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.url === browser.runtime.getURL("manage.html") &&
      ["list-library", "library-toggle", "library-set-site-enabled", "library-remove", "library-revoke", "library-edit",
        "library-export", "library-import", "library-remove-preset", "library-edit-preset", "library-link-preset-site",
        "library-unlink-preset-site", "library-repair", "library-reuse", "library-undo", "library-device-backup",
        "library-group-shortcut"].includes(request.type)) {
    enqueue(() => manage(request)).then(respond, () => respond({ error: "Patchwork could not update your saved edits. Try again." }));
    return true;
  }
  if (["save-page-change", "preview-page-change", "clear-page-preview"].includes(request.type) &&
      sender.id === browser.runtime.id &&
      sender.frameId === 0 && sender.tab?.id != null) {
    enqueue(async () => {
      const site = siteFor(sender.url, true);
      if (request.type !== "clear-page-preview") return applyPageChange(request, sender, siteFor(sender.url));
      const { editorSession } = request;
      if (!site || !/^[a-f0-9]{48}$/.test(editorSession) || !await hasAccess(site)) return { message: "Reload the page to end the preview." };
      await updateTab(sender.tab.id, site, await installedPatches(site), sender.documentId, null, { reset: true, editorSession });
      return { cleared: true };
    }).then(respond, () => respond({ message: "Patchwork could not update the page." }));
    return true;
  }
  if (request.type === "page-changed" && sender.id === browser.runtime.id && sender.frameId === 0) {
    const site = siteFor(sender.url, true);
    if (!site || sender.tab?.id == null) return;
    enqueue(async () => {
      if (!await hasAccess(site)) return { revoked: true };
      await updateTab(sender.tab.id, site, await installedPatches(site), sender.documentId);
      return { revoked: false };
    }).then(respond, () => respond(null));
    return true;
  }
  if (sender.url !== browser.runtime.getURL("popup.html") ||
      !["check-active-tab", "set-enabled", "sync-patches", "edit-page", "remove-page-edit", "revoke-site",
        "apply-site-typography", "toggle-site-pause"].includes(request.type)) return;
  enqueue(() => handle(request)).then(respond, () => respond({ message: "Could not update this page. Check again." }));
  return true;
});
