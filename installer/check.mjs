// Installs PolyLab without questions into a folder of its own, starts it, looks whether it works, and removes it again.
// node installer/check.mjs <setup.exe> <empty folder> [name of the program]
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync } from 'node:fs';
import path from 'node:path';

const [setup, dir] = process.argv.slice(2, 4).map(file => path.resolve(file));
const name = process.argv[4] ?? 'PolyLab';
const PORT = 9477;
const ATTEMPTS = 3;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (what, look, seconds = 60) => {
  for (let i = 0; i < seconds * 4; i += 1) {
    const found = await look().catch(() => null);
    if (found) return found;
    await sleep(250);
  }
  throw new Error(`Timeout: ${what}`);
};

// GitHub shows this line on the page of the run.
process.on('uncaughtException', error => {
  console.log(`::error::${String(error.stack ?? error).replaceAll('\n', '%0A')}`);
  process.exit(1);
});

// On GitHub's computers the installation now and then ends with an error and works the next time.
for (let attempt = 1; ; attempt += 1) {
  try {
    execFileSync(setup, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true });
    break;
  } catch (error) {
    console.log(`::warning::Installation ${attempt} of ${ATTEMPTS} ended with code ${error.status ?? error.code}.`);
    if (attempt === ATTEMPTS) throw error;
    await sleep(10000);
  }
}
const exe = path.join(dir, `${name}.exe`);
await waitFor('the installed program', async () => existsSync(exe));
const app = spawn(exe, [`--remote-debugging-port=${PORT}`], { stdio: 'ignore' });
try {
  const page = await waitFor('the window', async () =>
    (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(target => target.url === 'app://polylab/index.html'));
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const evaluate = expression => new Promise(resolve => {
    // Notices, such as the one that the window has closed, have no id. While the page still loads, the answer has no result.
    socket.onmessage = message => {
      const answer = JSON.parse(message.data);
      if (answer.id) resolve(answer.result?.result.value);
    };
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  });
  await waitFor('the toolbar', () => evaluate(`document.querySelectorAll('button').length > 10 && !!window.polylab.mathematica`));
  console.log('PolyLab was installed and works.');
  void evaluate('window.close()');
  await sleep(1500);
} finally {
  app.kill();
}
// Windows does not let anyone write to the file while one of the processes still runs.
await waitFor('the end of the program', async () => { closeSync(openSync(exe, 'r+')); return true; }, 30);
execFileSync(path.join(dir, `Uninstall ${name}.exe`), ['/S', `_?=${dir}`], { windowsVerbatimArguments: true });
await waitFor('the removal', async () => !existsSync(exe), 30);
console.log('It was removed again.');
process.exit(0);
