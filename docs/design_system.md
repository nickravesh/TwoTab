# Design System, Theming & UI Primitives

> Verified against **v1.17.0** (commit `e9a416c`).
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
| `midnight` | macOS Midnight | dark | `#131316` | `#585bf0` |
| `obsidian` | Raycast Obsidian | dark | `#0a0a0d` | `#7c4deb` |
| `nord` | Nordic Aurora | dark | `#0f1513` | `#10b981` |
| `ocean` | Cyber Ocean | dark | `#0f141c` | `#06b6d4` |
| `amber` | Sunset Charcoal | dark | `#141210` | `#f59e0b` |
| `light` | macOS Studio | light | `#f3f4f7` | `#4b42e4` |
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
- the grid in Settings → Appearance & Curated Themes.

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
| `uiScale` | `data-ui-scale` sets the root font size: 13 / 14 / 15.5 px |
| `enableFilmGrain` | Toggles the noise overlay |
| `ambientGlow` | Background glow intensity |
| `faviconStyle` | Favicon rendering |
| `cardDensity` | Card layout |

The dashboard mirrors `uiScale` and `oledBlack` to localStorage (`twotab_ui_scale`, `twotab_oled`) for the pre-paint script. The popup only reads them.

### Pre-paint script

Both `popup/index.html` and `tabs/index.html` contain an inline `<script>`. It reads the localStorage mirrors and sets the theme attributes before React mounts, to avoid a flash.

> ⚠️ The MV3 CSP is `script-src 'self'`, and the built HTML still contains the script inline. Chrome blocks inline scripts on extension pages, so this script most likely never runs in the packaged extension. The theme is then applied after React mounts, by `useTheme`. The script also hard-codes its own list of dark palette IDs.

The dormant placeholder page is not themed. It uses fixed dark colors.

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
| Lines and focus | `border`, `input`, `ring` |

**Theme selectors in `tailwind.css`**

| Selector | Theme |
|---|---|
| `:root, [data-theme="light"]` | Light (the default) |
| `[data-theme="paper"]`, `frost`, `rose` | The other light themes |
| `.dark, [data-theme="midnight"]` | Midnight |
| `[data-theme="obsidian"]`, `nord`, `ocean`, `amber` | The other dark themes |
| `html.oled-true-black…` | OLED overrides |

**Font**

- The font is **Inter**, loaded with an `@import` from Google Fonts at the top of `tailwind.css`.
- That means a network request every time a page opens (see [privacy_and_network.md](privacy_and_network.md)).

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

- the cascade, toast, float and pulse animations;
- the hover transforms;
- the sidebar transition.

The Inspector's FLIP morph and the marquee are **not** covered.

**Unused CSS**

`.bg-ambient-glow`, `.animate-pulse-isolated`, `modalSpringIn/Out` and `animate-fade-in-up`.

### Tailwind version note

- The build runs **Tailwind 3.4.19**: `postcss.config.js` uses `tailwindcss` and `autoprefixer`, and the CSS uses `@tailwind` directives.
- `@tailwindcss/postcss` v4 is installed as a devDependency but is not used.
- The v4-only utilities `shadow-xs` (about 78 uses) and `shadow-2xs` (about 25 uses) therefore generate **no CSS**.
- The variant `data-[state=open]:ease-out-apple` in `dialog.tsx` is also a no-op.

---

## 4. UI primitives (`src/components/ui`)

shadcn configuration (`components.json`):

- style `default`
- base color `slate`
- CSS variables on
- aliases: `@/components`, `@/lib/utils`, `@/components/ui`, `@/hooks`

`cn()` is `twMerge(clsx(...))`.

| Primitive | Customisation |
|---|---|
| `button.tsx` | Standard variants (`default`, `destructive`, `outline`, `secondary`, `ghost`, `link`) and sizes (`default`, `sm`, `lg`, `icon`), **plus** a `group` cva variant: `splitLeft` / `splitRight`, used for the Save split buttons |
| `badge.tsx` | Adds an `indigo` variant (primary-tinted) |
| `dialog.tsx` | Blurred overlay, `rounded-2xl`, slide-from-bottom, 300 ms |
| `alert-dialog.tsx`, `dropdown-menu.tsx`, `accordion.tsx`, `card.tsx`, `input.tsx`, `scroll-area.tsx`, `separator.tsx` | Stock shadcn |

Composite components built on these:

- `TabGroupInspectorModal` is a custom overlay, **not** a Radix Dialog, so it has no built-in focus trap or `role="dialog"`.
- The four Tools.
- The semantic dialogs.
- `HelpCenterView`.

---

## 5. Help Center

`src/components/help/`:

- **`helpData.ts`** holds all content:
  - 7 categories
  - 16 guides, each with what / how / expect, plus optional steps, a pro tip and a CTA
  - 9 shortcut rows
  - 4 context-menu cards
  - 13 FAQs
- **`searchHelpContent()`** does case-insensitive substring matching over titles, summaries, the three guide sections and keywords. There is no ranking.
- **`HelpCenterView.tsx`** renders:
  - a hero with the version;
  - search;
  - category pills;
  - "Core Workflows" cards;
  - guide cards;
  - the shortcut table;
  - context-menu cards;
  - an FAQ accordion.

  CTAs call `onNavigate(view)` to jump to Dashboard, Archive, Recently Closed, Tools or Settings.

The Help Center content has drifted from the code. See [known_issues.md](known_issues.md#help-center-content-drift) before relying on it, and update it whenever behaviour changes. The product guidelines treat help content as part of the feature.
