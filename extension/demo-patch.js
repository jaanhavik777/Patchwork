const demoPatch = {
  id: "account-settings-shortcut",
  version: 1,
  site: { origin: "http://127.0.0.1:4173", pathPrefix: "/patchwork-demo/" },
  target: { selector: "section[data-account-tools]", label: "Account tools" },
  action: {
    type: "add-shortcut",
    label: "Open account settings",
    fragment: "account-settings",
  },
};
