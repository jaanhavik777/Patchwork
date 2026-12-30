// Injected into the selected tab's isolated extension world.
export function openPicker(site, selector, visualTags, appearance, customFields, typographyKeys, presets, workflow, semanticTags) {
  if (location.origin !== site.origin || !location.pathname.startsWith(site.pathPrefix)) return false;
  const pagePath = location.pathname;
  const runtime = (globalThis.browser ?? globalThis.chrome).runtime;
  const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, "0")).join("");
  const editorSession = secret();
  const selectable = site.custom ? `:is(${visualTags}):is([id],[data-testid],[aria-label],[class],[role]),${semanticTags}` : selector;
  globalThis.patchworkPicker?.();
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const previousFocus = document.activeElement;
  const host = document.createElement("div");
  host.dataset.patchworkEditor = "";
  const shadow = host.attachShadow({ mode: "closed" });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .outline { position: fixed; border: 2px solid #6252d7; border-radius: 6px; background: #7364ff13; }
    .outline[data-destination] { border-style: dashed; }
    .panel { pointer-events: auto; position: fixed; right: 16px; bottom: 16px; width: min(320px, calc(100vw - 32px));
      max-height: calc(100vh - 32px); overflow: auto; padding: 16px; border: 1px solid #d4cee9; border-radius: 12px;
      background: #fcf8f0; color: #28243a; box-shadow: 0 10px 36px #22195135; font: 14px/1.45 system-ui, sans-serif; }
    h2 { font-size: 21px; margin: 0 0 8px; color: #30247f; }
    p { margin: 8px 0; }
    label { display: block; font-weight: 650; margin: 10px 0; }
    .input-caption { font-weight: 650; margin-bottom: 2px; }
    select, input, button { color: inherit; font: inherit; }
    select, input { display: block; width: 100%; padding: 7px; border: 1px solid #b3aacb; border-radius: 6px; background: white; }
    input[type=checkbox] { display: inline-block; width: auto; margin: 0 6px 0 0; }
    iframe { display: block; width: 100%; height: 39px; border: 0; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button { padding: 6px 10px; border: 1px solid #b7acd8; border-radius: 6px; background: white; cursor: pointer; }
    button.primary { color: white; background: #3930ac; border-color: #3930ac; }
    :focus-visible { outline: 2px solid #3930ac; outline-offset: 2px; }
    [role=status] { color: #584769; }
  `);
  shadow.adoptedStyleSheets = [css];

  function node(tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  }
  function labeled(label, field) {
    const element = node("label", label);
    element.append(field);
    return element;
  }
  function button(text, type = "button") {
    const element = node("button", text);
    element.type = type;
    return element;
  }

  const outline = node("div");
  outline.className = "outline";
  outline.hidden = true;
  const panel = node("section");
  panel.className = "panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "patchwork-picker-title");
  const title = node("h2", "Edit on page");
  title.id = "patchwork-picker-title";
  const instructions = node("p", "Click a highlighted section or choose it from the list.");
  const choose = node("select");
  const sectionField = labeled("Page section", choose);
  const sectionSearch = node("input");
  sectionSearch.type = "search";
  sectionSearch.autocomplete = "off";
  const searchField = labeled("Find a section", sectionSearch);
  searchField.hidden = !site.custom;
  const sectionResults = node("p");
  sectionResults.setAttribute("role", "status");
  sectionResults.hidden = true;
  const form = node("form");
  form.hidden = true;
  const actionType = node("select");
  const choices = [
    ["change-text", "Rename heading"],
    ["hide", "Hide section"],
    ["style", "Change appearance"],
    ["move", "Move section"],
    [site.custom ? "add-site-shortcut" : "add-shortcut", "Add a shortcut"],
  ];
  if (site.custom) {
    choices.push(["typography", "Font, size and colors"],
      ...Object.entries(customFields).map(([type, field]) => [type, field.label]));
  }
  actionType.replaceChildren(...choices.map(([value, name]) => new Option(name, value)));
  const scope = node("select");
  scope.replaceChildren(new Option("This page only", "page"), new Option("Entire site", "site"));
  const fields = node("div");
  const actionControls = node("div");
  const buttons = node("div");
  buttons.className = "buttons";
  const save = button("Save change");
  save.className = "primary";
  const preview = button("Preview on page");
  const cancel = button("Cancel");
  const addToGroup = button(workflow ? "Use this target" : "Add to group");
  const groupSummary = node("p");
  const groupButtons = node("div");
  groupButtons.className = "buttons";
  const groupPreview = button("Preview group");
  const groupSave = button(workflow?.type === "repair" ? "Save repair" : "Save group");
  groupSave.className = "primary";
  const removeLast = button("Remove last change");
  groupButtons.append(groupPreview, groupSave, removeLast);
  const scopeField = labeled("Apply to", scope);
  const status = node("p");
  status.setAttribute("role", "status");
  status.hidden = true;
  buttons.append(preview, save);
  if (site.custom) buttons.append(addToGroup);
  actionControls.append(labeled("What should change?", actionType), fields);
  form.append(actionControls, buttons);
  panel.append(title, instructions, searchField, sectionResults, sectionField, form, scopeField, groupSummary, groupButtons, status, cancel);
  shadow.append(outline, panel);
  document.documentElement.append(host);

  let selected;
  let hovered;
  let available = [];
  let saving = false;
  let previewActive = false;
  let groupPreviewActive = false;
  let textField;
  let shortcutField;
  let presetField;
  let savePreset;
  let moveOptions = [];
  let moveDestination;
  const group = [];
  const targetText = (element, attribute) => {
    const node = attribute === "heading-text" ? element.querySelector(":scope > :is(h1,h2,h3,h4,h5,h6)") : element;
    return node?.textContent.trim().replace(/\s+/g, " ");
  };
  const matching = target => [...document.querySelectorAll(target.selector)]
    .filter(element => target.attribute?.endsWith("-text") ? targetText(element, target.attribute) === target.label :
      target.attribute === "tag" ? element.localName === target.label :
      target.attribute === "class" ? element.classList.contains(target.label) :
        element.getAttribute(target.attribute ?? "aria-label")?.trim() === target.label);
  const headings = "h1,h2,h3,h4,h5,h6";
  const directHeadings = headings.split(",").map(tag => ":scope > " + tag).join(", ");
  let selectedTarget;
  let headingSelector;
  const destination = site.id === "workspace" ? ["projects", "Projects"] : ["account-settings", "Account settings"];

  function possibleTargets(element) {
    const attributes = site.custom ? ["id", "data-testid", "aria-label", "role"] : ["aria-label"];
    const targets = attributes.flatMap(attribute => {
      const label = element.getAttribute(attribute)?.trim();
      if (!label) return [];
      return [site.custom ? { selector: element.localName + "[" + attribute + "]", label, attribute } : { selector, label }];
    });
    if (site.custom) {
      const tag = element.localName;
      if (semanticTags.split(",").includes(tag)) targets.push({ selector: tag, label: tag, attribute: "tag" });
      for (const token of element.classList) {
        if (/^[\w-]+$/.test(token)) targets.push({ selector: tag + "[class]", label: token, attribute: "class" });
      }
      const attribute = /^(h[1-6]|p|span)$/.test(tag) ? "visible-text" : "heading-text";
      const label = targetText(element, attribute);
      if (label && label.length <= 160) targets.push({ selector: tag, label, attribute });
    }
    return targets;
  }

  function findTarget(element) {
    return possibleTargets(element).find(target => target.label.length <= 160 && matching(target).length === 1);
  }

  function closestTarget(element) {
    let candidate = element.closest(selectable);
    const nearest = candidate;
    if (!site.custom) return nearest;
    let semantic;
    while (candidate) {
      const target = findTarget(candidate);
      if (target && target.attribute !== "tag" && !target.attribute?.endsWith("-text")) return candidate;
      if (target && !semantic) semantic = candidate;
      candidate = candidate.parentElement?.closest(selectable);
    }
    return semantic ?? nearest;
  }

  function describe(element, target) {
    return (element.getAttribute("aria-label")?.trim() ||
      (element.matches(headings + ",p,span") ? element.textContent.trim() : element.querySelector(directHeadings)?.textContent.trim()) ||
      target?.label || element.localName).slice(0, 100);
  }

  function headingOf(element) {
    if (!site.custom) return ":scope > h2";
    const candidates = element.matches(headings + ",p,span") ? [element] : [...element.querySelectorAll(directHeadings)];
    if (candidates.length !== 1 || candidates[0].childNodes.length !== 1 ||
        candidates[0].firstChild.nodeType !== Node.TEXT_NODE) return;
    return candidates[0] === element ? ":self" : ":scope > " + candidates[0].localName;
  }

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function refreshControls() {
    const unavailable = Boolean(moveDestination && !moveOptions.length);
    const ready = workflow ? group.length === workflow.actions.length : group.length >= 2;
    actionControls.inert = saving || previewActive;
    sectionField.inert = saving || previewActive || (workflow && ready);
    searchField.inert = sectionField.inert;
    scopeField.inert = saving || previewActive;
    scopeField.hidden = !site.custom || workflow?.type === "repair" || (!selected && !group.length);
    save.disabled = saving || unavailable;
    preview.disabled = saving || unavailable;
    preview.hidden = save.hidden = Boolean(workflow || groupPreviewActive);
    addToGroup.hidden = group.length >= 12 || Boolean(workflow && ready);
    addToGroup.disabled = saving || previewActive || unavailable;
    groupSummary.hidden = !group.length;
    groupSummary.textContent = group.length + (group.length === 1 ? " change in group" : " changes in group");
    groupButtons.hidden = !group.length;
    groupSave.hidden = groupPreview.hidden = !ready;
    groupSave.disabled = groupPreview.disabled = saving || (previewActive && !groupPreviewActive);
    removeLast.disabled = saving || previewActive;
    removeLast.textContent = workflow ? "Undo last target" : "Remove last change";
    groupPreview.textContent = groupPreviewActive ? "Revert preview" : "Preview group";
    preview.textContent = previewActive ? "Revert preview" : "Preview on page";
    cancel.disabled = saving;
  }

  function close() {
    textField?.close();
    shortcutField?.close();
    presetField?.close();
    listeners.abort();
    host.remove();
    delete globalThis.patchworkPicker;
    delete globalThis.patchworkEditorSession;
    delete globalThis.patchworkPreviewOpen;
    delete globalThis.patchworkPreviewEnded;
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  }
  globalThis.patchworkPicker = close;
  globalThis.patchworkEditorSession = editorSession;
  globalThis.patchworkPreviewOpen = () => host.isConnected;
  globalThis.patchworkPreviewEnded = message => {
    if (!previewActive) return;
    previewActive = false;
    groupPreviewActive = false;
    refreshControls();
    showStatus(message);
  };
  window.addEventListener("pagehide", () => {
    globalThis.patchworkDropPreview?.();
    close();
  }, options);

  function mark(element, destination = false) {
    if (!element?.isConnected || !element.getClientRects().length) {
      outline.hidden = true;
      return;
    }
    const { left, top, width, height } = element.getBoundingClientRect();
    Object.assign(outline.style, { left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
    outline.toggleAttribute("data-destination", destination);
    outline.hidden = false;
  }

  function renderMoveFields() {
    const position = node("select");
    position.name = "position";
    position.replaceChildren(new Option("Before", "before"), new Option("After", "after"));
    moveDestination = node("select");
    moveDestination.name = "destination";
    moveDestination.required = true;
    moveOptions = [...(selected.parentElement?.children ?? [])]
      .filter(element => element !== selected && element.matches(selectable) && element.getClientRects().length)
      .flatMap(element => {
        const target = findTarget(element);
        return target ? [{ element, target, label: describe(element, target) }] : [];
      });
    moveDestination.replaceChildren(new Option("Choose a section", ""), ...moveOptions.map(({ label }, index) =>
      new Option(label, String(index))));
    const hint = node("p", moveOptions.length
      ? "Click a nearby section or choose one from the list."
      : "There are no other editable sections in this group.");
    function updateDestination() {
      const anchor = moveDestination.value === "" ? null : moveOptions[Number(moveDestination.value)];
      hint.textContent = anchor
        ? `${title.textContent} will move ${position.value} ${anchor.label}.`
        : "Click a nearby section or choose one from the list.";
      mark(anchor?.element ?? selected, Boolean(anchor));
    }
    moveDestination.addEventListener("change", updateDestination);
    position.addEventListener("change", updateDestination);
    fields.append(labeled("Place it", position), labeled("Next to", moveDestination), hint);
  }

  function renderFields() {
    textField?.close();
    textField = undefined;
    shortcutField?.close();
    shortcutField = undefined;
    presetField?.close();
    presetField = undefined;
    savePreset = undefined;
    fields.replaceChildren();
    moveDestination = undefined;
    moveOptions = [];
    mark(selected);
    const original = workflow?.actions[group.length];
    if (workflow) {
      if (original?.type === "move") {
        renderMoveFields();
        const position = fields.querySelector('[name="position"]');
        position.value = original.position;
        position.disabled = true;
      }
    } else if (actionType.value === "change-text") {
      const text = headingSelector === ":self" ? selected : selected.querySelector(headingSelector);
      textField = renderPrivateInput("New heading", text?.textContent.trim() ?? "", 500);
    } else if (actionType.value === "style") {
      const field = node("select");
      field.name = "preset";
      field.replaceChildren(...Object.entries(appearance).map(([value, [label]]) => new Option(label, value)));
      fields.append(labeled("Appearance", field));
    } else if (actionType.value === "move") {
      renderMoveFields();
    } else if (actionType.value === "add-shortcut") {
      textField = renderPrivateInput("Shortcut label", "Open " + destination[1].toLowerCase(), 160);
      fields.append(node("p", "Jumps to " + destination[1] + "."));
    } else if (actionType.value === "add-site-shortcut") {
      textField = renderPrivateInput("Shortcut label", "", 160);
      shortcutField = renderPrivateInput("Destination URL or path", "", 2048);
      fields.append(node("p", "Enter a path like /help or a full URL like https://example.com."));
    } else if (actionType.value === "typography") {
      renderTypography();
    } else if (Object.hasOwn(customFields, actionType.value)) {
      appendStyleField(actionType.value, "customValue");
    } else {
      fields.append(node("p", "You can show this section again by turning off the change in Patchwork."));
    }
    refreshControls();
  }

  function appendStyleField(type, name) {
    const config = customFields[type];
    const field = node(config.choices ? "select" : "input");
    if (config.choices) {
      field.replaceChildren(...Object.entries(config.choices).map(([value, [label]]) => new Option(label, value)));
    } else field.type = config.input;
    field.name = name;
    field.value = config.initial;
    field.required = true;
    if (config.input === "number") {
      field.min = config.min;
      field.max = config.max;
      field.step = 1;
    }
    fields.append(labeled(config.label, field));
    return field;
  }

  function renderTypography() {
    const reuse = node("select");
    reuse.append(new Option("Choose a preset", ""), ...presets.map(item => new Option(item.name, item.id)));
    if (presets.length) fields.append(labeled("Typography preset", reuse));
    const controls = typographyKeys.map(type => [type, appendStyleField(type, type)]);
    reuse.addEventListener("change", () => {
      const preset = presets.find(item => item.id === reuse.value);
      if (!preset) return;
      for (const [type, field] of controls) field.value = preset.values[type];
    });
    for (const [, field] of controls) field.addEventListener("change", () => { reuse.value = ""; });
    savePreset = node("input");
    savePreset.type = "checkbox";
    const label = labeled("Save as a reusable preset", savePreset);
    label.prepend(savePreset);
    const nameFields = node("div");
    fields.append(label, nameFields);
    savePreset.addEventListener("change", () => {
      presetField?.close();
      presetField = undefined;
      nameFields.replaceChildren();
      if (savePreset.checked) presetField = renderPrivateInput("Preset name", "", 60, nameFields);
    });
  }

  function renderPrivateInput(label, initial, maxLength, container = fields) {
    const frame = node("iframe");
    frame.title = label;
    frame.referrerPolicy = "no-referrer";
    const token = secret();
    const url = new URL(runtime.getURL("editor-input.html"));
    url.hash = token;
    const dynamicOrigin = url.protocol + "//" + url.host;
    const base = new URL(runtime.getURL(""));
    const extensionOrigin = base.protocol + "//" + base.host;
    const stableChromeOrigin = "chrome-extension://" + runtime.id;
    const { port1, port2 } = new MessageChannel();
    let ready = false;
    let dialogValue;
    let receive;
    let timer;
    const fallback = button("Enter text in a dialog");
    fallback.hidden = true;
    const fallbackStatus = node("p");
    fallbackStatus.setAttribute("role", "status");
    fallbackStatus.hidden = true;
    const checkReady = setTimeout(() => {
      if (ready) return;
      frame.hidden = true;
      fallback.hidden = false;
      fallbackStatus.hidden = false;
      fallbackStatus.textContent = "Use the browser dialog to enter text securely.";
    }, 1800);
    fallback.addEventListener("click", event => {
      if (!event.isTrusted) return;
      const value = window.prompt("Patchwork — " + label, dialogValue ?? initial.slice(0, maxLength));
      if (value === null) return;
      dialogValue = value.slice(0, maxLength);
      frame.hidden = true;
      fallback.textContent = "Change text in a dialog";
      fallbackStatus.textContent = "Text entered. Preview it or save your change.";
    });
    port1.onmessage = ({ data }) => {
      if (data?.ready) {
        ready = true;
        clearTimeout(checkReady);
        if (dialogValue === undefined) {
          frame.hidden = false;
          fallback.hidden = true;
          fallbackStatus.hidden = true;
        }
      }
      if (typeof data?.value === "string" && receive) {
        clearTimeout(timer);
        receive(data.value);
        receive = undefined;
      }
      if (data?.intent === "save" && !previewActive && form.reportValidity()) void applyChange("save-page-change");
      if (data?.intent === "cancel") void closeEditor();
    };
    function connect(event) {
      if (!event.isTrusted || event.source !== frame.contentWindow || event.data?.patchworkInput !== "ready" ||
          ![dynamicOrigin, extensionOrigin, stableChromeOrigin].includes(event.origin)) return;
      window.removeEventListener("message", connect);
      frame.contentWindow.postMessage({ token, initial, label, maxLength }, event.origin, [port2]);
    }
    window.addEventListener("message", connect);
    frame.src = url.href;
    const controller = {
      read() {
        if (dialogValue !== undefined) return Promise.resolve(dialogValue);
        if (!ready) return Promise.resolve(null);
        return new Promise(resolve => {
          receive = resolve;
          timer = setTimeout(() => { receive = undefined; resolve(null); }, 1000);
          port1.postMessage("read");
        });
      },
      close() {
        window.removeEventListener("message", connect);
        clearTimeout(checkReady);
        clearTimeout(timer);
        receive?.(null);
        port1.close();
      },
    };
    const caption = node("p", label);
    caption.className = "input-caption";
    container.append(caption, frame, fallback, fallbackStatus);
    return controller;
  }

  function pick(element) {
    if (saving || previewActive || !element || (workflow && group.length >= workflow.actions.length)) return;
    const target = findTarget(element);
    if (!target) {
      selected = undefined;
      moveDestination = undefined;
      moveOptions = [];
      choose.value = "";
      title.textContent = "Edit on page";
      instructions.hidden = false;
      form.hidden = true;
      showStatus("Patchwork needs one uniquely named section. Choose a different section.");
      return;
    }
    selected = element;
    selectedTarget = target;
    const label = describe(element, target);
    headingSelector = target.attribute?.endsWith("-text") ? undefined : headingOf(element);
    if (workflow) {
      actionType.value = workflow.actions[group.length].type;
      actionType.disabled = true;
    }
    actionType.options[0].disabled = !headingSelector;
    if (!workflow && actionType.value === "change-text" && !headingSelector) actionType.value = "hide";
    const index = available.indexOf(element);
    if (index === -1) {
      available.push(element);
      sectionOptions.push(new Option(label, String(available.length - 1)));
    }
    filterSections();
    choose.value = String(available.indexOf(element));
    mark(element);
    title.textContent = label;
    instructions.hidden = true;
    form.hidden = false;
    showStatus("");
    renderFields();
    actionType.focus();
  }

  available = [...document.querySelectorAll(selectable)];
  const targetKey = target => JSON.stringify([target.selector, target.label]);
  const counts = new Map();
  const choicesByElement = available.map(element => possibleTargets(element));
  for (const targets of choicesByElement) {
    for (const target of targets) {
      const key = targetKey(target);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const sectionOptions = available.map((element, index) => {
    const target = choicesByElement[index].find(candidate =>
      candidate.label.length <= 160 && counts.get(targetKey(candidate)) === 1);
    const label = describe(element, target);
    const fallback = target?.attribute === "tag" || target?.attribute?.endsWith("-text");
    const option = new Option(fallback ? label + " (" + element.localName + ")" : label, String(index));
    option.disabled = !target;
    return option;
  });
  function filterSections() {
    const query = sectionSearch.value.trim().toLowerCase();
    const selectedIndex = available.indexOf(selected);
    const matches = sectionOptions.filter(option => !query ||
      (!option.disabled && option.textContent.toLowerCase().includes(query)));
    const count = matches.length;
    const current = sectionOptions[selectedIndex];
    if (current && !matches.includes(current)) matches.unshift(current);
    choose.replaceChildren(new Option("Choose a section", ""), ...matches);
    choose.value = selectedIndex === -1 ? "" : String(selectedIndex);
    sectionResults.hidden = !query;
    sectionResults.textContent = count ? `${count} matching ${count === 1 ? "section" : "sections"}` : "No matching sections.";
  }
  filterSections();
  sectionSearch.addEventListener("input", filterSections);
  sectionSearch.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const options = [...choose.options].filter(option => option.value && !option.disabled &&
      option.textContent.toLowerCase().includes(sectionSearch.value.trim().toLowerCase()));
    if (options.length === 1) pick(available[Number(options[0].value)]);
    else choose.focus();
  });
  if (!sectionOptions.some(option => !option.disabled)) showStatus("There are no editable sections on this page.");
  choose.addEventListener("change", () => {
    if (choose.value !== "") pick(available[Number(choose.value)]);
    else if (selected) choose.value = String(available.indexOf(selected));
  });
  actionType.addEventListener("change", renderFields);
  cancel.addEventListener("click", closeEditor);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !saving) {
      event.preventDefault();
      event.stopPropagation();
      void closeEditor();
    }
  }, { ...options, capture: true });
  document.addEventListener("pointermove", event => {
    if (previewActive) return;
    if (moveDestination) {
      const anchor = moveOptions.find(({ element }) => element.contains(event.target));
      mark(anchor?.element ?? selected, Boolean(anchor));
      return;
    }
    if (selected) return;
    hovered = event.target instanceof Element ? closestTarget(event.target) : null;
    mark(hovered);
  }, options);
  document.addEventListener("scroll", () => mark(selected ?? hovered), { ...options, capture: true });
  window.addEventListener("resize", () => mark(selected ?? hovered), options);
  document.addEventListener("click", event => {
    if (!event.isTrusted || previewActive || saving || event.composedPath().includes(host) || !(event.target instanceof Element)) return;
    const target = closestTarget(event.target);
    if (moveDestination && !saving) {
      const index = moveOptions.findIndex(({ element }) => element.contains(event.target));
      if (index !== -1) {
        event.preventDefault();
        event.stopImmediatePropagation();
        moveDestination.value = String(index);
        moveDestination.dispatchEvent(new Event("change"));
        showStatus("");
        return;
      }
      if (target) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showStatus("Choose a destination in the same group, or change the section using the list.");
      }
      return;
    }
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pick(target);
  }, { ...options, capture: true });

  async function readAction() {
    if (!selected) return;
    const matches = matching(selectedTarget);
    if (location.pathname !== pagePath || matches.length !== 1 || matches[0] !== selected) {
      showStatus("This section changed. Select a section again.");
      return;
    }
    const values = Object.fromEntries(new FormData(form));
    const action = { type: actionType.value, target: selectedTarget };
    if (workflow && action.type === "change-text") {
      if (!headingSelector) {
        showStatus("Choose a section with one plain-text heading.");
        return;
      }
      action.selector = headingSelector;
    } else if (!workflow && (action.type === "change-text" || action.type.endsWith("shortcut"))) {
      const value = await textField?.read();
      if (value == null) {
        showStatus("The protected text field could not load. You can still hide, move, or style this section.");
        return;
      }
      if (!value.trim()) {
        showStatus("Enter text before previewing or saving.");
        return;
      }
      if (action.type === "change-text") Object.assign(action, { selector: headingSelector, text: value.trim() });
      else if (action.type === "add-shortcut") Object.assign(action, { fragment: destination[0], label: value.trim() });
      else {
        const path = (await shortcutField?.read())?.trim();
        if (!path || !/^(?:\/(?!\/)|https?:\/\/)/i.test(path)) {
          showStatus("Enter a path starting with one slash or a full HTTP or HTTPS URL.");
          return;
        }
        Object.assign(action, { path, label: value.trim() });
      }
    }
    if (action.type === "style") action.preset = values.preset;
    if (action.type === "typography") action.values = Object.fromEntries(typographyKeys.map(key => [key, values[key]]));
    if (Object.hasOwn(customFields, action.type)) action.value = values.customValue;
    if (action.type === "move") {
      const anchor = values.destination === "" ? null : moveOptions[Number(values.destination)];
      const candidates = anchor ? matching(anchor.target) : [];
      if (candidates.length !== 1 || candidates[0] !== anchor.element || anchor.element.parentElement !== selected.parentElement) {
        showStatus("The destination changed. Choose another section.");
        return;
      }
      Object.assign(action, { position: values.position, anchor: anchor.target });
    }
    return action;
  }

  function chooseNext() {
    selected = undefined;
    moveDestination = undefined;
    moveOptions = [];
    textField?.close();
    shortcutField?.close();
    presetField?.close();
    choose.value = "";
    sectionSearch.value = "";
    filterSections();
    form.hidden = true;
    instructions.hidden = false;
    title.textContent = workflow?.name ?? "Edit on page";
    const next = workflow?.actions[group.length];
    const nextType = choices.find(([type]) => type === next?.type)?.[1] ?? next?.type;
    instructions.textContent = workflow ?
      next ? `Choose target ${group.length + 1} of ${workflow.actions.length} for ${nextType.toLowerCase()}.` : "All targets selected. Preview or save your changes." :
      "Choose another section to add a change, or save your group.";
    mark();
    refreshControls();
  }

  addToGroup.addEventListener("click", async event => {
    if (!event.isTrusted || saving || !form.reportValidity()) return;
    saving = true;
    try {
      const action = await readAction();
      if (!action) return;
      group.push(action);
      showStatus("");
      chooseNext();
    } finally {
      saving = false;
      refreshControls();
    }
  });
  removeLast.addEventListener("click", () => {
    group.pop();
    chooseNext();
  });

  async function applyChange(type, grouped = false) {
    if (saving) return;
    saving = true;
    refreshControls();
    try {
      const action = grouped ? undefined : await readAction();
      if (!grouped && !action) return;
      let presetName;
      if (!grouped && type === "save-page-change" && savePreset?.checked) {
        presetName = (await presetField?.read())?.trim();
        if (!presetName) {
          showStatus("Enter a name for the typography preset.");
          return;
        }
        if (presets.some(item => item.name.toLowerCase() === presetName.toLowerCase())) {
          showStatus("A preset with that name already exists. Use a different name.");
          return;
        }
      }
      const result = await runtime.sendMessage({ type, action, actions: grouped ? group : undefined, pagePath, editorSession,
        siteWide: scope.value === "site", label: title.textContent, presetName,
        workflow: workflow ? { type: workflow.type, siteId: workflow.siteId, id: workflow.id, revision: workflow.revision } : undefined });
      if (result?.saved) {
        close();
        return;
      }
      previewActive = result?.previewed === true;
      groupPreviewActive = grouped && previewActive;
      showStatus(previewActive ? "Preview only. Save to keep this change." :
        result?.message ?? "Patchwork could not update the page.");
    } catch {
      showStatus("Patchwork could not update the page. Reload and try again.");
    } finally {
      saving = false;
      refreshControls();
    }
  }

  async function revertPreview() {
    saving = true;
    refreshControls();
    try {
      const result = await runtime.sendMessage({ type: "clear-page-preview", editorSession });
      if (!result?.cleared) {
        showStatus(result?.message ?? "Reload the page to end the preview.");
        return false;
      }
      previewActive = false;
      groupPreviewActive = false;
      showStatus("Preview reverted.");
      return true;
    } catch {
      showStatus("Reload the page to end the preview.");
      return false;
    } finally {
      saving = false;
      refreshControls();
    }
  }

  async function closeEditor() {
    if (saving || (previewActive && !await revertPreview())) return;
    close();
  }

  preview.addEventListener("click", event => {
    if (!event.isTrusted) return;
    if (previewActive) void revertPreview();
    else if (form.reportValidity()) void applyChange("preview-page-change");
  });
  function saveDraft(event) {
    event.preventDefault();
    if (event.isTrusted && form.reportValidity()) void applyChange("save-page-change");
  }
  save.addEventListener("click", saveDraft);
  groupPreview.addEventListener("click", event => {
    if (!event.isTrusted) return;
    if (previewActive) void revertPreview();
    else void applyChange("preview-page-change", true);
  });
  groupSave.addEventListener("click", event => { if (event.isTrusted) void applyChange("save-page-change", true); });
  form.addEventListener("submit", event => event.preventDefault());
  if (workflow) chooseNext();
  else refreshControls();
  choose.focus();
  return true;
}
