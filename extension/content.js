// Chrome executes this function in the main frame's isolated extension world.
export function reconcile(site, patches) {
  const applied = globalThis.patchworkApplied ??= new Map();
  function undo(id) {
    applied.get(id)?.undo();
    applied.delete(id);
  }

  if (location.origin !== site.origin || !location.pathname.startsWith(site.pathPrefix)) {
    for (const id of applied.keys()) undo(id);
    return [];
  }

  function apply({ id, target, action }) {
    const matches = [...document.querySelectorAll(target.selector)]
      .filter(el => el.getAttribute("aria-label")?.trim() === target.label);
    if (matches.length !== 1) {
      return matches.length ? `Incompatible. ${matches.length} targets matched.` : "Incompatible. No target matched.";
    }
    let [element] = matches;
    if (action.type === "change-text") {
      const children = element.querySelectorAll(action.selector);
      if (children.length !== 1 || !children[0].matches("h1,h2,h3,h4,h5,h6,p,span") ||
          children[0].childNodes.length !== 1 || children[0].firstChild.nodeType !== Node.TEXT_NODE) {
        return "Incompatible. Expected one plain-text element.";
      }
      element = children[0].firstChild;
    }
    if (action.type === "add-shortcut" && document.querySelectorAll("#" + CSS.escape(action.fragment)).length !== 1) {
      return "Incompatible. Expected one shortcut destination.";
    }
    const previous = applied.get(id);
    if (previous?.element === element && previous.current()) return previous.message;
    undo(id);

    let record;
    if (action.type === "add-shortcut") {
      const link = document.createElement("a");
      link.textContent = action.label;
      link.href = "#" + action.fragment;
      element.after(link);
      record = {
        current: () => element.nextElementSibling === link,
        undo: () => link.remove(),
        message: "Active. The account settings shortcut is on this page.",
      };
    } else if (action.type === "hide") {
      const original = element.getAttribute("hidden");
      element.setAttribute("hidden", "");
      record = {
        current: () => element.getAttribute("hidden") === "",
        undo() {
          if (!this.current()) return;
          if (original === null) element.removeAttribute("hidden");
          else element.setAttribute("hidden", original);
        },
        message: "Active. The section is hidden.",
      };
    } else if (action.type === "change-text") {
      const original = element.data;
      element.data = action.text;
      record = {
        current: () => element.data === action.text,
        undo() { if (this.current()) element.data = original; },
        message: "Active. The heading text has changed.",
      };
    } else {
      return "Invalid patch action.";
    }
    applied.set(id, { element, ...record });
    return record.message;
  }

  return patches.map(patch => {
    let message = patch.problem || "Disabled.";
    if (!patch.problem && patch.enabled) {
      try { message = apply(patch); }
      catch { message = "Incompatible. The target rule could not be applied."; }
    }
    if (!message.startsWith("Active.")) undo(patch.id);
    return { id: patch.id, name: patch.name, version: patch.version, enabled: patch.enabled, message };
  });
}
