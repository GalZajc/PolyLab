// Cloudflare installs only the packages of this folder. Those of the app come from its own lock file, without the Electron program.
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

if (!existsSync('../node_modules/vite')) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: '..', stdio: 'inherit' });
}
