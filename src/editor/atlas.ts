/**
 * The cursors' atlas: every shape the recording kept (`cursor-<n>.png`) in a cell of 128 px of one
 * 1024 × 1024 picture, for the renderer's sprites. A shape that did not load gets Windows' arrow,
 * drawn here.
 */
import type { CursorShape } from "./model.ts";
import { ATLAS, CELL } from "./render.ts";
import type { Cell } from "./scene.ts";

const PER_ROW = ATLAS / CELL;

/** Windows' arrow (white with a black edge), 32 px, its hot spot at the tip. */
function arrow(g: OffscreenCanvasRenderingContext2D, x: number, y: number): void {
  g.save();
  g.translate(x + 1, y + 1);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, 22);
  g.lineTo(5.2, 17);
  g.lineTo(8.8, 25);
  g.lineTo(12.4, 23.4);
  g.lineTo(8.9, 15.6);
  g.lineTo(16, 15.6);
  g.closePath();
  g.fillStyle = "#ffffff";
  g.fill();
  g.lineWidth = 1.5;
  g.lineJoin = "round";
  g.strokeStyle = "#000000";
  g.stroke();
  g.restore();
}

/**
 * Loads the shapes (`url(file)` gives each PNG's address) into the atlas. Its canvas, and each shape's
 * cell by its index in the log.
 */
export async function buildAtlas(kinds: CursorShape[], url: (file: string) => string): Promise<{ canvas: OffscreenCanvas; cells: Map<number, Cell> }> {
  const canvas = new OffscreenCanvas(ATLAS, ATLAS);
  const g = canvas.getContext("2d")!;
  const cells = new Map<number, Cell>();
  const place = (i: number): [number, number] => [(i % PER_ROW) * CELL, Math.floor(i / PER_ROW) * CELL];
  const n = Math.min(kinds.length, PER_ROW * PER_ROW - 1);
  await Promise.all(
    kinds.slice(0, n).map(async (k, i) => {
      const [x, y] = place(i);
      let bmp: ImageBitmap | null = null;
      if (k.file && k.w > 0) {
        try {
          const r = await fetch(url(k.file));
          if (r.ok) bmp = await createImageBitmap(await r.blob());
        } catch {
          bmp = null;
        }
      }
      if (bmp) {
        // a cursor bigger than a cell is made smaller (its size in the recording stays)
        const f = Math.min(1, (CELL - 2) / Math.max(bmp.width, bmp.height));
        g.drawImage(bmp, x + 1, y + 1, bmp.width * f, bmp.height * f);
        cells.set(i, { uv: [(x + 1) / ATLAS, (y + 1) / ATLAS, (x + 1 + bmp.width * f) / ATLAS, (y + 1 + bmp.height * f) / ATLAS], w: k.w, h: k.h, hx: k.hx, hy: k.hy });
        bmp.close();
      } else {
        arrow(g, x, y);
        cells.set(i, { uv: [x / ATLAS, y / ATLAS, (x + 32) / ATLAS, (y + 32) / ATLAS], w: 32, h: 32, hx: 1, hy: 1 });
      }
    }),
  );
  // the last cell: the drawn arrow, for a log without shapes
  const [ax, ay] = place(PER_ROW * PER_ROW - 1);
  arrow(g, ax, ay);
  if (!cells.has(0)) cells.set(0, { uv: [ax / ATLAS, ay / ATLAS, (ax + 32) / ATLAS, (ay + 32) / ATLAS], w: 32, h: 32, hx: 1, hy: 1 });
  return { canvas, cells };
}
