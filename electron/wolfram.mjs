// Hidden Mathematica kernels: the exact export and the notebook in which expressions are typed.
import { app, dialog, ipcMain, BrowserWindow, shell } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

// --- Parameters ---
const INSTALL_DIRS = {
  win32: [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).flatMap(dir => ['Wolfram', 'Mathematica'].map(name => path.join(dir, 'Wolfram Research', name))),
  linux: ['/usr/local/Wolfram/Wolfram', '/usr/local/Wolfram/Mathematica']
}[process.platform] ?? [];
const EXECUTABLES = { win32: ['wolfram.exe', 'math.exe'], linux: ['Executables/wolfram', 'Executables/math'] }[process.platform] ?? [];
const MAC_KERNELS = ['Wolfram', 'Mathematica'].map(name => `/Applications/${name}.app/Contents/MacOS/WolframKernel`);
const NOT_FOUND = 'Mathematica was not found on this computer.';

/** A string for a notebook file, which may only hold ASCII letters. */
const toWolframString = text => `"${text.replace(/[\\"]/g, '\\$&').replace(/[^\x20-\x7e]/g, letter => `\\:${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;

/** The newest installed Mathematica, or null. */
function findWolfram() {
  if (process.platform === 'darwin') return MAC_KERNELS.find(file => existsSync(file)) ?? null;
  const versions = INSTALL_DIRS.filter(dir => existsSync(dir)).flatMap(dir =>
    readdirSync(dir).filter(name => /^\d/.test(name)).flatMap(name =>
      EXECUTABLES.map(file => ({ name, file: path.join(dir, name, file) })).filter(({ file }) => existsSync(file)).slice(0, 1)));
  versions.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
  return versions[0]?.file ?? null;
}

export function registerWolfram({ rootDir, dataDir }) {
  const running = new Map(); // window id + task -> process

  const stop = key => {
    const child = running.get(key);
    running.delete(key);
    if (!child || child.exitCode !== null) return;
    // The launcher has the kernel as a child on Windows, which would live on alone.
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill();
  };

  /** Runs a script and hands every line it prints to onLine. Paths are relative to the project, so any letters in its own path are safe. */
  const run = (key, wolfram, script, args, onLine) => new Promise((resolve, reject) => {
    stop(key);
    const child = spawn(wolfram, ['-script', path.join('mathematica', script), ...args], { cwd: rootDir, windowsHide: true });
    running.set(key, child);
    createInterface({ input: child.stdout }).on('line', onLine);
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', () => {
      if (running.get(key) === child) running.delete(key);
      resolve();
    });
  });

  app.on('will-quit', () => [...running.keys()].forEach(stop));

  const inProject = file => path.relative(rootDir, file);

  // Exact coordinates of a net as an MX file. Returns null when no file was chosen.
  ipcMain.handle('export-exact', async (event, { input, defaultName, title }) => {
    const wolfram = findWolfram();
    if (!wolfram) return { error: NOT_FOUND };
    const window = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title,
      defaultPath: defaultName,
      filters: [{ name: 'Mathematica MX', extensions: ['mx'] }]
    });
    if (canceled || !filePath) return null;

    const key = `${event.sender.id} export`;
    const dir = path.join(dataDir, 'exact-export');
    const base = path.join(dir, randomUUID());
    mkdirSync(dir, { recursive: true });
    const messages = [];
    let report = null;
    try {
      writeFileSync(`${base}.json`, JSON.stringify(input));
      await run(key, wolfram, 'ExactNet.wl', [inProject(`${base}.json`), inProject(`${base}.mx`)], line => {
        if (line.startsWith('PROGRESS ')) event.sender.send('export-exact-progress', line.slice('PROGRESS '.length));
        else if (line.startsWith('RESULT ')) report = JSON.parse(line.slice('RESULT '.length));
        else if (line.trim()) messages.push(line);
      });
      if (!report || !existsSync(`${base}.mx`)) {
        if (messages.length > 0) console.error(messages.join('\n'));
        return { error: messages.length > 0 ? `Mathematica stopped: ${messages[0].slice(0, 200)}` : 'The export was stopped.' };
      }
      copyFileSync(`${base}.mx`, filePath);
      return { ...report, file: path.basename(filePath) };
    } catch (error) {
      return { error: String(error?.message ?? error) };
    } finally {
      rmSync(`${base}.json`, { force: true });
      rmSync(`${base}.mx`, { force: true });
    }
  });
  ipcMain.handle('cancel-export-exact', event => stop(`${event.sender.id} export`));

  // A new notebook for one expression. Every save sends its value back. Returns what went wrong, or null.
  ipcMain.handle('open-expression-notebook', async (event, { title, instruction }) => {
    const wolfram = findWolfram();
    if (!wolfram) return NOT_FOUND;
    const dir = path.join(dataDir, 'expressions');
    mkdirSync(dir, { recursive: true });
    const now = new Date();
    const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
    const file = path.join(dir, `expression_${stamp}.nb`);
    writeFileSync(file, `Notebook[{
Cell[${toWolframString(instruction)}, "Text"],
Cell[BoxData[""], "Code"]
},
WindowSize->{700, 400},
AutoGeneratedPackage->None,
WindowTitle->${toWolframString(title)}
]
`);
    const problem = await shell.openPath(file);
    if (problem) return problem;
    const window = BrowserWindow.fromWebContents(event.sender);
    void run(`${event.sender.id} notebook`, wolfram, 'WatchNotebook.wl', [inProject(file)], line => {
      if (!line.startsWith('RESULT ') || window.isDestroyed()) return;
      event.sender.send('expression', JSON.parse(line.slice('RESULT '.length)));
      // Windows lets a program in the background come forward only this way.
      if (window.isMinimized()) window.restore();
      window.setAlwaysOnTop(true);
      window.focus();
      window.setAlwaysOnTop(false);
    }).catch(error => console.error(error));
    return null;
  });
  ipcMain.handle('close-expression-notebook', event => stop(`${event.sender.id} notebook`));
}
