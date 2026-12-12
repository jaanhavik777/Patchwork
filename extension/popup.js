const status = document.querySelector("#status");
const recheck = document.querySelector("#recheck");

async function checkActiveTab() {
  recheck.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: "check-active-tab" });
    status.textContent = result
      ? `${result.message} Patch version ${result.version}.`
      : "No Patchwork patch for this page.";
  } catch {
    status.textContent = "Patchwork could not check this page.";
  } finally {
    recheck.disabled = false;
  }
}

recheck.addEventListener("click", checkActiveTab);
checkActiveTab();
