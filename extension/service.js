import { customFields, demoAppearance, validPatchActions } from "./demo-patch.js";

export const backupByteLimit = 16_000_000;

export const catalogKey = siteId => "catalog:" + siteId;

export function validPatchVersion(patch, siteId) {
  return patch?.siteId === siteId &&
    typeof patch.id === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(patch.id) &&
    Number.isSafeInteger(patch.version) && patch.version > 0 &&
    typeof patch.name === "string" && patch.name.trim().length > 0 && patch.name.length <= 80 &&
    validPatchActions(patch.actions);
}

export function validPublishedPatch(patch, siteId) {
  return validPatchVersion(patch, siteId) && patch.actions.every(action =>
    action.type !== "move" && !action.target.attribute && action.selector?.trim() !== ":self" &&
    action.type !== "add-site-shortcut" && action.type !== "typography" && action.type !== "site-typography" &&
    !Object.hasOwn(customFields, action.type) &&
    (action.type !== "style" || Object.hasOwn(demoAppearance, action.preset)));
}

export async function fetchCatalog(site) {
  const endpoint = new URL(site.custom ? "http://127.0.0.1:8080" : site.origin);
  endpoint.port = "8080";
  endpoint.pathname = "/api/patches";
  const response = await fetch(endpoint, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error("The patch service returned an error.");
  const catalog = await response.json();
  if (!Array.isArray(catalog)) throw new Error("The patch service returned an invalid catalog.");
  const sitePatches = catalog.filter(item => item?.siteId === site.id);
  if (sitePatches.some(item => !validPublishedPatch(item, site.id)) ||
      new Set(sitePatches.map(item => item.id)).size !== sitePatches.length) {
    throw new Error("The catalog contains an invalid patch.");
  }
  return sitePatches.map(({ id, name, siteId, version, actions }) => ({ id, name, siteId, version, actions }));
}
