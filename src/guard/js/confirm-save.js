// Shows the visitor what the assistant wants to save, value by value, before it is saved.
import { SETTING_PROPERTIES } from "./offer-schema.js";

const plain = value => value === null ? "not set" : value === true ? "yes" : value === false ? "no" : String(value);

export function confirmSave(changed, signal) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "save-review-title");
    const title = document.createElement("h2");
    title.id = "save-review-title";
    title.textContent = "Save these costs?";
    title.tabIndex = -1;
    title.autofocus = true;
    const text = document.createElement("p");
    text.textContent = "They are saved in this browser and used for your next checks. You can undo it.";
    const list = document.createElement("dl");
    for (const { key, before, after } of changed) {
      const term = document.createElement("dt");
      term.textContent = SETTING_PROPERTIES[key].description.replace(/\.$/, "");
      const value = document.createElement("dd");
      value.textContent = `${plain(after)} (was ${plain(before)})`;
      list.append(term, value);
    }
    const save = document.createElement("button");
    save.textContent = "Save these costs";
    save.addEventListener("click", () => dialog.close("confirm"));
    const keep = document.createElement("button");
    keep.className = "assistant-decline";
    keep.textContent = "Keep the old ones";
    keep.addEventListener("click", () => dialog.close("decline"));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "confirm"); });
    signal?.addEventListener("abort", () => dialog.close("decline"), { once: true });
    dialog.append(title, text, list, save, keep);
    document.body.append(dialog);
    dialog.showModal();
  });
}
