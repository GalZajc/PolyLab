// What electron/preload.cjs gives the desktop app, as far as a browser can. Mathematica is missing here.
window.polylab = {
  toggleFullScreen: async () => {
    try {
      await (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
    } catch {
      // The browser refused.
    }
  },
  setTitleBar: async ({ color }) => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  },
  printPage: ({ html }) => new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position: fixed; width: 0; height: 0; border: 0;';
    frame.srcdoc = html;
    frame.onload = () => {
      const page = frame.contentWindow!;
      page.onafterprint = () => {
        frame.remove();
        resolve();
      };
      page.focus();
      page.print();
    };
    document.body.append(frame);
  })
};

// The browser's own F11 also hides its tabs and needs no permission, so the app leaves it alone. Other keys use toggleFullScreen.
window.addEventListener('keydown', event => {
  if (event.key === 'F11') event.stopImmediatePropagation();
}, true);

export {};
