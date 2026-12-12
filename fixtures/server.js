import { createServer } from "node:http";

const tools = '<section data-account-tools="" aria-label="Account tools"><h2>Account tools</h2></section>';
const states = {
  unique: tools + '<section data-account-tools aria-label="Billing tools"><h2>Billing tools</h2></section>',
  missing: '<section data-account-tools="" aria-label="Profile tools"><h2>Profile tools</h2></section>',
  ambiguous: tools + tools,
};

createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://127.0.0.1:4173");
  const state = pathname.split("/").at(-1);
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
}).listen(4173, "127.0.0.1", () => {
  console.log("Patchwork demo at http://127.0.0.1:4173/patchwork-demo/unique");
});
