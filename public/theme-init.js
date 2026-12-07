/*
 * TwoTab pre-paint theme bootstrap.
 *
 * Runs synchronously in <head> before the first paint so dark themes, OLED
 * mode and UI scale apply without a light flash. It must be an external file:
 * Manifest V3's extension CSP (script-src 'self') blocks inline scripts.
 *
 * Reads the localStorage mirrors written by src/lib/theme.ts and the
 * dashboard/popup (twotab_theme_mode, twotab_ui_scale, twotab_oled).
 * DARK_PALETTES must list every palette with category "dark" in
 * THEME_PALETTES (src/lib/theme.ts); a unit test enforces this.
 */
(function () {
  var DARK_PALETTES = ['midnight', 'obsidian', 'nord', 'ocean', 'amber'];
  try {
    var root = document.documentElement;
    var mode = 'midnight';
    var uiScale = 'standard';
    var oled = false;
    if (typeof localStorage !== 'undefined') {
      mode = localStorage.getItem('twotab_theme_mode') || mode;
      uiScale = localStorage.getItem('twotab_ui_scale') || uiScale;
      oled = localStorage.getItem('twotab_oled') === 'true';
    }

    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var isDark = mode === 'dark' || DARK_PALETTES.indexOf(mode) !== -1 || (mode === 'system' && prefersDark);

    var palette = mode;
    if (mode === 'system') palette = isDark ? 'midnight' : 'light';
    else if (mode === 'dark') palette = 'midnight';

    root.setAttribute('data-theme', palette);
    root.setAttribute('data-ui-scale', uiScale);
    root.classList.toggle('dark', isDark);
    root.classList.toggle('oled-true-black', isDark && oled);
    root.style.colorScheme = isDark ? 'dark' : 'light';
  } catch (e) {
    /* Theme is applied again by React (useTheme) after mount. */
  }
})();
