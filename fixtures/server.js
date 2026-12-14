import { createServer } from "node:http";

const tools = '<section data-account-tools="" aria-label="Account tools"><h2>Account tools</h2></section>';
const states = {
  unique: tools + '<section data-account-tools aria-label="Billing tools"><h2>Billing tools</h2></section>',
  missing: '<section data-account-tools="" aria-label="Profile tools"><h2>Profile tools</h2></section>',
  ambiguous: tools + tools,
};

const projectTools = '<section data-workspace-tools aria-label="Project tools"><h2>Project tools</h2></section>';
const projectStates = { unique: projectTools, missing: "", ambiguous: projectTools + projectTools };

function workspacePage(state) {
  const controls = state === "dynamic" ? `
    <div aria-label="Demo layout">
      <button data-layout="unique">Restore project tools</button>
      <button data-layout="missing">Remove project tools</button>
      <button data-layout="ambiguous">Duplicate project tools</button>
    </div>
    <script>
      const layouts = ${JSON.stringify(projectStates)};
      document.querySelectorAll("[data-layout]").forEach(button => {
        button.addEventListener("click", () => {
          document.querySelector("#tool-layout").innerHTML = layouts[button.dataset.layout];
        });
      });
    </script>` : "";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Workspace dashboard</title></head>
<body>
  <main>
    <h1>Workspace dashboard</h1>
    <section data-workspace-tools aria-label="Suggestions"><h2>Suggestions</h2></section>
    <div id="tool-layout">${projectStates[state === "dynamic" ? "unique" : state]}</div>
    <section id="projects" aria-labelledby="projects-heading"><h2 id="projects-heading">Projects</h2></section>
    ${controls}
  </main>
</body>
</html>`;
}

createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://127.0.0.1:4173");
  const state = pathname.split("/").at(-1);
  if (request.headers.host === "localhost:4173" && pathname === `/workspace-demo/${state}` &&
      (state === "dynamic" || Object.hasOwn(projectStates, state))) {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(workspacePage(state));
    return;
  }
  if (pathname !== `/patchwork-demo/${state}` || !Object.hasOwn(states, state)) {
    response.writeHead(404).end("Fixture not found");
    return;
  }

  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Account portal</title></head>
<body>
  <main>
    <h1>Account portal</h1>
    ${states[state]}
    <section id="account-settings" aria-labelledby="settings-heading">
      <h2 id="settings-heading">Account settings</h2>
    </section>
  </main>
</body>
</html>`);
}).listen(4173, process.env.PATCHWORK_FIXTURE_BIND || "127.0.0.1", () => {
  console.log("Patchwork demo at http://127.0.0.1:4173/patchwork-demo/unique");
});
