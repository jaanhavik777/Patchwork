const input = document.querySelector("input");
const token = location.hash.slice(1);
window.addEventListener("message", function connect(event) {
  if (!event.isTrusted || event.source !== parent || !/^[a-f0-9]{48}$/.test(token) ||
      event.data?.token !== token || event.ports.length !== 1) return;
  const { initial, label, maxLength } = event.data;
  const lengths = { "New heading": 500, "Shortcut label": 160, "Destination URL or path": 2048, "Preset name": 60 };
  if (typeof initial !== "string" || !Object.hasOwn(lengths, label) || lengths[label] !== maxLength) return;
  window.removeEventListener("message", connect);
  const [port] = event.ports;
  input.setAttribute("aria-label", label);
  input.maxLength = maxLength;
  input.value = initial.slice(0, maxLength);
  input.disabled = false;
  port.onmessage = ({ data }) => {
    if (data === "read") port.postMessage({ value: input.value.slice(0, maxLength) });
  };
  port.postMessage({ ready: true });
  input.addEventListener("keydown", event => {
    if (!event.isTrusted || event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
    event.preventDefault();
    port.postMessage({ intent: event.key === "Enter" ? "save" : "cancel" });
  });
});

if (parent !== window && /^[a-f0-9]{48}$/.test(token)) parent.postMessage({ patchworkInput: "ready" }, "*");
