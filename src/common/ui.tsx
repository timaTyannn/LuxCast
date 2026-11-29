/**
 * Shared pieces of LuxCast's interface: icons, the mark, and Lux's LUX/Button keys (styles: theme.css).
 */
import { ICONS, iconBox } from "./icons.ts";

export function Icon({ name, className = "", scale = 1 }: { name: string; className?: string; scale?: number }) {
  const i = ICONS[name];
  const box = iconBox(name);
  if (!i || !box) return null;
  return (
    <svg className={`ico ${className}`} width={box.w * scale} height={box.h * scale} viewBox={`${-box.pad} ${-box.pad} ${box.w} ${box.h}`} aria-hidden="true">
      <path d={i.d} fill="none" stroke="currentColor" strokeWidth={box.sw} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={i.dash} />
      {i.fill ? <path d={i.fill} fill="currentColor" /> : null}
    </svg>
  );
}

/** LuxCast's mark: the four corners that frame a recording around Lux's spark (as the app icon). */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none" stroke="#ede8e1" strokeWidth="2.2" strokeLinecap="round">
        <path d="M2 8.5V6a2.5 2.5 0 0 1 2.5-2.5H7" />
        <path d="M17 3.5h2.5A2.5 2.5 0 0 1 22 6v2.5" />
        <path d="M22 15.5V18a2.5 2.5 0 0 1-2.5 2.5H17" />
        <path d="M7 20.5H4.5A2.5 2.5 0 0 1 2 18v-2.5" />
      </g>
      <path d="M12 7.2c.25 2.4 2.1 4.3 4.6 4.8-2.5.5-4.35 2.4-4.6 4.8-.25-2.4-2.1-4.3-4.6-4.8 2.5-.5 4.35-2.4 4.6-4.8Z" fill="#e09d69" />
    </svg>
  );
}

/** Arrows as the hub draws them: a chevron 6 × 3.5, 1.4 px, on a key of its own. */
const ARROW: Record<string, [number, number, string, string]> = {
  "↑": [6, 3.5, "M0 3.5L3 0L6 3.5", "up"],
  "↓": [6, 3.5, "M0 0L3 3.5L6 0", "down"],
  "←": [3.5, 6, "M3.5 0L0 3L3.5 6", "left"],
  "→": [3.5, 6, "M0 0L3.5 3L0 6", "right"],
};

/** One LUX/Button key: `label` is its caption («ENTER», «CTRL+O», «↑»). */
export function Kc({ label, variant = "" }: { label: string; variant?: "" | "ink" | "danger" | "ghost" | "listen" }) {
  const arrow = ARROW[label];
  return (
    <kbd className={`kc${variant ? ` ${variant}` : ""}`} aria-label={arrow ? arrow[3] : label}>
      {arrow ? (
        <svg width={arrow[0] + 1.4} height={arrow[1] + 1.4} viewBox={`-0.7 -0.7 ${arrow[0] + 1.4} ${arrow[1] + 1.4}`} aria-hidden="true">
          <path d={arrow[2]} />
        </svg>
      ) : (
        label
      )}
    </kbd>
  );
}

/** Keys and a caps label after them, 8 px away (LUX/Button). */
export function KeyButton({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span className="btn-key inline-flex items-center gap-2 text-[11px] tracking-[0.08em] uppercase text-paper">
      {keys.map((k) => (
        <Kc key={k} label={k} />
      ))}
      <span>{label}</span>
    </span>
  );
}
