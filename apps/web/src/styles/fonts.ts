const FONT_PROBES = [
  '800 40px "Bricolage Grotesque Variable"',
  '400 16px "Inter Variable"',
  '600 16px "Inter Variable"',
];

/**
 * Resolves once the web fonts are ready or after `timeoutMs`, whichever comes first.
 * Rendering waits for this so the logo and board never flash in a fallback font
 * (same trick as the original, legacy lines 11–25).
 */
export function waitForFonts(timeoutMs = 1500): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return Promise.resolve();
  const loaded = Promise.all(FONT_PROBES.map((font) => document.fonts.load(font))).then(
    () => undefined,
    () => undefined,
  );
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs));
  return Promise.race([loaded, timeout]);
}
