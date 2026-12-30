// Installs PolyLab without questions into a folder of its own, starts it, looks whether it works, and removes it again.
// node installer/check.mjs <setup.exe> <empty folder> [name of the program]
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const [setup, dir] = process.argv.slice(2, 4).map(file => path.resolve(file));
const name = process.argv[4] ?? 'PolyLab';
const PORT = 9477;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (what, look, seconds = 60) => {
  for (let i = 0; i < seconds * 4; i += 1) {
    const found = await look().catch(() => null);
    if (found) return found;
    await sleep(250);
  }
  throw new Error(`Timeout: ${what}`);
};

execFileSync(setup, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true });
const exe = path.join(dir, `${name}.exe`);
await waitFor('the installed program', async () => existsSync(exe));
const app = spawn(exe, [`--remote-debugging-port=${PORT}`], { stdio: 'ignore' });
try {
  const page = await waitFor('the window', async () =>
    (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(target => target.url === 'app://polylab/index.html'));
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const evaluate = expression => new Promise(resolve => {
    socket.onmessage = message => resolve(JSON.parse(message.data).result.result.value);
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  });
  await waitFor('the toolbar', () => evaluate(`document.querySelectorAll('button').length > 10 && !!window.polylab.mathematica`));
  console.log('PolyLab was installed and works.');
  void evaluate('window.close()');
  await sleep(1500);
} finally {
  app.kill();
}
await sleep(1000);
execFileSync(path.join(dir, `Uninstall ${name}.exe`), ['/S', `_?=${dir}`], { windowsVerbatimArguments: true });
console.log(existsSync(exe) ? 'It was not removed.' : 'It was removed again.');
process.exit(existsSync(exe) ? 1 : 0);
