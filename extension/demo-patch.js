export const site = { origin: "http://127.0.0.1:4173", pathPrefix: "/patchwork-demo/" };
export const hostPermission = { origins: ["http://127.0.0.1/*"] };

const accountTools = { selector: "section[data-account-tools]", label: "Account tools" };

export const patches = [
  {
    id: "account-settings-shortcut",
    name: "Account settings shortcut",
    version: 1,
    enabledByDefault: true,
    target: accountTools,
    action: { type: "add-shortcut", label: "Open account settings", fragment: "account-settings" },
  },
  {
    id: "hide-billing-tools",
    name: "Hide billing tools",
    version: 1,
    enabledByDefault: false,
    target: { selector: "section[data-account-tools]", label: "Billing tools" },
    action: { type: "hide" },
  },
  {
    id: "rename-account-tools",
    name: "Rename account tools",
    version: 1,
    enabledByDefault: false,
    target: accountTools,
    action: { type: "change-text", text: "Your account tools", selector: ":scope > h2" },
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
