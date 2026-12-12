chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request.type !== "check-active-tab" || sender.url !== chrome.runtime.getURL("popup.html")) {
    return;
  }

  chrome.tabs.query({ active: true, lastFocusedWindow: true })
    .then(([tab]) => tab?.id == null ? null : chrome.tabs.sendMessage(tab.id, { type: "check-patch" }))
    .then(respond)
    .catch(() => respond(null));

  return true;
});
