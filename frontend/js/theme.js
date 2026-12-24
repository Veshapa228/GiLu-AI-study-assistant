// Light/dark theme (FR-UI-1). The initial theme is applied by js/boot.js before first paint;
// this module handles switching and following the operating-system preference.

import { readPreference, writePreference } from './utils/storage.js';

const STORAGE_KEY = 'ui-theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

export function getTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.dispatchEvent(new CustomEvent('app:themechange', { detail: { theme } }));
}

/** Switch theme and remember the explicit choice in this browser. */
export function toggleTheme() {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  writePreference(STORAGE_KEY, next);
  applyTheme(next);
}

/** Follow operating-system theme changes until the user makes an explicit choice. */
export function followSystemTheme() {
  darkQuery.addEventListener('change', (event) => {
    const saved = readPreference(STORAGE_KEY);
    if (saved !== 'light' && saved !== 'dark') applyTheme(event.matches ? 'dark' : 'light');
  });
}

/** The saved choice: 'light', 'dark', or 'system' (follow the device). */
export function getThemePreference() {
  const saved = readPreference(STORAGE_KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

/** Settings → Appearance: pick light, dark, or follow the device. */
export function setThemePreference(choice) {
  if (choice === 'light' || choice === 'dark') {
    writePreference(STORAGE_KEY, choice);
    applyTheme(choice);
    return;
  }
  writePreference(STORAGE_KEY, 'system');
  applyTheme(darkQuery.matches ? 'dark' : 'light');
}

// --- text size ------------------------------------------------------------------------------

const TEXT_SIZE_KEY = 'ui-text-size';

/** The saved text size: 'normal', 'large' or 'larger'. */
export function getTextSize() {
  const saved = readPreference(TEXT_SIZE_KEY);
  return saved === 'large' || saved === 'larger' ? saved : 'normal';
}

/** Settings → Appearance: sizes are in rem, so the whole site follows the root size. */
export function setTextSize(size) {
  writePreference(TEXT_SIZE_KEY, size);
  if (size === 'normal') delete document.documentElement.dataset.textSize;
  else document.documentElement.dataset.textSize = size;
}
