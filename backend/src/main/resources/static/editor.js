const $ = selector => document.querySelector(selector);
const account = $("#account");
const studio = $("#studio");
const form = $("#editor");
const actions = $("#actions");
const history = $("#history");
const notice = $("#notice");
let username;
let currentId;
let versions = [];
const demoTargets = {
  account: {
    "Account tools": "section[data-account-tools]",
    "Billing tools": "section[data-account-tools]",
  },
  workspace: {
    "Project tools": "section[data-workspace-tools]",
    Suggestions: "section[data-workspace-tools]",
  },
};

const destinations = {
  account: { "account-settings": "Account settings" },
  workspace: { projects: "Projects" },
};
const custom = "__custom";
const headingSelector = ":scope > h2";

function setChoices(row) {
  const site = form.elements.siteId.value;
  row.querySelector("[data-demo-target]").replaceChildren(
    new Option("Choose a section", ""), ...Object.keys(demoTargets[site] ?? {}).map(label => new Option(label)),
    new Option("Custom section…", custom));
  row.querySelector("[data-destination]").replaceChildren(
    ...Object.entries(destinations[site] ?? {}).map(([id, label]) => new Option(label, id)),
    new Option("Custom destination…", custom));
}

async function api(path, method = "GET", body) {
  const headers = {};
  if (method !== "GET") {
    const csrf = await api("/api/csrf");
    headers[csrf.header] = csrf.token;
    if (body instanceof URLSearchParams) headers["Content-Type"] = "application/x-www-form-urlencoded";
    else if (body) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
  }
  const response = await fetch(path, { method, headers, body });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const message = problem.detail || (response.status === 401 ? "Sign-in failed or expired." : "Request failed (" + response.status + ").");
    throw new Error(message);
  }
  if (response.status === 204 || !response.headers.get("content-type")?.includes("json")) return;
  return response.json();
}

function report(error) {
  notice.textContent = error.message;
}

function addAction(action = {}) {
  if (actions.children.length >= 12) return;
  const row = $("#action-template").content.firstElementChild.cloneNode(true);
  const fields = Object.fromEntries([...row.querySelectorAll("[name]")].map(field => [field.name, field]));
  const target = row.querySelector("[data-demo-target]");
  const destination = row.querySelector("[data-destination]");
  const advanced = row.querySelector("details");
  const preview = row.querySelector("[data-preview]");
  for (const [name, value] of Object.entries(action)) {
    if (fields[name]) fields[name].value = value;
  }
  fields.targetLabel.value = action.target?.label || "";
  fields.targetSelector.value = action.target?.selector || "";
  setChoices(row);
  fields.fragment.value = action.fragment || destination.value;

  function pickFromDefinition() {
    const site = form.elements.siteId.value;
    const label = fields.targetLabel.value;
    target.value = !label && !fields.targetSelector.value ? "" :
      demoTargets[site]?.[label] === fields.targetSelector.value ? label : custom;
    destination.value = Object.hasOwn(destinations[site] ?? {}, fields.fragment.value) ? fields.fragment.value : custom;
  }

  function showPreview() {
    const section = fields.targetLabel.value.trim();
    if (!section || !target.value) {
      preview.textContent = "Choose a section to see the change.";
      return;
    }
    const heading = fields.text.value.trim();
    const link = fields.label.value.trim();
    const place = destination.value === custom
      ? fields.fragment.value.trim() || "your chosen destination"
      : destination.selectedOptions[0]?.textContent;
    const messages = {
      hide: `${section} will be hidden.`,
      "change-text": heading ? `${section} → ${heading}` : `Enter a new heading for ${section}.`,
      "add-shortcut": link ? `“${link}” will appear next to ${section} and jump to ${place}.` : `Name the shortcut that will appear next to ${section}.`,
      style: `${section} · ${fields.preset.selectedOptions[0].textContent}`,
    };
    preview.textContent = messages[fields.type.value];
  }

  target.addEventListener("change", () => {
    const label = target.value;
    if (label === custom) {
      advanced.open = true;
      fields.targetSelector.focus();
      return;
    }
    fields.targetLabel.value = label;
    fields.targetSelector.value = demoTargets[form.elements.siteId.value]?.[label] ?? "";
    showPreview();
  });
  destination.addEventListener("change", () => {
    if (destination.value === custom) {
      advanced.open = true;
      fields.fragment.focus();
    } else {
      fields.fragment.value = destination.value;
    }
    showPreview();
  });

  function showFields() {
    for (const group of row.querySelectorAll("[data-type]")) {
      group.hidden = group.dataset.type !== fields.type.value;
      for (const control of group.querySelectorAll("input, select")) control.disabled = group.hidden;
    }
    showPreview();
  }
  fields.type.addEventListener("change", showFields);
  row.addEventListener("input", event => {
    if (event.target === target || event.target === destination) return;
    if ([fields.targetLabel, fields.targetSelector, fields.fragment].includes(event.target)) pickFromDefinition();
    showPreview();
  });
  row.querySelector("[data-remove]").addEventListener("click", () => {
    row.remove();
    $("#add-action").disabled = false;
  });
  pickFromDefinition();
  advanced.open = target.value === custom ||
    (fields.type.value === "change-text" && fields.selector.value !== headingSelector) ||
    (fields.type.value === "add-shortcut" && destination.value === custom);
  showFields();
  actions.append(row);
  $("#add-action").disabled = actions.children.length >= 12;
}

function loadDraft(version) {
  form.elements.name.value = version?.name || "";
  const siteId = version?.siteId || "account";
  form.elements.siteId.value = Object.hasOwn(demoTargets, siteId) ? siteId : custom;
  form.elements.siteOrigin.value = form.elements.siteId.value === custom ? siteId : "";
  form.elements.siteId.disabled = Boolean(version);
  updateSiteOrigin();
  actions.replaceChildren();
  for (const action of version?.actions || [{}]) addAction(action);
}

function updateSiteOrigin() {
  const visible = form.elements.siteId.value === custom;
  $("#site-origin").hidden = !visible;
  form.elements.siteOrigin.disabled = !visible || form.elements.siteId.disabled;
  form.elements.siteOrigin.required = visible;
}

function newPatch() {
  currentId = undefined;
  $("#form-title").textContent = "New patch";
  $("#history-panel").hidden = true;
  loadDraft();
}

async function choosePatch(id) {
  versions = await api("/api/patches/" + id + "/versions");
  const active = versions.find(item => item.version === item.activeVersion);
  if (!active) throw new Error("This patch has no active version.");
  currentId = id;
  $("#form-title").textContent = "Edit patch";
  $("#history-panel").hidden = false;
  history.replaceChildren(...versions.map(item =>
    new Option("Version " + item.version + (item.version === active.version ? " (active)" : ""), item.version)));
  history.value = active.version;
  loadDraft(active);
}

async function listPatches() {
  const catalog = await api("/api/patches");
  const entries = catalog.filter(patch => patch.owner === username).map(patch => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = patch.name + " · v" + patch.version;
    button.addEventListener("click", () => choosePatch(patch.id).catch(report));
    item.append(button);
    return item;
  });
  $("#patch-list").replaceChildren(...entries);
}

async function start() {
  try {
    ({ username } = await api("/api/me"));
  } catch {
    studio.hidden = true;
    account.hidden = false;
    notice.textContent = "Sign in or create an account to publish patches.";
    return;
  }
  account.hidden = true;
  studio.hidden = false;
  newPatch();
  notice.textContent = "Signed in as " + username + ".";
  await listPatches();
}

account.addEventListener("submit", async event => {
  event.preventDefault();
  const { username, password } = Object.fromEntries(new FormData(account));
  for (const button of account.querySelectorAll("button")) button.disabled = true;
  try {
    if (event.submitter.value === "register") await api("/api/accounts", "POST", { username, password });
    await api("/login", "POST", new URLSearchParams({ username, password }));
    account.reset();
    await start();
  } catch (error) {
    report(error);
  } finally {
    for (const button of account.querySelectorAll("button")) button.disabled = false;
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const draft = {
    name: form.elements.name.value,
    actions: [...actions.children].map(row => {
      const values = Object.fromEntries([...row.querySelectorAll("input, select")]
        .filter(field => field.name && !field.disabled).map(field => [field.name, field.value.trim()]));
      const { targetSelector, targetLabel, ...action } = values;
      return { ...action, target: { selector: targetSelector, label: targetLabel } };
    }),
  };
  event.submitter.disabled = true;
  try {
    let siteId = form.elements.siteId.value;
    if (siteId === custom && !currentId) {
      const url = new URL(form.elements.siteOrigin.value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new Error("Enter an HTTP or HTTPS website URL without sign-in details.");
      }
      siteId = url.origin;
    }
    const published = currentId
      ? await api("/api/patches/" + currentId + "/versions", "POST", draft)
      : await api("/api/patches", "POST", { ...draft, siteId });
    await listPatches();
    await choosePatch(published.id);
    notice.textContent = "Published version " + published.version + ". Open the website and select Sync patches in the extension.";
  } catch (error) {
    report(error);
  } finally {
    event.submitter.disabled = false;
  }
});

$("#new").onclick = newPatch;
$("#add-action").onclick = () => addAction();
form.elements.siteId.onchange = () => {
  updateSiteOrigin();
  for (const row of actions.children) {
    setChoices(row);
    row.querySelector("[data-demo-target]").dispatchEvent(new Event("change"));
    row.querySelector("[data-destination]").dispatchEvent(new Event("change"));
  }
};
form.addEventListener("invalid", event => {
  const advanced = event.target.closest("details");
  if (advanced) advanced.open = true;
}, true);
$("#load-version").onclick = () => loadDraft(versions.find(version => version.version === Number(history.value)));
$("#activate-version").onclick = async event => {
  const version = history.value;
  const id = currentId;
  event.currentTarget.disabled = true;
  try {
    await api("/api/patches/" + id + "/active/" + version, "PUT");
    await listPatches();
    await choosePatch(id);
    notice.textContent = "Version " + version + " is active. Sync patches in the extension to use it.";
  } catch (error) {
    report(error);
  } finally {
    $("#activate-version").disabled = false;
  }
};
$("#logout").onclick = () => api("/logout", "POST").then(start).catch(report);
start().catch(report);
