/**
 * Icons, drawn as in Lux's design system: 16 × 16 with a 1.4 px line, round caps and joins (the
 * recording ones are the shtorka's and frames И-06…И-09). Drawn by `<Icon>` (ui.tsx) in `currentColor`,
 * or as an SVG string by [`svg`] for the plain-TS pages (the picker, the plaque, the editor).
 */
export type IconData = { w: number; h: number; d: string; sw?: number; fill?: string; dash?: string };

export const ICONS: Record<string, IconData> = {
  // recording (the shtorka's and И-06)
  area: { w: 16, h: 16, d: "M2 5.5V2H5.5M10.5 2H14V5.5M14 10.5V14H10.5M5.5 14H2V10.5" },
  window: { w: 16, h: 16, d: "M2 3H14V13H2ZM2 6H14" },
  screen: { w: 16, h: 16, d: "M1.5 2.5H14.5V11.5H1.5ZM5.5 14.5H10.5M8 11.5V14.5" },
  vol: { w: 16, h: 16, d: "M2.5 6H5L8.5 3V13L5 10H2.5ZM11 5.5C12 6.5 12 9.5 11 10.5M13 4C14.8 6 14.8 10 13 12" },
  volOff: { w: 16, h: 16, d: "M2.5 6H5L8.5 3V13L5 10H2.5ZM11.5 6L15 9.5M15 6L11.5 9.5" },
  mic: { w: 16, h: 16, d: "M8 2C9.1 2 10 2.9 10 4V8C10 9.1 9.1 10 8 10 6.9 10 6 9.1 6 8V4C6 2.9 6.9 2 8 2ZM3.5 8C3.5 10.5 5.5 12.5 8 12.5 10.5 12.5 12.5 10.5 12.5 8M8 12.5V14.5" },
  micOff: { w: 16, h: 16, d: "M8 2C9.1 2 10 2.9 10 4V8C10 9.1 9.1 10 8 10 6.9 10 6 9.1 6 8V4C6 2.9 6.9 2 8 2ZM3.5 8C3.5 10.5 5.5 12.5 8 12.5 10.5 12.5 12.5 10.5 12.5 8M8 12.5V14.5M2 2L14 14" },
  cursor: { w: 16, h: 16, d: "M3 2L12.5 9.5 8.3 10.2 10.6 14.4 9 15.2 6.7 11 3.6 13.6Z", sw: 1.2 },
  play: { w: 16, h: 16, d: "M5 3.2C5 2.8 5.4 2.6 5.7 2.8L13.1 7.6C13.4 7.8 13.4 8.2 13.1 8.4L5.7 13.2C5.4 13.4 5 13.2 5 12.8Z", fill: "M5 3.2C5 2.8 5.4 2.6 5.7 2.8L13.1 7.6C13.4 7.8 13.4 8.2 13.1 8.4L5.7 13.2C5.4 13.4 5 13.2 5 12.8Z" },
  pause: { w: 16, h: 16, d: "M5.5 3.5V12.5M10.5 3.5V12.5", sw: 2.2 },
  stop: { w: 16, h: 16, d: "M4 4H12V12H4Z", fill: "M4 4H12V12H4Z" },
  rec: { w: 16, h: 16, d: "M8 3.5A4.5 4.5 0 1 1 8 12.5 4.5 4.5 0 0 1 8 3.5Z", fill: "M8 3.5A4.5 4.5 0 1 1 8 12.5 4.5 4.5 0 0 1 8 3.5Z" },
  spot: { w: 16, h: 16, d: "M6 1.5H10L11 5H5ZM5 5L2 14.5M11 5L14 14.5M2 14.5H14" },
  timer: { w: 16, h: 16, d: "M8 15A6 6 0 1 0 8 3 6 6 0 0 0 8 15ZM8 6V9.5L10 11M6 1H10" },
  trash: { w: 16, h: 16, d: "M2.5 4H13.5M6 4V2.5H10V4M3.5 4L4.5 14H11.5L12.5 4M6.5 6.5V11.5M9.5 6.5V11.5" },
  edit: { w: 16, h: 16, d: "M10.5 2.5L13.5 5.5 5.5 13.5H2.5V10.5ZM9 4L12 7" },
  zoom: { w: 16, h: 16, d: "M7 12A5 5 0 1 0 7 2 5 5 0 0 0 7 12ZM10.5 10.5L14.5 14.5M5 7H9M7 5V9" },
  cut: { w: 16, h: 16, d: "M4.5 14A2 2 0 1 0 4.5 10 2 2 0 0 0 4.5 14ZM11.5 14A2 2 0 1 0 11.5 10 2 2 0 0 0 11.5 14ZM6 10.5L12 2M10 10.5L4 2" },
  undo: { w: 16, h: 16, d: "M5.5 3L2.5 6 5.5 9M2.5 6H10C12 6 13.5 7.5 13.5 9.5 13.5 11.5 12 13 10 13H7" },
  redo: { w: 16, h: 16, d: "M10.5 3L13.5 6 10.5 9M13.5 6H6C4 6 2.5 7.5 2.5 9.5 2.5 11.5 4 13 6 13H9" },
  plus: { w: 16, h: 16, d: "M8 3V13M3 8H13" },
  export: { w: 16, h: 16, d: "M8 10.5V2M4.5 5.5L8 2 11.5 5.5M2.5 10V14H13.5V10" },
  // the kinds (И-15 and the shtorka)
  image: { w: 16, h: 16, d: "M2 2.5H14V13.5H2ZM2 11L6 7.5 9 10 11 8.5 14 11M10.5 5.5h.1" },
  gif: { w: 16, h: 16, d: "M2 2.5H14V13.5H2ZM5 6.5V9.5M7.5 6.5H10.5M7.5 8H9.5M7.5 6.5V9.5" },
  video: { w: 16, h: 16, d: "M2 4H11V12H2ZM11 7L14.5 5V11L11 9" },
  audio: { w: 16, h: 16, d: "M6 12.5A2 2 0 1 1 2 12.5 2 2 0 0 1 6 12.5ZM6 12.5V2.5L13.5 1.5V10.5M13.5 10.5A2 2 0 1 1 9.5 10.5 2 2 0 0 1 13.5 10.5Z" },
  pdf: { w: 16, h: 16, d: "M3.5 1.5H9.5L12.5 4.5V14.5H3.5ZM9.5 1.5V4.5H12.5M6.5 12.5V7.5H8.6C9.6 7.5 10.3 8.2 10.3 9.1 10.3 10 9.6 10.7 8.6 10.7H6.5" },
  doc: { w: 16, h: 16, d: "M3.5 1.5H9.5L12.5 4.5V14.5H3.5ZM9.5 1.5V4.5H12.5M5.5 7.5H10.5M5.5 10H10.5M5.5 12.5H8.5" },
  sheet: { w: 16, h: 16, d: "M2 2.5H14V13.5H2ZM2 6H14M2 9.75H14M6.5 2.5V13.5" },
  slides: { w: 16, h: 16, d: "M1.5 2.5H14.5V10.5H1.5ZM8 10.5V12.5M5.5 14.5L8 12.5 10.5 14.5M4.5 8L6.75 5.75 8.75 7.25 11.5 4.5" },
  merge: { w: 16, h: 16, d: "M6 1.5H11.5L14 4V11.5M3.5 4H9L11.5 6.5V14.5H3.5ZM5.5 9.5H9.5M5.5 12H8" },
  // the converter: two arrows going round
  convert: { w: 16, h: 16, d: "M13.5 7A5.5 5.5 0 0 0 3.6 4.6M2.5 9A5.5 5.5 0 0 0 12.4 11.4M3.2 1.8V4.9H6.3M12.8 14.2V11.1H9.7" },
  // «Open in LuxCast»: a square with an arrow out of its corner (DesignHub, 28.11)
  open: { w: 16, h: 16, d: "M7 2.5H2.5V13.5H13.5V9M9.5 2.5H13.5V6.5M13.5 2.5L7.5 8.5" },
  // a file going down into a tray (the drop zone, 24 across)
  drop: { w: 22, h: 22, d: "M11 1V13M6.5 8.5L11 13 15.5 8.5M1 14V20H21V14" },
  folder: { w: 13, h: 10.5, d: "M0 0H4.5L6 1.5H13V10.5H0Z" },
  arrow: { w: 12, h: 8, d: "M0 4H11.5M8 0.5L11.5 4 8 7.5" },
  check: { w: 11, h: 9, d: "M1 5l3 3 6-7", sw: 2 },
  x: { w: 8, h: 8, d: "M8 0L0 8M0 0L8 8" },
  gear: { w: 16, h: 16, d: "M2 5H14M2 11H14M5.5 3V7M10.5 9V13" },
  // the window's own buttons (as the hub's header: thin, 10 px)
  minus: { w: 10, h: 1, d: "M0 0.5H10", sw: 1.2 },
  close: { w: 10, h: 10, d: "M0 0L10 10M10 0L0 10", sw: 1.2 },
};

/** An icon as an SVG string (for pages without React), `size` px high. */
export function svg(name: string, size = 16): string {
  const i = ICONS[name];
  const box = iconBox(name);
  if (!i || !box) return "";
  const k = size / box.h;
  const dash = i.dash ? ` stroke-dasharray="${i.dash}"` : "";
  const fill = i.fill ? `<path d="${i.fill}" fill="currentColor"/>` : "";
  return `<svg class="ico" width="${+(box.w * k).toFixed(2)}" height="${size}" viewBox="${-box.pad} ${-box.pad} ${box.w} ${box.h}" aria-hidden="true"><path d="${i.d}" fill="none" stroke="currentColor" stroke-width="${box.sw}" stroke-linecap="round" stroke-linejoin="round"${dash}/>${fill}</svg>`;
}

/** The drawn size of an icon: its own size plus its line, so the line is never cut. */
export function iconBox(name: string): { w: number; h: number; pad: number; sw: number } | null {
  const i = ICONS[name];
  if (!i) return null;
  const sw = i.sw ?? 1.4;
  return { w: +(i.w + sw).toFixed(2), h: +(i.h + sw).toFixed(2), pad: sw / 2, sw };
}
