# Design System, Theming & UI Primitives

> Describes v1.19.0.
>
> **Code locations:**
> - Theme logic: `src/lib/theme.ts`, `src/hooks/useTheme.ts`
> - Tokens and utilities: `src/assets/tailwind.css`, `tailwind.config.js`
> - Primitives: `src/components/ui/`

The design principles every change should follow are set out in the project's agent guidelines. They are kept locally and not tracked in git. In summary:

- shadcn first;
- semantic tokens instead of hard-coded colors;
- `cva` for variants;
- the three-tier scrollable card layout;
- accessibility as part of the implementation.

---

## 1. Themes

`THEME_PALETTES` (`src/lib/theme.ts`) defines **9 palettes**:

| id | Name | Category | Background | Accent |
|---|---|---|---|---|
| `midnight` | Midnight | dark | `#131316` | `#585bf0` |
| `obsidian` | Obsidian | dark | `#0a0a0d` | `#7c4deb` |
| `nord` | Nordic Aurora | dark | `#0f1513` | `#10b981` |
| `ocean` | Cyber Ocean | dark | `#0f141c` | `#06b6d4` |
| `amber` | Sunset Charcoal | dark | `#141210` | `#f59e0b` |
| `light` | Studio | light | `#f3f4f7` | `#4b42e4` |
| `paper` | Warm Linen | light | `#f5f1ea` | `#bf4908` |
| `frost` | Glacial Mist | light | `#edf4f3` | `#0c7a70` |
| `rose` | Porcelain Rosé | light | `#f7eff1` | `#db1440` |

### Modes

- **`ThemeMode`** is `'system' | 'dark' | 'light' | <palette id>`.
- **Default:** `midnight`.
- **`dark`** is a legacy alias for `midnight`.
- **`system`** resolves to `midnight` or `light` from `prefers-color-scheme`, and re-applies when the OS setting changes.

### Where themes are chosen

- the popup header dropdown;
- the dashboard header dropdown;
- the grid in Settings → Appearance.

### How a theme is applied

`applyThemeToDOM()` does three things on `<html>`:

- sets `data-theme=<palette>`;
- toggles the `.dark` class;
- sets `color-scheme`.

### Persistence

- **Written to:** `localStorage['twotab_theme_mode']` and `chrome.storage.local['twotab_theme_mode']`.
- **Read from:** localStorage first, then chrome.storage, then the default.
- **Live sync:** `useTheme` listens to `chrome.storage.onChanged`, so a change in the popup applies in open dashboards, and vice versa.

### Related appearance preferences

These are stored in `twotab_user_preferences`; see [data_schema.md](data_schema.md#3-user-preferences-twotab_user_preferences).

| Preference | Effect |
|---|---|
| `oledBlack` | Adds `html.oled-true-black`. Dark backgrounds become `#000` and surfaces become neutral grey, which also neutralises the tinted dark themes |
| `uiScale` | `data-ui-scale` sets the root font size: 13 / 14 / 15.5 px. Every text size is a rem step (`text-2xs` 11 px, `text-xs` 12 px, `text-sm` 13 px at Standard), so it reaches all text. Fixed sizes such as `text-[10px]` fail `designTokens.test.ts` |
| `enableFilmGrain` | Toggles the noise overlay |
| `ambientGlow` | Background glow intensity |
| `faviconStyle` | Favicon rendering |
| `cardDensity` | Card layout |

The dashboard **and** the popup mirror `uiScale` and `oledBlack` to localStorage (`twotab_ui_scale`, `twotab_oled`) for the pre-paint script.

### Pre-paint script (`public/theme-init.js`)

`popup/index.html` and `tabs/index.html` load `<script src="/theme-init.js"></script>` synchronously in `<head>`.

**What it does**
- Reads the localStorage mirrors.
- Sets `data-theme`, `data-ui-scale`, `.dark`, `.oled-true-black` and `color-scheme` before the first paint, so dark themes do not flash light.

**Why it is an external file**
- The MV3 extension CSP (`script-src 'self'`) blocks inline scripts.

**Keeping it in sync**
- Its `DARK_PALETTES` list must match the dark entries of `THEME_PALETTES`.
- `src/lib/theme.test.ts` checks this, and also checks that neither page reintroduces an inline script.

**Dormant page**
- The placeholder page loads the same script and has its own small copy of the theme colours, because a restore can open hundreds of them. `dormant.test.ts` checks that the copy matches `tailwind.css`.

---

## 2. Circular "ripple" theme transition

`useTheme().setThemeMode(mode, eventOrPoint?)` (`src/hooks/useTheme.ts`):

1. **Fallback.** If `document.startViewTransition` is unavailable, or the user prefers reduced motion, apply the theme immediately with no animation.
2. **Choose the ripple origin**, using the first of these that applies:
   - the clicked swatch or icon centre;
   - explicit `{clientX, clientY}` coordinates;
   - the theme button;
   - the top-right corner.
3. **Compute the end radius:** the distance to the farthest viewport corner.
4. Add `theme-transitioning` to `<html>`.
5. Call `startViewTransition(() => flushSync(apply))`.
6. On `ready`, animate the reveal:

   ```js
   documentElement.animate({ clipPath: [circle(0), circle(R)] }, {
     duration: 1000,
     easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
     pseudoElement: '::view-transition-new(root)',
   })
   ```

7. Remove `theme-transitioning` when the animation finishes or errors.
8. Persist the mode. This happens on both paths, with or without the animation.

Supporting CSS lives at the end of `tailwind.css`:

- Chromium's default group animation is disabled (`::view-transition-group(root) { animation: none }`).
- The image pair is isolated.
- The old and new snapshots get `mix-blend-mode: normal; height: 100%; overflow: clip`.
- `html.theme-transitioning *` gets `transition: none !important`, so component transitions don't fight the ripple.
- Storage-driven theme changes are ignored while `theme-transitioning` is present. They are dropped, not queued.

---

## 3. Design tokens

**How tokens are defined**

- Tokens are HSL triplets defined as CSS variables, and used through `hsl(var(--token))` in `tailwind.config.js`.
- `darkMode: ['class']`.
- `--radius: 0.75rem`.

**Available tokens**

| Group | Tokens |
|---|---|
| Surfaces | `background`, `card`, `popover`, `muted`, `secondary`, `accent` (each with `-foreground`) |
| Actions | `primary`, `destructive` (with `-foreground`) |
| Status (beyond stock shadcn) | `success`, `warning`, `info` (with `-foreground`) |
| Tool categories | `archive` (orange: archiving in Stale Tabs), `highlight` (violet: secondary emphasis such as small collections, "Largest Collection" and unreachable links) (with `-foreground`) |
| Lines and focus | `border`, `input`, `ring` |

**Coloured text.** Each hue has a second value for text and icons (`--primary-text`, `--warning-text`…), used by `text-primary`, `text-warning` and so on through `textColor` in `tailwind.config.js`. It has at least 4.5:1 contrast on every surface and on the hue's own tint (`bg-primary/15 text-primary`), which the hue itself does not. `bg-`, `border-` and `ring-` keep using the hue. Do not fade muted text (`text-muted-foreground/70`): it is already at the limit. `src/assets/designTokens.test.ts` checks all of this for the nine themes.

Raw Tailwind palette classes (`text-blue-400`, `bg-orange-600`…) are not used: they ignore the theme and need `dark:` twins. `src/assets/designTokens.test.ts` fails on any new one, and checks that every theme defines every status and category token. If a colour has no token yet, add one to every theme block and to `tailwind.config.js`.

**Theme selectors in `tailwind.css`**

| Selector | Theme |
|---|---|
| `:root, [data-theme="light"]` | Light (the default) |
| `[data-theme="paper"]`, `frost`, `rose` | The other light themes |
| `.dark, [data-theme="midnight"]` | Midnight |
| `[data-theme="obsidian"]`, `nord`, `ocean`, `amber` | The other dark themes |
| `html.oled-true-black…` | OLED overrides |

**Font**

- The stack is `Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, …`.
- Inter is used when it is installed locally. No web font is downloaded; the Google Fonts import was removed for privacy.

### Custom utility classes (plain CSS in `tailwind.css`)

| Class | Purpose |
|---|---|
| `.custom-scrollbar`, `.no-scrollbar` | Thin, or hidden, scrollbars |
| `.scroll-fade-bottom` | Mask fade that signals more content below |
| `.favicon-monochrome` | Greyscale favicons |
| `.shadow-apple-card(-hover)`, `.card-surface-elevated`, `.shadow-apple-popover`, `.shadow-popup-card(-hover)` | Elevation system |
| `.glass-macos-sidebar/-deck/-header`, `.transition-sidebar` | Sidebar surfaces and the 200 ms collapse transition |
| `.bg-noise-grain` | Film grain |
| `.animate-dashboard-in`, `.animate-card-cascade` (staggered by `--stagger-index`), `.animate-toast`, `.animate-float` | Entrance and feedback motion |
| `.card-interactive`, `.btn-spring`, `.tab-row-hover` | Hover and press micro-interactions |

**Reduced motion**

Under `prefers-reduced-motion: reduce`, the stylesheet disables:

- the cascade, toast and float animations;
- the hover transforms;
- the sidebar transition.

Components also honour reduced motion in code:

- The Inspector skips its morph and closes instantly.
- Long card names truncate instead of scrolling.
- The theme ripple is skipped.

### Tailwind configuration notes

- **Version.** The build runs **Tailwind 3.4.19** through PostCSS (`tailwindcss` + `autoprefixer`).
- **Extensions.** `tailwind.config.js` adds:
  - `boxShadow.xs` / `boxShadow['2xs']`, so the `shadow-xs` / `shadow-2xs` classes used across the UI generate CSS;
  - `transitionTimingFunction['out-apple']`, so `data-[state=open]:ease-out-apple` in `dialog.tsx` works.
- **Status colors.** Use the `success`, `warning` and `destructive` tokens, with their `-foreground` pairs, rather than raw emerald/amber/rose classes.
- **Group tag colors.** These come from `src/lib/colors.ts`: `TAB_GROUP_COLORS` and `TAB_GROUP_COLOR_HSL`. This is the single palette shared by the filter, the cards, the Inspector, the Tools and the AI preview.

---

## 4. UI primitives (`src/components/ui`)

shadcn configuration (`components.json`):

- style `default`
- base color `slate`
- CSS variables on
- aliases: `@/components`, `@/lib/utils`, `@/components/ui`, `@/hooks`

`cn()` is `twMerge(clsx(...))`.

- `switch.tsx` has shadcn's Switch API and look (`checked`, `onCheckedChange`, `data-state`) on a native `<button role="switch">`, so no Radix package is needed. Every on/off setting uses it; give each one an `aria-label` and point `aria-describedby` at its description.

| Primitive | Customisation |
|---|---|
| `button.tsx` | Standard variants (`default`, `destructive`, `outline`, `secondary`, `ghost`, `link`) and sizes (`default`, `sm`, `lg`, `icon`), **plus** a `group` cva variant: `splitLeft` / `splitRight`, used for the Save split buttons |
| `badge.tsx` | Adds an `indigo` variant (primary-tinted) |
| `dialog.tsx` | Blurred overlay, `rounded-2xl`, slide-from-bottom, 300 ms |
| `alert-dialog.tsx`, `dropdown-menu.tsx`, `accordion.tsx`, `card.tsx`, `input.tsx`, `scroll-area.tsx`, `separator.tsx` | Stock shadcn |

Composite components built on these:

- `TabGroupInspectorModal` is a custom overlay with dialog semantics implemented by hand:
  - `role="dialog"`, `aria-modal` and `aria-labelledby`;
  - a Tab-key focus trap, and focus restored to the opener on close;
  - a nested `role="alertdialog"` for delete confirmation.
- The four Tools.
- The semantic dialogs.
- `HelpCenterView`.

---

## 5. Help Center

`src/components/help/`:

- **`helpData.ts`** holds all content:
  - 7 categories
  - 18 guides, each with what / how / expect, plus optional steps, a pro tip and a CTA
  - 14 shortcut rows (saving, dashboard, Inspector)
  - 5 context-menu cards
  - 14 FAQs
- **`searchHelpContent()`** uses the same word search as the rest of TwoTab (`createMatcher()` in `src/lib/textSearch.ts`) over titles, summaries, the three guide sections, steps, pro tips and keywords. Every word has to appear somewhere in an entry; filler words such as "how do I" are ignored. There is no ranking.
- **`HelpCenterView.tsx`** renders:
  - a hero with the version;
  - search;
  - category pills;
  - "Core Workflows" cards;
  - guide cards;
  - the shortcut table;
  - context-menu cards;
  - an FAQ accordion.

  CTAs call `onNavigate(view)` to jump to Dashboard, Archive, Recently Closed, Tools or Settings. A Tools guide opens the tool it describes (`actionTool`).

The Help Center content was rewritten to match the product during the audit remediation. Update it in the same change whenever behaviour changes; the product guidelines treat help content as part of the feature. The Core Workflows card reads the live save shortcut with `useCommandShortcuts()`.
