import { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, protocol, screen, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerWolfram } from './wolfram.mjs';

// --- Parameters ---
const APP_ID = 'GalZajc.PolyLab';
const DEFAULT_WINDOW = { width: 1400, height: 900 };
const MIN_WINDOW = { minWidth: 700, minHeight: 450 };

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const dataDir = path.join(rootDir, 'user-data'); // everything the app stores stays in the project folder
const windowStateFile = path.join(dataDir, 'window.json');
const iconPath = path.join(rootDir, 'App Icon.ico');
const APP_ORIGIN = 'app://polylab';

app.setName('PolyLab');
app.setPath('userData', dataDir);
app.setAppUserModelId(APP_ID);
Menu.setApplicationMenu(null); // the default menu would steal Ctrl+R, Ctrl+M, Ctrl+Z ...

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

const printJobs = new Map(); // id -> html
const stateBefore = new WeakMap(); // window in full screen -> its state before that

function loadWindowState() {
  try {
    const state = JSON.parse(readFileSync(windowStateFile, 'utf8'));
    const { x, y, width, height } = state.bounds;
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      x < a.x + a.width - 50 && x + width > a.x + 50 && y >= a.y - 10 && y < a.y + a.height - 50);
    if (visible && width > 0 && height > 0) return { bounds: { x, y, width, height }, maximized: !!state.maximized };
  } catch {
    // First launch or an unreadable file: use the defaults.
  }
  return { bounds: DEFAULT_WINDOW, maximized: false };
}

const getWindowState = win => ({ bounds: win.getNormalBounds(), maximized: win.isMaximized() });

function createWindow() {
  const isFirstWindow = BrowserWindow.getAllWindows().length === 0;
  const { bounds, maximized } = loadWindowState();
  const win = new BrowserWindow({
    ...(isFirstWindow ? bounds : { width: bounds.width, height: bounds.height }),
    ...MIN_WINDOW,
    title: 'PolyLab',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(rootDir, 'electron', 'preload.cjs'),
      spellcheck: false
    }
  });

  if (process.platform === 'win32') {
    // Lets a taskbar pin start PolyLab instead of a bare Electron.
    win.setAppDetails({
      appId: APP_ID,
      appIconPath: iconPath,
      relaunchCommand: `"${process.execPath}" "${rootDir}"`,
      relaunchDisplayName: 'PolyLab'
    });
  }

  win.once('ready-to-show', () => {
    if (maximized && isFirstWindow) win.maximize();
    win.show();
  });
  win.on('close', () => {
    try {
      writeFileSync(windowStateFile, JSON.stringify((win.isFullScreen() && stateBefore.get(win)) || getWindowState(win)));
    } catch (error) {
      console.error('Could not store the window position:', error);
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadURL(`${APP_ORIGIN}/index.html`);
}

function serveAppFile(request) {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/print/')) {
    const html = printJobs.get(pathname.slice('/print/'.length));
    return html
      ? new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      : new Response('Not found', { status: 404 });
  }
  const filePath = path.join(distDir, decodeURIComponent(pathname));
  if (!filePath.startsWith(distDir + path.sep) || !existsSync(filePath)) {
    return new Response('Not found', { status: 404 });
  }
  return net.fetch(pathToFileURL(filePath).toString());
}

// Full screen hides the title bar, and the page takes its place.
ipcMain.handle('toggle-full-screen', event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (!win.isFullScreen()) stateBefore.set(win, getWindowState(win));
  win.setFullScreen(!win.isFullScreen());
});

// Windows 11 draws the title bar in the accent color of the window; the theme decides between black and white texts.
ipcMain.handle('set-title-bar', (event, { color, dark }) => {
  nativeTheme.themeSource = dark ? 'dark' : 'light';
  if (process.platform === 'win32') BrowserWindow.fromWebContents(event.sender)?.setAccentColor(String(color));
});

// Opens the system print dialog for one SVG page at its true physical size.
ipcMain.handle('print-svg', async (event, { svg, widthMm, heightMm }) => {
  const id = randomUUID();
  printJobs.set(id, `<!DOCTYPE html><html><head><title>PolyLab</title><style>
    @page { size: ${Number(widthMm)}mm ${Number(heightMm)}mm; margin: 0; }
    html, body { margin: 0; }
    svg { display: block; break-inside: avoid; }
  </style></head><body>${svg}</body></html>`);
  const printWindow = new BrowserWindow({
    show: false,
    parent: BrowserWindow.fromWebContents(event.sender) ?? undefined,
    webPreferences: { javascript: false }
  });
  try {
    await printWindow.loadURL(`${APP_ORIGIN}/print/${id}`);
    return await new Promise(resolve => {
      printWindow.webContents.print({
        margins: { marginType: 'none' },
        pageSize: { width: Math.round(widthMm * 1000), height: Math.round(heightMm * 1000) }
      }, (success, reason) => resolve({ success, reason }));
    });
  } finally {
    printJobs.delete(id);
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
});

registerWolfram({ rootDir, dataDir });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', createWindow);
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    protocol.handle('app', serveAppFile);
    // PolyLab is fully offline: nothing may leave the computer.
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_details, callback) => callback({ cancel: true })
    );
    session.defaultSession.on('will-download', (_event, item) => {
      item.setSaveDialogOptions({ title: 'PolyLab', defaultPath: item.getFilename() });
    });
    // Chromium blocks some folders (e.g. AppData) and the picker then hangs; the user chose the path, so allow it.
    session.defaultSession.on('file-system-access-restricted', (_event, _details, callback) => callback('allow'));
    createWindow();
  });
}
