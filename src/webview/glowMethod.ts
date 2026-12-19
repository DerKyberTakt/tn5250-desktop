/**
 * How the Enhanced text glow is drawn: all glowing glyphs on one layer under one shadow, or a
 * shadow for each glyph.
 *
 * The one layer is the cheap way where the graphics card draws the canvas, and on WebKit either
 * way (a shadow for every glyph costs WebKitGTK seconds on a full screen). A Chromium page drawn
 * in software (no usable graphics card: a virtual machine, some remote desktops) blurs the whole
 * layer on the processor, and there a shadow for each glyph costs less.
 *
 * Measured in Edge on Windows, a full 27 x 132 screen, a selection dragged across it (processor
 * time of all browser processes):
 *   graphics card: each glyph 8.3 s, one layer 4.6 s
 *   software:      each glyph 9.9 s, one layer 19.1 s
 */
export function glowForEachGlyph(userAgent: string, fastGraphics: boolean): boolean {
  return /Chrome\//.test(userAgent) && !fastGraphics;
}

let known: boolean | undefined;

/** The answer for this page; asked once, at the first paint that glows. */
export function pageGlowForEachGlyph(): boolean {
  known ??= glowForEachGlyph(navigator.userAgent, hasFastGraphics());
  return known;
}

/**
 * A graphics driver that draws on the processor, by the name WebGL gives for it: SwiftShader
 * (Chromium's own), the Microsoft Basic Render Driver, Mesa's llvmpipe and softpipe.
 */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|basic render|llvmpipe|softpipe|software/i.test(name);
}

/**
 * The page is drawn by a graphics card. Chromium answers a WebGL context in software too, and
 * does not call it a performance caveat, so the driver's name decides. No WebGL at all: software.
 */
function hasFastGraphics(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !isSoftwareRenderer(name);
  } catch {
    return false;
  }
}
