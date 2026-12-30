// Builds the website from the same source as the desktop app. Only platform.ts is added.
import { execFileSync } from 'child_process';
import path from 'path';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import appConfig from '../vite.config';

const HEADERS = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

const getRevision = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'local';
  }
};

const website: Plugin = {
  name: 'polylab-website',
  transformIndexHtml: {
    order: 'pre',
    handler: html => html.replace('<script type="module"', '<script type="module" src="./web/platform.ts"></script>\n    $&')
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: '_headers', source: HEADERS });
    this.emitFile({ type: 'asset', fileName: '_polylab-build.txt', source: getRevision() }); // shows which commit is online
  }
};

export default defineConfig(env => mergeConfig(appConfig(env), {
  plugins: [website],
  build: { outDir: path.resolve(__dirname, 'dist'), emptyOutDir: true }
}));
