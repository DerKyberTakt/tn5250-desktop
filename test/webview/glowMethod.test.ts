import { describe, expect, it } from 'vitest';
import { glowForEachGlyph, isSoftwareRenderer } from '../../src/webview/glowMethod';

const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const VSCODE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.96.0 Chrome/128.0.6613.186 Electron/32.2.6 Safari/537.36';
const WEBKITGTK = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const WKWEBVIEW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('a graphics driver that draws on the processor', () => {
  it('is known by its name', () => {
    expect(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe(true);
    expect(isSoftwareRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(true);
    expect(isSoftwareRenderer('llvmpipe (LLVM 17.0.6, 256 bits)')).toBe(true);
    expect(isSoftwareRenderer('Google SwiftShader')).toBe(true);
  });

  it('a graphics card is not one', () => {
    expect(isSoftwareRenderer('ANGLE (Intel, Intel(R) Arc(TM) 140T GPU (16GB) (0x00007D51) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
    expect(isSoftwareRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
    expect(isSoftwareRenderer('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
    expect(isSoftwareRenderer('Apple M2')).toBe(false);
  });

  it('no name to be had counts as a graphics card: the layer stays', () => {
    expect(isSoftwareRenderer('')).toBe(false);
  });
});

describe('how the Enhanced text glow is drawn', () => {
  it('a Chromium page drawn by the graphics card takes the one layer', () => {
    expect(glowForEachGlyph(EDGE, true)).toBe(false);
    expect(glowForEachGlyph(VSCODE, true)).toBe(false);
  });

  it('a Chromium page drawn in software takes a shadow for each glyph', () => {
    expect(glowForEachGlyph(EDGE, false)).toBe(true);
    expect(glowForEachGlyph(VSCODE, false)).toBe(true);
    // Chromium without a window names itself so.
    expect(glowForEachGlyph(EDGE.replace('Chrome/', 'HeadlessChrome/'), false)).toBe(true);
  });

  it('WebKit takes the one layer with or without a graphics card', () => {
    expect(glowForEachGlyph(WEBKITGTK, true)).toBe(false);
    expect(glowForEachGlyph(WEBKITGTK, false)).toBe(false);
    expect(glowForEachGlyph(WKWEBVIEW, true)).toBe(false);
    expect(glowForEachGlyph(WKWEBVIEW, false)).toBe(false);
  });
});
