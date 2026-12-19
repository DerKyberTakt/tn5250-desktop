/**
 * Sent to a screen's <canvas> by whoever is about to read its pixels (the picture of a tab being
 * dragged, tabCard.ts). The renderer paints once for each animation frame (Renderer.draw), so a
 * paint may still be queued; on this event it runs at once and the pixels read are the screen as
 * it is now.
 */
export const PAINT_NOW_EVENT = 'tn5250-paint-now';
