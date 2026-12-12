// Chrome runs this function in the main frame's isolated extension world.
export function reconcile(site, patches) {
  const state = globalThis.patchworkPage ??= { records: new Map() };
  state.observer?.disconnect();

  function undo(id) {
    const records = state.records.get(id);
    if (!records) return;
    for (const record of records.toReversed()) record.undo();
    state.records.delete(id);
  }

  if (location.origin !== site.origin || !location.pathname.startsWith(site.pathPrefix)) {
    for (const id of state.records.keys()) undo(id);
    return [];
  }

  function plan(action) {
    const { target } = action;
    const matches = [...document.querySelectorAll(target.selector)]
      .filter(element => element.getAttribute("aria-label")?.trim() === target.label);
    if (matches.length !== 1) {
      return { problem: matches.length ? `${matches.length} targets matched.` : "No target matched." };
    }
    const [element] = matches;
    if (action.type === "change-text") {
      const children = element.querySelectorAll(action.selector);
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
    return { action, element };
  }

  function commit({ action, element }) {
    if (action.type === "add-shortcut") {
      const link = document.createElement("a");
      link.textContent = action.label;
      link.href = "#" + action.fragment;
      element.after(link);
      return {
        element,
        current: () => link.parentNode === element.parentNode && link.isConnected &&
          link.getAttribute("href") === "#" + action.fragment && link.textContent === action.label,
        undo: () => link.remove(),
      };
    }
    if (action.type === "hide") {
      const original = element.getAttribute("hidden");
      element.setAttribute("hidden", "");
      return {
        element,
        current: () => element.getAttribute("hidden") === "",
        undo() {
          if (!this.current()) return;
          if (original === null) element.removeAttribute("hidden");
          else element.setAttribute("hidden", original);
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
      steps.push(step);
    }

    const previous = state.records.get(patch.id);
    if (previous && steps.every((step, index) =>
      previous[index]?.element === step.element && previous[index].current())) {
      return patch.activeMessage;
    }
    undo(patch.id);
    const records = [];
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
    return { id: patch.id, name: patch.name, version: patch.version, enabled: patch.enabled, message };
  });

  if (patches.some(patch => patch.enabled && !patch.problem)) {
    state.observer ??= new MutationObserver(() => {
      if (state.timer) return;
      state.timer = setTimeout(() => {
        state.timer = undefined;
        // The worker checks current settings and site permission before every update.
        chrome.runtime.sendMessage({ type: "page-changed" }).catch(() => {});
      }, 50);
    });
    // Resume observation after our own changes so they never enqueue another update.
    state.observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  return statuses;
}
