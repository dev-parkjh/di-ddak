export type Theme = 'light' | 'dark';

const themePreference = 'di-ddak-theme';

export function readTheme(): Theme | null {
  try {
    const theme = window.localStorage.getItem(themePreference);
    if (theme === 'light' || theme === 'dark') return theme;
  } catch {
    // Follow the OS when storage is unavailable.
  }
  return null;
}

export function applyTheme(theme: Theme | null) {
  if (theme === null) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  try {
    window.localStorage.setItem(themePreference, theme);
  } catch {
    // The choice still applies for this session.
  }
}
