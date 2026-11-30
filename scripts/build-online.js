import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildShowcase } from './build-showcase.js';
import { SCENARIOS } from '../src/fixtures.js';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function buildOnline(destination = path.join(project, 'online-deploy')) {
  const files = new Map();
  const temporary = mkdtempSync(path.join(tmpdir(), 'last-good-online-build-'));
  try {
    const showcase = buildShowcase(temporary);
    for (const relative of showcase.files) {
      if (['vercel.json', '.vercelignore'].includes(relative)) continue;
      const target = relative === 'index.html' ? 'public/showcase.html' : `public/${relative}`;
      files.set(target, readFileSync(path.join(temporary, ...relative.split('/'))));
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  for (const [source, target] of [
    ['online/index.html', 'public/repair.html'],
    ['online/online.js', 'public/online.js'],
    ['online/online.css', 'public/online.css'],
    ['online/shell.js', 'public/shell.js'],
    ['online/help.js', 'public/help.js'],
    ['online/product.js', 'public/product.js'],
    ['online/product.css', 'public/product.css'],
    ['evaluation/unattended.webm', 'public/unattended.webm'],
    ['src/browser-history.js', 'public/history-store.js'],
    ['src/browser-lab.js', 'public/browser-lab.js'],
    ['src/fixtures.js', 'public/fixtures.js'],
    ['src/contract.js', 'public/contract.js'],
    ['src/contract.js', 'src/contract.js'],
    ['src/online-service.js', 'src/online-service.js'],
    ['api/map.js', 'api/map.js'],
  ]) files.set(target, readFileSync(path.join(project, ...source.split('/'))));
  const template = readFileSync(path.join(project, 'online', 'product.html'), 'utf8');
  for (const [page, title] of [['dashboard', 'Dashboard'], ['history', 'Run history'], ['lab', 'Safety lab'], ['evidence', 'Evidence']]) {
    files.set(`public/${page === 'dashboard' ? 'index' : page}.html`, template.replaceAll('{{title}}', title).replaceAll('{{page}}', page));
  }
  for (const name of ['drift', 'ambiguous', 'approval']) files.set(`public/samples/${name}.csv`, SCENARIOS[name].csv);
  files.set('package.json', JSON.stringify({ name: 'last-good-online', private: true, type: 'module', engines: { node: '24.x' } }, null, 2));
  files.set('vercel.json', JSON.stringify({
    $schema: 'https://openapi.vercel.sh/vercel.json',
    framework: null,
    buildCommand: null,
    outputDirectory: 'public',
    cleanUrls: true,
    functions: { 'api/map.js': { maxDuration: 30 } },
    headers: [{
      source: '/(.*)',
      headers: [
        { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }],
  }, null, 2));
  files.set('.vercelignore', ['*', '!package.json', '!vercel.json', '!public', '!public/**', '!api', '!api/map.js', '!src', '!src/contract.js', '!src/online-service.js'].join('\n') + '\n');
  mkdirSync(destination, { recursive: true });
  for (const [relative, content] of files) {
    const target = path.join(destination, ...relative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return { files: [...files.keys()] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildOnline();
  console.log(`Built functional web app: ${result.files.length} allowlisted files. CSV rows remain in the browser.`);
}
