import { customFields, demoAppearance, siteAppearance, typographyKeys } from "./demo-patch.js";
import { backupByteLimit } from "./service.js";

const browser = globalThis.browser ?? globalThis.chrome;
const search = document.querySelector("#search");
const needsRepair = document.querySelector("#needs-repair");
const needsRepairLabel = document.querySelector("#needs-repair-label");
const list = document.querySelector("#sites");
const status = document.querySelector("#status");
const confirmation = document.querySelector("#confirmation");
const editDialog = document.querySelector("#edit-dialog");
const editForm = document.querySelector("#edit-form");
const editStatus = document.querySelector("#edit-status");
let groups = [];
let presets = [];
let typographySites = [];
const presetSelections = new Map();
let busy = false;
let refreshTimer;
let confirmAction;
let editing;

const actionLabels = {
  hide: "Hide section",
  "change-text": "Rename text",
  move: "Move section",
  style: "Appearance",
  typography: "Typography",
  "add-site-shortcut": "Add shortcut",
  "add-shortcut": "Add shortcut",
};

function renderGroupActions(container, focusSelector) {
  container.replaceChildren();
  const { draftActions } = editing;
  draftActions.forEach((action, index) => {
    const row = element("fieldset");
    const kind = actionLabels[action.type] ?? action.type;
    row.append(element("legend", `${index + 1}. ${kind} · ${action.target.label}`));
    const fields = action.values ? Object.entries(action.values) :
      ["text", "label", "path", "position", "preset", "value"].filter(key => Object.hasOwn(action, key))
        .map(key => [key, action[key]]);
    for (const [key, value] of fields) {
      const config = customFields[action.values ? key : action.type];
      const label = element("label", config?.label ?? ({ text: "Replacement text", label: "Shortcut label",
        path: "Destination", position: "Position", preset: "Appearance" }[key] ?? "Value"));
      const options = config?.choices ? Object.entries(config.choices).map(([id, [name]]) => [id, name]) :
        key === "position" ? [["before", "Before"], ["after", "After"]] :
          key === "preset" ? Object.entries(editing.custom ? siteAppearance : demoAppearance)
            .map(([id, [name]]) => [id, name]) : null;
      const input = element(options ? "select" : "input");
      if (options) input.append(...options.map(([id, name]) => new Option(name, id)));
      else {
        input.type = config?.input ?? "text";
        if (config?.input === "number") {
          input.min = config.min;
          input.max = config.max;
          input.step = 1;
        } else if (key === "path") input.maxLength = 2048;
        else if (key === "label") input.maxLength = 160;
        else if (key === "text") input.maxLength = 500;
      }
      input.value = value;
      input.required = true;
      input.addEventListener("input", () => { (action.values ?? action)[key] = input.value; });
      label.append(input);
      row.append(label);
    }
    const stepName = `${kind} for ${action.target.label}`;
    const stepActions = element("div", "", "group-step-actions");
    const up = button("Move up", "", () => {
      [draftActions[index - 1], draftActions[index]] = [draftActions[index], draftActions[index - 1]];
      renderGroupActions(container, `[data-step-btn="${index - 1 === 0 ? "down" : "up"}-${index - 1}"]`);
    });
    up.dataset.stepBtn = `up-${index}`;
    up.setAttribute("aria-label", "Move up " + stepName);
    up.disabled = index === 0;
    const down = button("Move down", "", () => {
      [draftActions[index + 1], draftActions[index]] = [draftActions[index], draftActions[index + 1]];
      renderGroupActions(container, `[data-step-btn="${index + 1 === draftActions.length - 1 ? "up" : "down"}-${index + 1}"]`);
    });
    down.dataset.stepBtn = `down-${index}`;
    down.setAttribute("aria-label", "Move down " + stepName);
    down.disabled = index === draftActions.length - 1;
    const remove = button("Remove change", "", () => {
      draftActions.splice(index, 1);
      const nextIndex = Math.min(index, draftActions.length - 1);
      renderGroupActions(container, `[data-step-btn="remove-${nextIndex}"]`);
    });
    remove.dataset.stepBtn = `remove-${index}`;
    remove.setAttribute("aria-label", "Remove " + stepName);
    remove.disabled = draftActions.length === 1;
    stepActions.append(up, down, remove);
    row.append(stepActions);
    container.append(row);
  });
  const available = groups.flatMap(site => site.edits).filter(item => item.siteId === editing.siteId &&
    item.path === editing.path && item.siteWide === editing.siteWide && item.repairable && item.actionCount === 1 && !item.enabled);
  if (available.length && draftActions.length < 12) {
    const select = element("select");
    select.append(...available.map(item => new Option(item.name, item.id)));
    const label = element("label", "Add a disabled edit from this page or site");
    label.append(select);
    container.append(label, button("Add change", "", () => {
      draftActions.push(structuredClone(available.find(item => item.id === select.value).actions[0]));
      renderGroupActions(container, `[data-step-btn="remove-${draftActions.length - 1}"]`);
    }));
  }
  if (focusSelector) container.querySelector(focusSelector)?.focus();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(name, key, action) {
  const control = element("button", name);
  control.type = "button";
  control.dataset.focus = key;
  control.addEventListener("click", action);
  return control;
}

function ask(title, description, action, confirmLabel = "Remove") {
  document.querySelector("#confirmation-title").textContent = title;
  document.querySelector("#confirmation-body").textContent = description;
  confirmation.returnValue = "cancel";
  document.querySelector("#confirm").textContent = confirmLabel;
  confirmAction = action;
  confirmation.showModal();
}

confirmation.addEventListener("close", () => {
  const action = confirmAction;
  confirmAction = undefined;
  if (confirmation.returnValue === "confirm") action?.();
  else queueRefresh();
});

const command = async (type, payload) => browser.runtime.sendMessage({ type, ...payload });
browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === browser.runtime.id && message.type === "edit-status-changed") queueRefresh();
});

async function run(operation, announce = true) {
  if (busy) return;
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  busy = true;
  list.inert = true;
  try {
    const result = await operation();
    if (!result?.groups) throw new Error(result?.error ?? "Patchwork could not load your saved edits.");
    groups = result.groups;
    presets = result.presets ?? [];
    typographySites = result.typographySites ?? [];
    render();
    if (result.message) status.textContent = result.message;
    else if (announce || status.textContent.startsWith("Loading")) status.textContent = "";
    return true;
  } catch (error) {
    (editDialog.open ? editStatus : status).textContent = error.message;
    return false;
  } finally {
    busy = false;
    list.inert = false;
    if (focused && document.activeElement === document.body) {
      const target = [...list.querySelectorAll("[data-focus]")].find(control => control.dataset.focus === focused);
      (target ?? search).focus();
    }
    if (refreshPending) queueRefresh();
  }
}

function allowSite(site) {
  void run(async () => {
    const granted = await browser.permissions.request({ origins: [site.host] });
    const result = await command("list-library");
    return { ...result, message: granted ? "Site access granted." : "Site access stayed off." };
  });
}

function openEditor(edit) {
  editing = edit;
  editStatus.textContent = "";
  const nameField = editForm.elements.name;
  const nameLabel = document.querySelector('label[for="edit-name"]');
  nameField.hidden = nameLabel.hidden = Boolean(edit.reuse);
  nameField.required = !edit.reuse;
  document.querySelector('#edit-form button[type="submit"]').textContent = edit.reuse ? "Open page picker" : "Save changes";
  document.querySelector("#edit-title").textContent = edit.preset ? "Edit typography preset" : "Edit saved change";
  document.querySelector('label[for="edit-name"]').textContent = edit.preset ? "Preset name" : "Edit name";
  editForm.elements.name.maxLength = edit.preset ? 60 : 80;
  editForm.elements.name.value = edit.name;
  const fields = document.querySelector("#edit-value");
  fields.replaceChildren();
  if (edit.reuse) {
    document.querySelector("#edit-title").textContent = "Reuse saved group";
    fields.append(element("p", "Enter a page on a website you’ve already allowed. Then choose a target for each change."));
    const label = element("label", "Destination page URL");
    const input = element("input");
    input.type = "url";
    input.name = "url";
    input.required = true;
    label.append(input);
    fields.append(label);
    editDialog.showModal();
    input.focus();
    return;
  }
  if (edit.actionCount > 1) {
    edit.draftActions = structuredClone(edit.actions);
    const stepsContainer = element("div");
    fields.append(stepsContainer);
    renderGroupActions(stepsContainer);
    appendUrlRules(edit, fields);
    if (edit.custom && !edit.siteWide) {
      const label = element("label", "Apply to");
      const scope = element("select");
      scope.name = "scope";
      scope.append(new Option("This page only", "page"), new Option("Entire site", "site"));
      label.append(scope);
      fields.append(label);
    }
    editDialog.showModal();
    nameField.focus();
    return;
  }
  const config = Object.hasOwn(customFields, edit.actionType) ? customFields[edit.actionType] : undefined;
  const options = edit.actionType === "move" ? [["before", "Before the destination"], ["after", "After the destination"]] :
    edit.actionType === "style" ? Object.entries(edit.custom ? siteAppearance : demoAppearance).map(([value, [label]]) => [value, label]) :
      config?.choices ? Object.entries(config.choices).map(([value, [label]]) => [value, label]) : null;
  if (["typography", "site-typography"].includes(edit.actionType)) {
    for (const type of typographyKeys) {
      const config = customFields[type];
      const label = element("label", config.label);
      const field = element(config.choices ? "select" : "input");
      if (config.choices) field.append(...Object.entries(config.choices).map(([value, [name]]) => new Option(name, value)));
      else field.type = config.input;
      if (config.input === "number") {
        field.min = config.min;
        field.max = config.max;
        field.step = 1;
      }
      field.name = type;
      field.value = edit.value[type];
      field.required = true;
      label.append(field);
      fields.append(label);
    }
  } else if (edit.actionType !== "hide") {
    const label = element("label", config?.label ?? { "change-text": "Replacement text", "add-shortcut": "Shortcut label",
      "add-site-shortcut": "Shortcut label", move: "Position", style: "Appearance" }[edit.actionType]);
    const field = options ? element("select") : element("input");
    field.name = "value";
    field.required = true;
    if (options) field.append(...options.map(([value, name]) => new Option(name, value)));
    else if (config) {
      field.type = config.input;
      if (config.input === "number") {
        field.min = config.min;
        field.max = config.max;
        field.step = 1;
      }
    } else field.maxLength = edit.actionType.endsWith("shortcut") ? 160 : 500;
    field.value = edit.value;
    label.append(field);
    fields.append(label);
  }
  if (edit.presetName) {
    fields.append(element("p", "Changing these settings makes this website’s typography independent of " + edit.presetName + "."));
  }
  if (edit.actionType === "add-site-shortcut") {
    const label = element("label", "Destination URL or path");
    const field = element("input");
    field.name = "shortcutPath";
    field.value = edit.shortcutPath;
    field.required = true;
    field.maxLength = 2048;
    label.append(field);
    fields.append(label);
  }
  if (edit.custom && !edit.siteWide) {
    const label = element("label", "Apply to");
    const scope = element("select");
    scope.name = "scope";
    scope.append(new Option("This page only", "page"), new Option("Entire site", "site"));
    label.append(scope);
    fields.append(label);
  }
  appendUrlRules(edit, fields);
  editDialog.showModal();
  editForm.elements.name.focus();
}

function appendUrlRules(edit, fields) {
  if (!edit.custom || edit.preset || edit.reuse) return;
  const section = element("details");
  section.append(element("summary", "URL rules"));
  section.append(element("p", "Use /docs for one path or /docs/* for a prefix. Choose Entire site to cover multiple paths."));
  for (const [name, title, key] of [["includePath", "Include path", "include"], ["excludePath", "Exclude path", "exclude"]]) {
    const label = element("label", title);
    const input = element("input");
    input.name = name;
    input.maxLength = 300;
    input.value = edit.urlRules?.[key] ?? "";
    label.append(input);
    section.append(label);
  }
  fields.append(section);
}

editForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!editing || busy) return;
  const { id, siteId, revision } = editing;
  const form = Object.fromEntries(new FormData(editForm));
  if (editing.draftActions && !editing.reuse) form.actions = editing.draftActions;
  if (["typography", "site-typography"].includes(editing.actionType)) {
    form.values = Object.fromEntries(typographyKeys.map(type => [type, form[type]]));
  }
  event.submitter.disabled = true;
  editStatus.textContent = "";
  try {
    const type = editing.reuse ? "library-reuse" : editing.preset ? "library-edit-preset" : "library-edit";
    if (await run(() => command(type, { id, siteId, revision, ...form }))) editDialog.close();
  } finally {
    event.submitter.disabled = false;
  }
});
document.querySelector("#edit-cancel").onclick = () => editDialog.close();
editDialog.addEventListener("close", () => {
  const key = (editing?.preset ? "edit-preset:" : "edit:") + editing?.id;
  editing = undefined;
  if (!list.contains(document.activeElement)) {
    const trigger = [...list.querySelectorAll("[data-focus]")].find(item => item.dataset.focus === key);
    (trigger ?? search).focus();
  }
  queueRefresh();
});

const backupFile = document.querySelector("#backup-file");
document.querySelector("#import").onclick = () => backupFile.click();
backupFile.addEventListener("change", async () => {
  const [file] = backupFile.files;
  backupFile.value = "";
  if (!file || busy) return;
  try {
    if (file.size > backupByteLimit) throw new Error("Choose a Patchwork backup up to 16 MB.");
    const backup = JSON.parse(await file.text());
    if (backup?.format !== "patchwork-on-page-edits" || !Array.isArray(backup.edits)) {
      throw new Error("Choose a JSON backup exported by Patchwork.");
    }
    ask("Import saved edits?", "Imported edits start off. Any typography presets in the backup will be available immediately.",
      () => run(() => command("library-import", { backup })), "Import edits");
  } catch (error) {
    status.textContent = error instanceof SyntaxError ? "Choose a valid Patchwork JSON backup." : error.message;
  }
});
async function downloadEdits(selection, filename) {
  try {
    const result = await command("library-export", selection);
    if (result?.error) throw new Error(result.error);
    if (!result?.count) throw new Error("There are no on-page edits or typography presets to export.");
    const url = URL.createObjectURL(new Blob([result.backup], { type: "application/json" }));
    const link = element("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    status.textContent = error.message;
  }
}
document.querySelector("#export").onclick = () => downloadEdits({}, "patchwork-edits.json");
document.querySelector("#sync-upload").onclick = () => ask("Save to browser sync?",
  "This replaces the synced backup. It includes website addresses, targets, and edit text.",
  () => run(() => command("library-device-backup", { direction: "upload" })), "Save backup");
document.querySelector("#sync-download").onclick = () => ask("Import synced backup?",
  "New edits start off and existing edits stay as they are.",
  () => run(() => command("library-device-backup", { direction: "download" })), "Import backup");

function editRow(edit, granted) {
  const row = element("li", "", "edit-row");
  const copy = element("div");
  const kind = { local: "On-page edit", synced: "Synced patch", demo: "Demo patch" }[edit.source];
  const meta = element("p", "", "meta");
  meta.append(kind, edit.siteWide ? " · Entire site · " : " · ");
  const { host, port } = new URL(edit.url);
  const link = element("a", edit.path ? (port ? host : "") + edit.path : edit.siteName, "edit-link");
  link.href = edit.url;
  link.target = "_blank";
  link.rel = "noopener";
  meta.append(link);
  copy.append(element("h3", edit.name), meta);
  if (edit.actionCount > 1) copy.append(element("p", edit.actionCount + " changes", "meta"));
  if (edit.issue && edit.enabled && granted) copy.append(element("p", edit.issue, "edit-issue"));
  const actions = element("div", "", "actions");
  const toggleLabel = element("label", "", "toggle");
  const toggle = element("input");
  toggle.type = "checkbox";
  toggle.checked = edit.enabled;
  toggle.dataset.focus = "toggle:" + edit.id;
  toggle.setAttribute("aria-label", "Enable " + edit.name);
  toggle.addEventListener("change", () =>
    run(() => command("library-toggle", { siteId: edit.siteId, id: edit.id, enabled: toggle.checked })));
  toggleLabel.append(toggle, edit.enabled ? (granted ? "On" : "On when access is granted") : "Off");
  actions.append(toggleLabel);
  if (edit.source === "local") {
    if (edit.actionCount > 1) actions.append(button(edit.isShortcut ? "Clear group shortcut" : "Assign group shortcut",
      "shortcut:" + edit.id, () => run(() => command("library-group-shortcut",
        { siteId: edit.siteId, id: edit.id, enabled: !edit.isShortcut }))));
    if (edit.canUndo) actions.append(button("Restore previous version", "undo:" + edit.id,
      () => ask("Restore previous version?", "Replace this edit’s settings with its previous version?",
        () => run(() => command("library-undo", { siteId: edit.siteId, id: edit.id })), "Restore")));
    const share = button("Export for sharing", "share:" + edit.id,
      () => downloadEdits({ id: edit.id, siteId: edit.siteId }, "patchwork-shared-edit.json"));
    share.setAttribute("aria-label", "Export " + edit.name + " for sharing");
    actions.append(share);
    const update = button("Edit", "edit:" + edit.id, () => openEditor(edit));
    update.setAttribute("aria-label", "Edit " + edit.name);
    actions.append(update);
    if (edit.repairable && granted) {
      const repair = button("Repair targets", "repair:" + edit.id,
        () => run(() => command("library-repair", { id: edit.id, siteId: edit.siteId })));
      repair.setAttribute("aria-label", "Repair targets for " + edit.name);
      actions.append(repair);
    }
    if (edit.repairable && edit.actionCount > 1) {
      const reuse = button("Reuse group", "reuse:" + edit.id, () => openEditor({ ...edit, reuse: true }));
      reuse.setAttribute("aria-label", "Reuse group " + edit.name);
      actions.append(reuse);
    }
    const remove = button("Remove", "remove:" + edit.id, () => ask("Remove saved edit?",
      "This deletes “" + edit.name + "” and restores the page wherever it is open.",
      () => run(() => command("library-remove", { siteId: edit.siteId, id: edit.id }))));
    remove.setAttribute("aria-label", "Remove " + edit.name);
    actions.append(remove);
  }
  row.append(copy, actions);
  return row;
}

function presetSiteGroup(preset, origins, unlink) {
  const verb = unlink ? "Unlink" : "Link";
  const group = element("fieldset");
  group.append(element("legend", unlink ? "Linked websites" : "Websites to link"));
  const key = verb + ":" + preset.id;
  if (!presetSelections.has(key)) presetSelections.set(key, new Set());
  const selected = presetSelections.get(key);
  const change = button(verb + " selected", key, async () => {
    const siteIds = origins.filter(origin => selected.has(origin));
    if (!siteIds.length) return;
    selected.clear();
    const type = unlink ? "library-unlink-preset-site" : "library-link-preset-site";
    if (!await run(() => command(type, { id: preset.id, siteIds }))) {
      siteIds.forEach(origin => selected.add(origin));
      render();
    }
  });
  const inputs = origins.map(origin => {
    const item = element("div", "", "preset-site-choice");
    const label = element("label");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.checked = selected.has(origin);
    label.append(checkbox, origin);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selected.add(origin);
      else selected.delete(origin);
      change.disabled = !origins.some(site => selected.has(site));
    });
    item.append(label);
    if (unlink) {
      const url = element("a", "Open");
      url.href = origin;
      url.target = "_blank";
      url.rel = "noopener";
      url.setAttribute("aria-label", "Open " + origin);
      item.append(url);
    }
    group.append(item);
    return checkbox;
  });
  if (origins.length > 1) {
    const all = button("Select all", "all:" + key, () => {
      origins.forEach(origin => selected.add(origin));
      inputs.forEach(input => { input.checked = true; });
      change.disabled = false;
    });
    group.append(all);
  }
  change.disabled = !origins.some(origin => selected.has(origin));
  group.append(change);
  return group;
}

function render() {
  document.querySelector("#typography-presets").hidden = !presets.length;
  document.querySelector("#preset-list").replaceChildren(...presets.map(preset => {
    const row = element("li", "", "edit-row");
    const label = element("div", preset.name);
    const count = preset.sites.length;
    label.append(element("p", count + (count === 1 ? " linked site" : " linked sites"), "meta"));
    const update = button("Edit", "edit-preset:" + preset.id, () => openEditor({
      ...preset, preset: true, actionType: "typography", value: preset.values, revision: preset.revision ?? 0,
    }));
    update.setAttribute("aria-label", "Edit preset " + preset.name);
    const remove = button("Remove", "preset:" + preset.id, () => ask("Remove typography preset?",
      "This removes the preset from the picker. Edits made with it keep their settings.",
      () => run(() => command("library-remove-preset", { id: preset.id }))));
    remove.setAttribute("aria-label", "Remove preset " + preset.name);
    const actions = element("div", "", "actions");
    actions.append(update, remove);
    row.append(label, actions);
    const links = element("div", "", "preset-sites");
    if (count) links.append(presetSiteGroup(preset, [...preset.sites].sort(), true));
    const available = typographySites.filter(origin => !preset.sites.includes(origin));
    if (available.length) links.append(presetSiteGroup(preset, available, false));
    row.append(links);
    return row;
  }));
  const repairCount = groups.reduce((total, site) =>
    total + site.edits.filter(edit => edit.issue && edit.enabled && site.granted).length, 0);
  needsRepairLabel.textContent = repairCount ? `Needs repair (${repairCount})` : "Needs repair";
  const query = search.value.trim().toLowerCase();
  const cards = [];
  for (const site of groups) {
    const siteMatches = site.label.toLowerCase().includes(query);
    const edits = site.edits.filter(edit => (!needsRepair.checked || (edit.issue && edit.enabled && site.granted)) && (siteMatches ||
      [edit.name, edit.siteName, edit.url].some(value => value.toLowerCase().includes(query))));
    if ((!siteMatches || needsRepair.checked) && !edits.length) continue;
    const card = element("section", "", "site");
    card.setAttribute("aria-label", site.label);
    const header = element("div", "", "site-header");
    const title = element("div");
    title.append(element("h2", site.label), element("p", site.granted ? "Access granted" : "Access off",
      site.granted ? "access granted" : "access"));
    const headerActions = element("div", "", "actions");
    if (site.edits.length > 1) {
      const anyEnabled = site.edits.some(edit => edit.enabled);
      const bulkToggle = button(anyEnabled ? "Turn off all" : "Turn on all", "bulk:" + site.host, () =>
        run(() => command("library-set-site-enabled", {
          siteIds: [...new Set(site.edits.map(edit => edit.siteId))],
          enabled: !anyEnabled,
        })));
      bulkToggle.setAttribute("aria-label", (anyEnabled ? "Turn off all edits for " : "Turn on all edits for ") + site.label);
      headerActions.append(bulkToggle);
    }
    const access = button(site.granted ? "Remove access" : "Allow access", "access:" + site.host, () => {
      if (!site.granted) return allowSite(site);
      ask("Remove site access?", "Patchwork will undo its changes on open pages for " + site.label +
        ". Grant access again to reuse saved edits.", () => run(() => command("library-revoke", { host: site.host })));
    });
    headerActions.append(access);
    header.append(title, headerActions);
    card.append(header);
    if (edits.length) {
      const rows = element("ul", "", "edit-list");
      rows.append(...edits.map(edit => editRow(edit, site.granted)));
      card.append(rows);
    } else {
      card.append(element("p", "No saved edits for this site.", "empty"));
    }
    cards.push(card);
  }
  if (!cards.length) cards.push(element("p", needsRepair.checked ? "No edits need repair." : query ? "No sites or edits match your search." :
    "Your edits and site access will appear here. To get started, open a website and choose Edit on page in Patchwork.", "empty"));
  list.replaceChildren(...cards);
}
needsRepair.addEventListener("change", render);

let refreshPending = false;
function queueRefresh() {
  refreshPending = true;
  if (busy || confirmation.open || editDialog.open) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (busy || confirmation.open || editDialog.open) return;
    refreshPending = false;
    void run(() => command("list-library"), false);
  }, 100);
}

search.addEventListener("input", render);
browser.storage.onChanged.addListener((_changes, area) => { if (area === "local") queueRefresh(); });
browser.permissions.onAdded.addListener(queueRefresh);
browser.permissions.onRemoved.addListener(queueRefresh);
window.addEventListener("focus", queueRefresh);
void run(() => command("list-library"));
