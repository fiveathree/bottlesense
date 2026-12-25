// Copies the public app files into site/dist for Cloudflare: node site/build.mjs
// GitHub Pages keeps serving the repo root until the old address is retired.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = fileURLToPath(new URL('dist', import.meta.url));
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
// Everything the app loads sits in the repo root; notes, tests, specs and the API are not copied.
for (const f of readdirSync(root).filter((f) => /\.(html|js|css|png|webmanifest)$/.test(f))) cpSync(join(root, f), join(out, f));

// With html_handling = "none" the bare address needs telling which page to show.
writeFileSync(join(out, '_redirects'), '/ /index.html 200\n');
writeFileSync(join(out, '_headers'), `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'
  Referrer-Policy: strict-origin-when-cross-origin
/admin.html
  X-Robots-Tag: noindex
`);
console.log('site/dist ready');
