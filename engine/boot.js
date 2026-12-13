// Loader: makes sure the JavaScript and CSS a visitor runs belong to the same build as the config and module JSON.
// GitHub Pages lets browsers keep .js/.css for 10 minutes, while config.json and modules/*.json are always fetched
// fresh. Without this, a visitor right after a deploy could run old code against new form definitions.
// tools/build.mjs writes the build id into config.json ("build") and stamps "?v=<build>" onto every import inside
// the engine; here we ask the always-fresh config which build is live and load exactly that one.
// Keep this file tiny and stable: a cached copy of it may run for 10 minutes after a deploy.
let v = '';
try {
  const r = await fetch('config.json', { cache: 'no-cache' });
  if (r.ok) v = (await r.json()).build ?? '';
} catch { /* offline or blocked: load whatever is cached */ }
const q = v ? `?v=${encodeURIComponent(v)}` : '';
const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = `styles.css${q}`;
document.head.append(css);
await import(`./app.js${q}`);
