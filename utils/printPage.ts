/** A page that prints one SVG at its true physical size. */
export const createPrintPage = (svg: string, widthMm: number, heightMm: number) => `<!DOCTYPE html><html><head><title>PolyLab</title><style>
  @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
  html, body { margin: 0; }
  svg { display: block; break-inside: avoid; }
</style></head><body>${svg}</body></html>`;
