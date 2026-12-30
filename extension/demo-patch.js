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

export const demoAppearance = {
  highlight: ["Highlight section", "outline", "2px solid #6d55e8"],
  "larger-text": ["Larger text", "font-size", "1.25em"],
  compact: ["Compact spacing", "margin-block", "0.25rem"],
};

export const siteAppearance = {
  ...demoAppearance,
  "smaller-text": ["Smaller text", "font-size", "0.875em"],
  "relaxed-lines": ["More space between lines", "line-height", "1.75"],
  "roomy-spacing": ["More space around section", "margin-block", "1.5rem"],
  "reading-width": ["Narrower reading width", "max-inline-size", "65ch"],
};

export const customFields = {
  "text-color": { label: "Text color", property: "color", input: "color", initial: "#222222" },
  "background-color": { label: "Background color", property: "background-color", input: "color", initial: "#fff4c2" },
  "font-size": { label: "Font size (px)", property: "font-size", input: "number", initial: "18", min: 8, max: 96 },
  "font-family": { label: "Font", property: "font-family", input: "select", initial: "system", choices: {
    system: ["System default", "system-ui, sans-serif"],
    sans: ["Arial", "Arial, sans-serif"],
    geometric: ["Verdana", "Verdana, sans-serif"],
    serif: ["Georgia", "Georgia, serif"],
    classic: ["Times New Roman", "'Times New Roman', serif"],
    mono: ["Monospace", "'Courier New', monospace"],
  } },
};
export const typographyKeys = ["font-family", "font-size", "text-color", "background-color"];

function validCustomValue(type, value) {
  if (typeof value !== "string") return false;
  const field = customFields[type];
  if (field.choices) return Object.hasOwn(field.choices, value);
  return field.input === "color" ? /^#[0-9a-f]{6}$/i.test(value) :
    /^\d{1,2}$/.test(value) && Number(value) >= field.min && Number(value) <= field.max;
}

export function validTypography(values) {
  return values && typeof values === "object" && !Array.isArray(values) &&
    Object.keys(values).length === typographyKeys.length &&
    typographyKeys.every(type => Object.hasOwn(values, type) && validCustomValue(type, values[type]));
}

export function validShortcutPath(path) {
  if (typeof path !== "string" || path.length > 2048 || !/^\/(?!\/)/.test(path) ||
      /[\\\u0000-\u0020\u007f]/u.test(path)) return false;
  const url = new URL("https://patchwork.invalid" + path);
  return url.origin === "https://patchwork.invalid" && url.pathname + url.search + url.hash === path;
}

export function validShortcutDestination(value) {
  if (validShortcutPath(value)) return true;
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\/[^/]/i.test(value) ||
      /[\\\u0000-\u0020\u007f]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return Boolean(url.hostname) && !url.username && !url.password && !/^https?:\/\/[^/?#]*@/i.test(value);
}

export function validAction(action) {
  if (!action || typeof action !== "object" || Array.isArray(action)) return false;
  if (action.type === "typography" || action.type === "site-typography") {
    return Object.keys(action).length === 2 && validTypography(action.values);
  }
  if (Object.hasOwn(customFields, action.type)) {
    return Object.keys(action).length === 2 && validCustomValue(action.type, action.value);
  }
  if (action.type === "add-site-shortcut") {
    return Object.keys(action).length === 3 && typeof action.label === "string" &&
      Boolean(action.label.trim()) && action.label.length <= 160 && validShortcutDestination(action.path);
  }
  if (action.type === "move") {
    return Object.keys(action).length === 3 && ["before", "after"].includes(action.position) &&
      validPatchTarget(action.anchor);
  }
  const fields = {
    "add-shortcut": ["type", "label", "fragment"],
    "change-text": ["type", "text", "selector"],
    style: ["type", "preset"],
    hide: ["type"],
  };
  if (!Object.hasOwn(fields, action.type)) return false;
  const required = fields[action.type];
  if (Object.keys(action).length !== required.length ||
      !required.every(key => typeof action[key] === "string" && action[key].trim())) return false;
  if (action.type === "add-shortcut") {
    return /^[A-Za-z][\w-]{0,99}$/.test(action.fragment) && action.label.length <= 160;
  }
  if (action.type === "change-text") return action.text.length <= 500 && action.selector.length <= 300;
  if (action.type === "style") return Object.hasOwn(siteAppearance, action.preset);
  return true;
}

export function validPatchActions(actions) {
  return Array.isArray(actions) && actions.length > 0 && actions.length <= 12 && actions.every(step => {
    if (!step || typeof step !== "object" || Array.isArray(step)) return false;
    const { target, ...action } = step;
    return validPatchTarget(target) && validAction(action);
  });
}

function validPatchTarget(target) {
  return target && typeof target === "object" && Object.keys(target).length === (target.attribute ? 3 : 2) &&
    (!target.attribute || validVisualTarget(target)) &&
    typeof target.selector === "string" && Boolean(target.selector.trim()) && target.selector.length <= 300 &&
    typeof target.label === "string" && Boolean(target.label.trim()) && target.label.length <= 160;
}

export const visualTags = "main,section,article,aside,nav,header,footer,div,h1,h2,h3,h4,h5,h6,p,span";
export const semanticVisualTags = "main,section,article,aside,nav,header,footer,h1,h2,h3,h4,h5,h6,p";

export function validVisualTarget(target) {
  if (!target) return false;
  if (target.attribute === "visible-text" || target.attribute === "heading-text") {
    return visualTags.split(",").includes(target.selector);
  }
  if (target.attribute === "tag") {
    return target.label === target.selector && semanticVisualTags.split(",").includes(target.selector);
  }
  if (!["id", "data-testid", "aria-label", "class", "role"].includes(target.attribute)) return false;
  if (target.attribute === "class" && !/^[\w-]+$/.test(target.label)) return false;
  return visualTags.split(",").some(tag => target.selector === tag + "[" + target.attribute + "]");
}
