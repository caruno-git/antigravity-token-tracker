import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'app.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  write: false,
  target: ['es2022'],
});

const js = result.outputFiles[0].text;
const template = fs.readFileSync(path.join(__dirname, 'src', 'template.html'), 'utf8');
const html = template.replace('/*__APP_BUNDLE__*/', () => js);

const outDir = path.join(__dirname, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'app.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Built ${outPath} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);
