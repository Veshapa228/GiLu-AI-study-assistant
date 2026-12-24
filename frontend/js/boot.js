// Classic (non-module) script loaded in <head> without `defer`: it runs before the page is
// painted, so the saved or system theme applies immediately instead of flashing the light theme.
// Keep the storage keys and logic in sync with js/theme.js.
(() => {
  let theme = null;
  let textSize = null;
  try {
    theme = window.localStorage.getItem('ui-theme');
    textSize = window.localStorage.getItem('ui-text-size');
  } catch {
    // Storage can be unavailable (privacy settings); fall back to the system preference.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
  if (textSize === 'large' || textSize === 'larger') {
    document.documentElement.dataset.textSize = textSize;
  }
})();
