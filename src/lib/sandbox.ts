/** Inject the three.js import map at the very start of <head>. `base` is the origin serving /api/vendor ("" = same origin). */
export function injectImportMap(html: string, base = ""): string {
  const importMap = JSON.stringify({
    imports: {
      three: `${base}/api/vendor/three/build/three.module.js`,
      "three/addons/": `${base}/api/vendor/three/examples/jsm/`,
    },
  });
  // Esc inside the frame never reaches the app's window, so forward it.
  const escape = `<script>addEventListener("keydown",function(e){if(e.key==="Escape")parent.postMessage({mfm:"escape"},"*")})</script>`;
  const tag = `<script type="importmap">${importMap}</script>${escape}`;
  if (/<head(\s[^>]*)?>/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${tag}`);
  if (/<html(\s[^>]*)?>/i.test(html))
    return html.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${tag}</head>`);
  return `<!doctype html><html><head>${tag}<meta charset="utf-8"></head><body>${html}</body></html>`;
}

/**
 * Visualizations are served from the app's "other" loopback host (localhost ⇄ 127.0.0.1), so they are
 * cross-origin to the app yet can load /api/vendor modules same-origin. Opaque-origin srcdoc frames
 * cannot load modules in every browser.
 */
export function sandboxOrigin(loc: { protocol: string; hostname: string; port: string }): string {
  const host = loc.hostname === "localhost" ? "127.0.0.1" : "localhost";
  return `${loc.protocol}//${host}${loc.port ? `:${loc.port}` : ""}`;
}
