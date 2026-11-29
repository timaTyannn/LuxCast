/**
 * `LuxCast.exe --selftest windows`: the main window and the editor open hidden, with their real labels
 * (so their real permissions), and each tries what its title bar does: being dragged, and closing. The
 * result goes out in the page's title (the shell reads it); then the window closes itself. Nothing shows.
 */
import { getCurrentWindow } from "@tauri-apps/api/window";

export async function winTest(): Promise<void> {
  const w = getCurrentWindow();
  const r: Record<string, string> = { label: w.label };
  const attempt = async (name: string, f: () => Promise<unknown>): Promise<void> => {
    try {
      await f();
      r[name] = "ok";
    } catch (e) {
      r[name] = String(e);
    }
  };
  // what a press on the title bar does (data-tauri-drag-region calls the same)
  await attempt("startDragging", () => w.startDragging());
  // the drag region's own script: a press on an element marked with the attribute
  const bar = document.createElement("div");
  bar.setAttribute("data-tauri-drag-region", "");
  bar.style.cssText = "position:fixed;left:0;top:0;width:200px;height:40px";
  document.body.append(bar);
  bar.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, buttons: 1, detail: 1, clientX: 50, clientY: 20 }));
  r.region = "pressed";
  document.title = `WINTEST ${JSON.stringify(r)}`;
  await new Promise((res) => setTimeout(res, 400));
  await w.close().catch((e: unknown) => {
    document.title = `WINTEST ${JSON.stringify({ ...r, close: String(e) })}`;
  });
}
