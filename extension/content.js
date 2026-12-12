(() => {
  const { id, version, site, target, action } = demoPatch;
  if (location.origin !== site.origin || !location.pathname.startsWith(site.pathPrefix)) {
    return;
  }

  let shortcut;

  function applyPatch() {
    const candidates = [...document.querySelectorAll(target.selector)]
      .filter((element) => element.getAttribute("aria-label")?.trim() === target.label);

    if (candidates.length !== 1) {
      shortcut?.remove();
      shortcut = undefined;
      return {
        version,
        message: candidates.length === 0
          ? "Incompatible. No target matched."
          : `Incompatible. ${candidates.length} targets matched.`,
      };
    }

    if (action.type !== "add-shortcut" || !document.getElementById(action.fragment)) {
      shortcut?.remove();
      shortcut = undefined;
      return { version, message: "Incompatible. The shortcut destination is unavailable." };
    }

    if (!shortcut) {
      shortcut = document.createElement("a");
      shortcut.dataset.patchworkPatch = id;
      shortcut.href = "#" + encodeURIComponent(action.fragment);
      shortcut.textContent = action.label;
    }

    const [anchor] = candidates;
    if (anchor.nextElementSibling !== shortcut) {
      anchor.after(shortcut);
    }
    return { version, message: "Active. The account settings shortcut is on this page." };
  }

  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (request.type === "check-patch" && sender.id === chrome.runtime.id) {
      respond(applyPatch());
    }
  });

  applyPatch();
})();
