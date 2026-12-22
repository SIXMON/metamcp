/**
 * Copies text to the clipboard; false when the browser does not allow it.
 * `navigator.clipboard` only exists on HTTPS and localhost, while MetaMCP is
 * often served over plain HTTP on a local network: the older command, which
 * copies a selection, still works there.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission refused, or the page lost the focus
    }
  }

  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.position = "fixed";
  field.style.opacity = "0";
  // Inside an open dialog when there is one: it keeps the focus to itself
  const parent =
    document.activeElement?.closest("[role=dialog]") ?? document.body;
  const focused = document.activeElement;
  parent.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
}
