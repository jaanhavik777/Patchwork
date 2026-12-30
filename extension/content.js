// The browser runs this function in the main frame's isolated extension world.
export function reconcile(site, appearance, customFields, installed, candidateId = null, preview = null) {
  if (location.origin !== site.origin || (preview?.editorSession && preview.editorSession !== globalThis.patchworkEditorSession)) return [];
  const state = globalThis.patchworkPage ??= { records: new Map() };
  state.observer?.disconnect();

  function undo(id) {
    const records = state.records.get(id);
    if (!records) return;
    for (const record of records.toReversed()) record.undo();
    state.records.delete(id);
  }

  const runtime = (globalThis.browser ?? globalThis.chrome).runtime;
  if (preview?.revoke || !location.pathname.startsWith(site.pathPrefix)) {
    for (const id of [...state.records.keys()].reverse()) undo(id);
    state.preview = undefined;
    delete globalThis.patchworkDropPreview;
    if (preview?.revoke) {
      globalThis.patchworkPicker?.();
      if (state.onAccessRemoved) runtime.onMessage.removeListener(state.onAccessRemoved);
      delete state.onAccessRemoved;
      state.accessCheck?.abort();
      delete state.accessCheck;
    }
    else globalThis.patchworkPreviewEnded?.("The page changed. Open the editor again.");
    return [];
  }
  if (!state.onAccessRemoved) {
    const checkAccess = () => runtime.sendMessage({ type: "page-changed" }).then(result => {
      if (result?.revoked) reconcile(site, appearance, customFields, [], null, { revoke: true });
    }).catch(() => {});
    state.onAccessRemoved = (request, sender, respond) => {
      if (sender.id !== runtime.id || request.type !== "site-access-removed" || !request.hosts.includes(site.host)) return;
      reconcile(site, appearance, customFields, [], null, { revoke: true });
      respond(true);
    };
    runtime.onMessage.addListener(state.onAccessRemoved);
    state.accessCheck = new AbortController();
    window.addEventListener("focus", checkAccess, { signal: state.accessCheck.signal });
    state.recheckPage = checkAccess;
  }
  const removedPreview = Boolean(preview?.discardId && preview.discardId === state.preview?.patch.id);
  if (state.preview && (preview === false || preview?.reset || preview?.patch || removedPreview || candidateId || state.preview.path !== location.pathname ||
      !globalThis.patchworkPreviewOpen?.())) {
    undo(state.preview.patch.id);
    state.preview = undefined;
    if (removedPreview) globalThis.patchworkPreviewEnded?.("The saved edit changed. Preview your draft again to try it.");
    else if (preview === null && !candidateId) globalThis.patchworkPreviewEnded?.("The preview ended because the page changed.");
  }
  if (preview?.patch && preview.path === location.pathname && globalThis.patchworkPreviewOpen?.()) state.preview = preview;
  const draft = state.preview?.patch;
  if (!draft) delete globalThis.patchworkDropPreview;
  const path = location.pathname;
  const matchesRule = rule => rule.endsWith("*") ? path.startsWith(rule.slice(0, -1)) : path === rule;
  let patches = installed.filter(patch => (!patch.pagePath || patch.pagePath === path) &&
    (!patch.urlRules?.include || matchesRule(patch.urlRules.include)) &&
    (!patch.urlRules?.exclude || !matchesRule(patch.urlRules.exclude)));
  const replaced = draft && patches.find(patch => patch.id === draft.id);
  if (draft) {
    patches = replaced ? patches.map(patch => patch.id === draft.id ? draft : patch) : [...patches, draft];
    candidateId = draft.id;
  }
  const currentIds = new Set(patches.filter(patch => patch.enabled && !patch.problem).map(patch => patch.id));
  for (const id of state.records.keys()) {
    if (!currentIds.has(id)) undo(id);
  }

  function matching(target) {
    return [...document.querySelectorAll(target.selector)]
      .filter(element => {
        if (target.attribute?.endsWith("-text")) {
          const node = target.attribute === "heading-text" ?
            element.querySelector(":scope > :is(h1,h2,h3,h4,h5,h6)") : element;
          return node?.textContent.trim().replace(/\s+/g, " ") === target.label;
        }
        return target.attribute === "tag" ? element.localName === target.label :
        target.attribute === "class" ? element.classList.contains(target.label) :
          element.getAttribute(target.attribute ?? "aria-label")?.trim() === target.label;
      });
  }

  function stylesFor(action) {
    if (action.type === "style") return [appearance[action.preset].slice(1)];
    const values = action.type === "typography" || action.type === "site-typography" ? action.values :
      Object.hasOwn(customFields, action.type) ? { [action.type]: action.value } : {};
    return Object.entries(values).map(([type, value]) => {
      const field = customFields[type];
      return [field.property, type === "font-size" ? value + "px" : field.choices?.[value]?.[1] ?? value];
    });
  }

  const sectionOverrides = {
    "font-family": "--patchwork-section-font-family",
    "font-size": "--patchwork-section-font-size",
    color: "--patchwork-section-text-color",
  };

  function plan(action) {
    if (action.type === "site-typography") {
      return { action, element: document.documentElement };
    }
    const matches = matching(action.target);
    if (matches.length !== 1) {
      return { problem: matches.length ? `${matches.length} targets matched.` : "No target matched." };
    }
    const [element] = matches;
    if (action.type === "move") {
      const anchors = matching(action.anchor);
      if (anchors.length !== 1) {
        return { problem: anchors.length ? "More than one destination matched." : "The destination is missing." };
      }
      const [anchor] = anchors;
      const parent = element.parentElement;
      if (!parent || anchor.parentElement !== parent || anchor === element) {
        return { problem: "The section and destination must be in the same group." };
      }
      if (typeof parent.moveBefore !== "function") return { problem: "Moving sections requires a newer browser version." };
      return { action, element, anchor, parent };
    }
    if (action.type === "change-text") {
      const children = action.selector === ":self" ? [element] : element.querySelectorAll(action.selector);
      if (children.length !== 1 || !children[0].matches("h1,h2,h3,h4,h5,h6,p,span") ||
          children[0].childNodes.length !== 1 || children[0].firstChild.nodeType !== Node.TEXT_NODE) {
        return { problem: "Expected one plain-text element." };
      }
      return { action, element: children[0].firstChild };
    }
    if (action.type === "add-shortcut" &&
        (!element.parentElement || document.querySelectorAll("#" + CSS.escape(action.fragment)).length !== 1)) {
      return { problem: "Expected one shortcut destination and an attached anchor." };
    }
    if (action.type === "add-site-shortcut" && !element.parentElement) return { problem: "The shortcut needs an attached section." };
    return { action, element };
  }

  function move({ action, element, anchor, parent }) {
    const current = () => element.parentElement === parent && anchor.parentElement === parent &&
      (action.position === "before" ? element.nextElementSibling === anchor : anchor.nextElementSibling === element);
    if (current()) return { element, moveParent: parent, current, undo() {} };

    const previous = element.previousSibling;
    const next = element.nextSibling;
    const marker = document.createComment("Patchwork original position");
    element.before(marker);
    const record = {
      element,
      moveParent: parent,
      current,
      undo() {
        try {
          if (element.parentElement !== parent) return;
          if (marker.parentNode === parent) {
            if (marker.nextSibling !== element) parent.moveBefore(element, marker.nextSibling);
          } else if (next?.parentNode === parent) {
            parent.moveBefore(element, next);
          } else if (previous?.parentNode === parent && previous.nextSibling !== element) {
            parent.moveBefore(element, previous.nextSibling);
          }
        } finally {
          marker.remove();
        }
      },
    };
    try {
      parent.moveBefore(element, action.position === "before" ? anchor : anchor.nextSibling);
      return record;
    } catch (error) {
      record.undo();
      throw error;
    }
  }

  function commit(step) {
    const { action, element } = step;
    if (action.type === "site-typography") {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        html, html body {}
        html body :where(main, article, section, p, li, blockquote, dd, dt, td, th, figcaption) {}
        html body :where(h1, h2, h3, h4, h5, h6) {}
      `);
      const [base, text, heading] = sheet.cssRules;
      for (const [property, value] of stylesFor(action)) {
        base.style.setProperty(property, value);
        const override = sectionOverrides[property];
        if (override) text.style.setProperty(property, `var(${override}, ${value})`);
        if (property === "font-family" || property === "color") {
          heading.style.setProperty(property, `var(${override}, ${value})`);
        }
      }
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return {
        element,
        current: () => document.adoptedStyleSheets.includes(sheet),
        undo: () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet); },
      };
    }
    if (action.type === "move") return move(step);
    if (action.type === "add-shortcut" || action.type === "add-site-shortcut") {
      const link = document.createElement("a");
      const href = action.type === "add-site-shortcut" ?
        new URL(action.path, site.origin).href : "#" + action.fragment;
      link.textContent = action.label;
      link.href = href;
      element.after(link);
      return {
        element,
        current: () => link.parentNode === element.parentNode && link.isConnected &&
          link.getAttribute("href") === href && link.textContent === action.label,
        undo: () => link.remove(),
      };
    }
    const styles = stylesFor(action);
    if (styles.length) {
      const hadStyle = element.hasAttribute("style");
      const declarations = styles.flatMap(([property, value]) => sectionOverrides[property] ?
        [[property, value], [sectionOverrides[property], value]] : [[property, value]]);
      const properties = declarations.map(([property, value]) => {
        const original = element.style.getPropertyValue(property);
        const priority = element.style.getPropertyPriority(property);
        element.style.setProperty(property, value);
        const applied = element.style.getPropertyValue(property);
        const current = () => element.style.getPropertyValue(property) === applied && !element.style.getPropertyPriority(property);
        return { property, original, priority, current };
      });
      return {
        element,
        current: () => properties.every(item => item.current()),
        undo() {
          for (const { property, original, priority, current } of properties) {
            if (current()) element.style.setProperty(property, original, priority);
          }
          if (!hadStyle && !element.style.length) element.removeAttribute("style");
        },
      };
    }
    if (action.type === "hide") {
      const hadStyle = element.hasAttribute("style");
      const original = element.getAttribute("hidden");
      const originalDisplay = element.style.getPropertyValue("display");
      const originalPriority = element.style.getPropertyPriority("display");
      element.setAttribute("hidden", "");
      element.style.setProperty("display", "none", "important");
      return {
        element,
        current: () => element.getAttribute("hidden") === "" &&
          element.style.getPropertyValue("display") === "none" &&
          element.style.getPropertyPriority("display") === "important",
        undo() {
          if (!this.current()) return;
          if (original === null) element.removeAttribute("hidden");
          else element.setAttribute("hidden", original);
          if (originalDisplay) element.style.setProperty("display", originalDisplay, originalPriority);
          else element.style.removeProperty("display");
          if (!hadStyle && !element.style.length) element.removeAttribute("style");
        },
      };
    }
    const original = element.data;
    element.data = action.text;
    return {
      element,
      current: () => element.data === action.text,
      undo() { if (this.current()) element.data = original; },
    };
  }

  function apply(patch) {
    const steps = [];
    for (const action of patch.actions) {
      const step = plan(action);
      if (step.problem) {
        const target = patch.actions.length > 1 ? `${action.target.label} — ` : "";
        return `Incompatible. ${target}${step.problem}`;
      }
      if (step.action.type === "move" && (steps.some(other => other.action.type === "move" && other.parent === step.parent) ||
          [...state.records.entries()].some(([id, records]) => id !== patch.id && records.some(record => record.moveParent === step.parent)))) {
        return "Incompatible. Turn off the other move in this group first.";
      }
      steps.push(step);
    }

    if (patch.removable || patch.id === candidateId || patch.siteWide) {
      const overlapsStep = (first, second) => {
        if (first.element !== second.element) return false;
        if (first.action.type.endsWith("shortcut") && second.action.type.endsWith("shortcut")) {
          return (first.action.path ?? first.action.fragment) === (second.action.path ?? second.action.fragment);
        }
        const properties = new Set(stylesFor(first.action).map(([property]) => property));
        const secondStyles = stylesFor(second.action);
        return secondStyles.length ? secondStyles.some(([property]) => properties.has(property)) :
          first.action.type === second.action.type;
      };
      const overlaps = steps.some((candidate, index) =>
        steps.slice(0, index).some(step => overlapsStep(candidate, step)) ||
        patches.some(other => other.id !== patch.id && other.enabled && !other.problem && state.records.has(other.id) &&
          other.actions.some(action => !action.type.endsWith("shortcut") && overlapsStep(candidate, plan(action)))));
      if (overlaps) return "Turn off the existing patch for this change, then try again.";
    }

    const previous = state.records.get(patch.id);
    if (previous?.version === patch.version && steps.every((step, index) =>
      previous[index]?.element === step.element && previous[index].current())) {
      return patch.activeMessage;
    }
    undo(patch.id);
    const records = [];
    records.version = patch.version;
    state.records.set(patch.id, records);
    for (const step of steps) records.push(commit(step));
    return patch.activeMessage;
  }

  const statuses = patches.map(patch => {
    let message = patch.problem || "Disabled.";
    if (!patch.problem && patch.enabled) {
      try { message = apply(patch); }
      catch { message = "Incompatible. An action could not be applied."; }
    }
    if (message !== patch.activeMessage) undo(patch.id);
    return { id: patch.id, name: patch.name, version: patch.version, enabled: patch.enabled, removable: patch.removable, message };
  });

  if (draft) {
    const result = statuses.find(patch => patch.id === draft.id);
    if (result?.message !== draft.activeMessage) {
      state.preview = undefined;
      globalThis.patchworkPreviewEnded?.(result?.message ?? "The preview is unavailable.");
      const restored = reconcile(site, appearance, customFields, installed);
      return preview?.patch ? statuses : restored;
    }
    globalThis.patchworkDropPreview = () => reconcile(site, appearance, customFields, installed, null, false);
  }

  if (patches.some(patch => patch.enabled && !patch.problem)) {
    state.observer ??= new MutationObserver(() => {
      if (state.timer) return;
      state.timer = setTimeout(() => {
        state.timer = undefined;
        // The worker checks current settings and site permission before every update.
        state.recheckPage();
      }, 50);
    });
    // Resume observation after our own changes so they never enqueue another update.
    state.observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  if (!draft || preview?.patch) return statuses;
  // Popup checks show saved patches only, even while the tab displays a draft.
  return statuses.flatMap(status => {
    if (status.id !== draft.id) return [status];
    if (!replaced) return [];
    const { id, name, version, enabled, removable } = replaced;
    return [{ id, name, version, enabled, removable, message: "Previewing a change in this tab." }];
  });
}
