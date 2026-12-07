export function canTakeFocus(el: Element | null): el is HTMLElement {
  return (
    el instanceof HTMLElement &&
    el !== document.body &&
    el.isConnected &&
    !el.closest("[inert]")
  );
}

// Screens mark their heading or main with data-landing; the last live one in the document is the one on top.
export function focusScreen() {
  [...document.querySelectorAll("[data-landing]")]
    .filter(canTakeFocus)
    .at(-1)
    ?.focus({ preventScroll: true });
}
