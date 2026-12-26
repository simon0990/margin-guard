// Keeps the seller's cost settings in this browser, with the set before it, so a save can
// be undone. Nothing here leaves the device.

const KEY = "margin-guard:settings:v1";

export class SettingsStore {
  constructor(storage) { this.storage = storage; }

  read() {
    try {
      const saved = JSON.parse(this.storage.getItem(KEY));
      if (saved && typeof saved === "object") return { current: saved.current ?? null, history: Array.isArray(saved.history) ? saved.history : [] };
    } catch { /* A damaged or blocked store reads as empty. */ }
    return { current: null, history: [] };
  }

  save(settings) {
    const { current, history } = this.read();
    this.storage.setItem(KEY, JSON.stringify({ current: settings, history: [...history, current].slice(-10) }));
  }

  /** Go back one save. Returns false when there is nothing to undo. */
  undo() {
    const { history } = this.read();
    if (!history.length) return false;
    const previous = history.at(-1);
    this.storage.setItem(KEY, JSON.stringify({ current: previous, history: history.slice(0, -1) }));
    return true;
  }
}
