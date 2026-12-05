export const IS_MAC: boolean =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(
    `${navigator.platform || ""} ${navigator.userAgent || ""}`
  );

export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";
export const ALT_KEY = IS_MAC ? "⌥" : "Alt";

/** Formats a desktop keyboard shortcut cleanly for macOS (⌘ / ⌥) or Windows/Linux (Ctrl+ / Alt+). */
export function fmtShortcut(shortcut: string): string {
  if (!IS_MAC) return shortcut;
  return shortcut
    .replace(/Ctrl\+Shift\+/gi, "⌘⇧")
    .replace(/Ctrl\+⇧\+/gi, "⌘⇧")
    .replace(/Ctrl\+/gi, "⌘")
    .replace(/Alt\+/gi, "⌥")
    .replace(/Shift\+/gi, "⇧");
}
