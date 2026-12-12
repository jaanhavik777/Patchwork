export const sites = [
  {
    id: "account",
    name: "Account portal",
    origin: "http://127.0.0.1:4173",
    pathPrefix: "/patchwork-demo/",
    host: "http://127.0.0.1/*",
    accessLabel: "Allow local demo site",
  },
  {
    id: "workspace",
    name: "Workspace dashboard",
    origin: "http://localhost:4173",
    pathPrefix: "/workspace-demo/",
    host: "http://localhost/*",
    accessLabel: "Allow workspace demo site",
  },
];

const accountTools = { selector: "section[data-account-tools]", label: "Account tools" };

export const patches = [
  {
    id: "account-settings-shortcut",
    name: "Account settings shortcut",
    version: 1,
    enabledByDefault: true,
    siteId: "account",
    actions: [{ target: accountTools, type: "add-shortcut", label: "Open account settings", fragment: "account-settings" }],
    activeMessage: "Active. The account settings shortcut is on this page.",
  },
  {
    id: "hide-billing-tools",
    name: "Hide billing tools",
    version: 1,
    enabledByDefault: false,
    siteId: "account",
    actions: [{ target: { selector: "section[data-account-tools]", label: "Billing tools" }, type: "hide" }],
    activeMessage: "Active. The section is hidden.",
  },
  {
    id: "rename-account-tools",
    name: "Rename account tools",
    version: 1,
    enabledByDefault: false,
    siteId: "account",
    actions: [{ target: accountTools, type: "change-text", text: "Your account tools", selector: ":scope > h2" }],
    activeMessage: "Active. The heading text has changed.",
  },
  {
    id: "workspace-quick-access",
    name: "Workspace quick access",
    version: 1,
    enabledByDefault: true,
    siteId: "workspace",
    actions: [
      { target: { selector: "section[data-workspace-tools]", label: "Suggestions" }, type: "hide" },
      { target: { selector: "section[data-workspace-tools]", label: "Project tools" }, type: "add-shortcut", label: "Open projects", fragment: "projects" },
    ],
    activeMessage: "Active. Suggestions are hidden and the projects shortcut is on this page.",
  },
];

export function validAction(action) {
  if (!action || typeof action !== "object" || Array.isArray(action)) return false;
  const fields = {
    "add-shortcut": ["type", "label", "fragment"],
    "change-text": ["type", "text", "selector"],
    hide: ["type"],
  };
  if (!Object.hasOwn(fields, action.type)) return false;
  const required = fields[action.type];
  if (Object.keys(action).length !== required.length ||
      !required.every(key => typeof action[key] === "string" && action[key].trim())) return false;
  return action.type !== "add-shortcut" || /^[A-Za-z][\w-]*$/.test(action.fragment);
}

export function validPatchActions(actions) {
  return Array.isArray(actions) && actions.length > 0 && actions.every(step => {
    if (!step || typeof step !== "object" || Array.isArray(step)) return false;
    const { target, ...action } = step;
    return typeof target?.selector === "string" && Boolean(target.selector.trim()) &&
      typeof target.label === "string" && Boolean(target.label.trim()) && validAction(action);
  });
}
