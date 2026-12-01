# Shadrach's Coffee Design System

The shared look and feel for Shadrach's Coffee internal apps. Drop this into
any project as `CLAUDE.md` (or append it to one) and the agent has everything
it needs to build in the same visual language.

Stack assumption: **Tailwind CSS 4** with a React framework. The tokens are
plain CSS custom properties, so the palette and scale port anywhere; only the
utility-class names in §10 and §11 are Tailwind-specific.

---

## 1. Brand colors

Three hues drive the entire system:

| Role | Value | What it does |
|---|---|---|
| Ink | `#171717` | Text in light mode, background in dark mode |
| Paper | `#F2F2F2` | Background in light mode, text in dark mode |
| Accent (Shadrach's red) | `#B2292E` | Buttons, active states, focus rings, highlights |

Plus one adjustment: a **brighter accent for dark mode**. A saturated mid-tone
reads muddy against near-black, so the red lifts from `#B2292E` to `#BE494D`
in dark mode.

Everything else in this document — the neutrals, the scale, the radii, the
shadows — is structural and applies to every app unchanged. If an app ever
needs its own accent, swap only these three hues (plus the dark-mode lift) and
make the dark-mode version lighter and slightly less saturated.

---

## 2. The one rule that will bite you

**Base element styles must live inside `@layer base`.** Unlayered CSS outranks
every rule in a cascade layer, regardless of specificity. A top-level
`button { color: inherit }` will silently beat Tailwind's `@layer utilities` and
kill `text-*`, `font-*`, and `border-*` on every button in the app.

This has already cost real debugging time: red buttons rendered with black
text in light mode while the token was correct the whole time. The bug hid in
dark mode, where the inherited body color happens to be near-white.

Also avoid the `font` shorthand in resets — `font: inherit` silently resets
`font-weight`, so `font-medium` stops working. Use `font-family` and
`font-size` separately.

---

## 3. Theming mechanism

`data-theme="light" | "dark"` on `<html>`, stored in `localStorage`, applied by
an inline script in `<head>` so it lands before first paint. No flash on reload.

```js
// Inline in <head>, before any render.
(function () {
  try {
    var stored = localStorage.getItem('app-theme');
    var theme = stored === 'dark' || stored === 'light'
      ? stored
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
```

In React, read it with `useSyncExternalStore` rather than syncing it into state
with an effect — the DOM attribute is the source of truth, and an effect-based
copy causes a cascading render (and trips the React Compiler lint).

Tailwind 4 needs a custom variant to target it:

```css
@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));
```

Components should rarely need `dark:` — semantic tokens handle it.

---

## 4. Color tokens

Paste this whole block. Components reference **semantic** names
(`--bg-surface`, `--ink-muted`, `--accent`), never raw hex — that is what makes
light and dark a single swap.

```css
:root {
  /* ---- Brand ---- */
  --color-black: #171717;
  --color-white: #f2f2f2;
  --color-red:   #b2292e;

  /* Derived interaction states.
     Hover ≈ 8% darker, active ≈ 18% darker for the accent;
     neutrals shift ~4–10% toward the opposite end. */
  --color-red-hover:        #a4262a;
  --color-red-active:       #922226;
  --color-black-hover:      #2e2e2e;
  --color-black-active:     #414141;
  --color-white-hover:      #e8e8e8;
  --color-white-active:     #dfdfdf;
  --color-red-dark-accent:  #be494d;

  /* ---- Semantic: light ---- */
  --bg:           var(--color-white);
  --bg-surface:   #fbfbfb;   /* cards sit slightly ABOVE the off-white ground */
  --bg-sunken:    #e9e9e9;   /* wells, image placeholders, progress tracks */
  --ink:          var(--color-black);
  --ink-muted:    #6b6b6b;   /* secondary text */
  --ink-faint:    #9a9a9a;   /* metadata, placeholders, idle icons */
  --line:         rgb(23 23 23 / 0.11);
  --line-strong:  rgb(23 23 23 / 0.2);
  --hover:        var(--color-white-hover);
  --active:       var(--color-white-active);
  --accent:       var(--color-red);
  --accent-hover: var(--color-red-hover);
  --accent-active:var(--color-red-active);
  --accent-fg:    #ffffff;                 /* text ON the accent — always white */
  --accent-wash:  rgb(178 41 46 / 0.08);   /* tinted backgrounds */
  --ring:         rgb(178 41 46 / 0.35);   /* focus ring */

  --shadow-sm: 0 1px 2px rgb(23 23 23 / 0.05), 0 1px 3px rgb(23 23 23 / 0.04);
  --shadow-md: 0 2px 4px rgb(23 23 23 / 0.05), 0 8px 24px rgb(23 23 23 / 0.08);
  --shadow-lg: 0 8px 16px rgb(23 23 23 / 0.08), 0 24px 56px rgb(23 23 23 / 0.16);

  /* Opacity used when tinting a status color into a pill background */
  --status-tint: 0.11;
}

[data-theme="dark"] {
  --bg:           var(--color-black);
  --bg-surface:   #1e1e1e;
  --bg-sunken:    #101010;
  --ink:          var(--color-white);
  --ink-muted:    #a3a3a3;
  --ink-faint:    #737373;
  --line:         rgb(242 242 242 / 0.13);
  --line-strong:  rgb(242 242 242 / 0.24);
  --hover:        var(--color-black-hover);
  --active:       var(--color-black-active);
  --accent:       var(--color-red-dark-accent);
  --accent-hover: #c95a5e;
  --accent-active:#d36b6f;
  --accent-fg:    #ffffff;
  --accent-wash:  rgb(190 73 77 / 0.16);
  --ring:         rgb(190 73 77 / 0.45);

  --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.4);
  --shadow-md: 0 2px 4px rgb(0 0 0 / 0.35), 0 8px 24px rgb(0 0 0 / 0.45);
  --shadow-lg: 0 8px 16px rgb(0 0 0 / 0.4), 0 24px 56px rgb(0 0 0 / 0.6);

  --status-tint: 0.18;   /* tints need more opacity to register on dark */
}
```

Note the inversions that are **not** symmetrical:

- Light mode surfaces go **up** toward white (`#fbfbfb` on an `#f2f2f2` ground);
  dark mode surfaces go **up** toward grey (`#1e1e1e` on `#171717`). Raised
  always means lighter.
- Borders are alpha, not solid, so they sit correctly on any surface.
- Dark mode shadows are pure black at higher opacity — tinted shadows disappear
  on dark grounds.

### Status / semantic colors

Pairs, light then dark. Each is used as **text + a tinted background at
`--status-tint`**, never as a solid fill.

| Meaning | Light | Dark |
|---|---|---|
| Neutral / unset | `#8e8e8e` | `#9c9c9c` |
| Info / waiting | `#2563eb` | `#60a5fa` |
| Warning / attention | `#c2410c` | `#fb923c` |
| Pending | `#b45309` | `#fbbf24` |
| Success | `#15803d` | `#4ade80` |
| Success, alternate | `#047857` | `#34d399` |
| Inert / done-and-filed | `#5b6b7c` | `#94a3b8` |

The alternate green exists for cases where two "good" states must coexist —
e.g. "approved, waiting" alongside "completed". It is teal-leaning so the two
separate at pill size. **Avoid needing two of any hue** — at 6px dot size they
blur, and the label ends up doing all the work. Each app should map its own
statuses onto this table rather than inventing new colors.

### Tailwind bridge

```css
@theme inline {
  --color-bg:           var(--bg);
  --color-surface:      var(--bg-surface);
  --color-sunken:       var(--bg-sunken);
  --color-ink:          var(--ink);
  --color-muted:        var(--ink-muted);
  --color-faint:        var(--ink-faint);
  --color-line:         var(--line);
  --color-line-strong:  var(--line-strong);
  --color-hover:        var(--hover);
  --color-active:       var(--active);
  --color-accent:       var(--accent);
  --color-accent-hover: var(--accent-hover);
  --color-accent-active:var(--accent-active);
  --color-accent-fg:    var(--accent-fg);
  --color-accent-wash:  var(--accent-wash);

  --shadow-sm: var(--shadow-sm);
  --shadow-md: var(--shadow-md);
  --shadow-lg: var(--shadow-lg);
}
```

Gives you `bg-surface`, `text-ink`, `text-muted`, `text-faint`, `border-line`,
`bg-accent`, `text-accent-fg`, `hover:bg-hover`, and so on.

---

## 5. Typography

**SF Pro Display**, self-hosted, with a system fallback:

```
-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text",
system-ui, sans-serif
```

`-apple-system` already resolves to SF Pro on Mac and iOS, so the self-hosted
files mainly matter for Windows and Android. (SF Pro's license is scoped to
Apple-platform software — fine for internal tools, but check it before using
this system on anything customer-facing, such as an ordering app.)

Weights used: **300, 400, 500, 600, 700, 900** — in practice almost everything
is 400 / 500 / 600.

```css
body {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  font-feature-settings: "ss01", "cv01";
}
```

### Scale

Deliberately small and dense, with half-pixel steps. Tight tracking on anything
large — the negative values matter more than the sizes.

| Use | Size | Weight | Tracking |
|---|---|---|---|
| Wordmark | 28px | 600 | `-0.03em` |
| Page title | 22px → 26px (md) | 600 | `-0.025em` |
| Panel title | 17px | 600 | `-0.015em` |
| Section heading | 15px | 600 | `-0.01em` |
| **Row / card title** | 14.5px | 500 | `-0.01em` |
| Body, form labels | 13.5px | 400 | — |
| Default UI text | 13px | 400–500 | — |
| Secondary / meta | 12.5px, 12px | 400 | — |
| Eyebrow labels | 11px | 500, `uppercase`, `tracking-wide` | — |
| Counters, badges | 11.5px | 500, `tabular-nums` | — |

Rules that carry the look:

- **`tabular-nums` on every number** that sits in a column or changes in place —
  counters, dates, times, stat tiles. Prevents width jitter.
- **Eyebrow labels** (`11px` / uppercase / `tracking-wide` / `text-faint`) are
  the workhorse for section headers inside panels.
- A row's **metadata matches its title size** when the metadata is the thing
  being scanned (due dates, shift times, totals). Small 11.5px metadata against
  14.5px titles proved unreadable in practice; matching the sizes fixed it.

---

## 6. Radii

| Token | Value | Used for |
|---|---|---|
| `rounded-[5px]` | 5px | Checkboxes |
| `rounded-lg` | 8px | Small buttons, icon buttons, menu items |
| `rounded-[10px]` | 10px | **Inputs, selects, default buttons** |
| `rounded-xl` | 12px | List rows, cards, panels |
| `rounded-2xl` | 16px | Modals, large containers, empty states |
| `rounded-full` | — | Pills, avatars, dots, progress tracks |

The 10px step is the signature — slightly softer than Tailwind's `lg`, not as
round as `xl`. Inputs and their adjacent buttons must share it or the row looks
broken.

---

## 7. Elevation

Three levels, and most of the UI uses none.

| Level | Where |
|---|---|
| `shadow-sm` | Buttons, hovered cards |
| `shadow-md` | Login card, popovers |
| `shadow-lg` | Modals, slide-overs |

Depth comes from **borders and surface lightness**, not shadows. A card is
`bg-surface` + `border-line`; it gains a shadow only on hover, if at all.

---

## 8. Spacing & control sizing

| Thing | Value |
|---|---|
| Default control height | `h-9.5` (38px) — buttons, inputs, selects |
| Small control height | `h-8` (32px) |
| Icon button | `h-8 w-8`, or `w-10` full-height in a row |
| Icon size in text | 14px (`h-3.5`) / 16px (`h-4`) |
| Nav / list icon | 18px |
| Page padding | `px-5` → `px-8` (md) |
| Section gap | `gap-2` between list rows, `gap-3`–`gap-5` between blocks |
| Sidebar width | 17rem |

Inputs are `px-3`; buttons are `px-3` (sm) / `px-4` (md). Any control sitting
next to an input must match `h-9.5`, or the baseline breaks.

These sizes assume a desk or phone in hand. Apps used on a shared counter
tablet or kitchen screen (clock-in kiosk, KDS) should scale controls up for
gloved or quick taps rather than reuse these heights as-is.

**Watch for same-property class conflicts.** `h-9.5` from a base string plus
`h-9` from a caller both land in the stylesheet and the winner depends on
Tailwind's output order, not the class attribute. Remove the override rather
than hoping.

---

## 9. Motion

Fast, small, and mostly entrances. Nothing bounces.

```css
@keyframes fade-in {
  from { opacity: 0; transform: translateY(4px); }
  to   { opacity: 1; transform: none; }
}

@keyframes scale-in {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
  to   { opacity: 1; transform: none; }
}

.animate-fade-in  { animation: fade-in 0.18s ease-out both; }
.animate-scale-in { animation: scale-in 0.2s cubic-bezier(0.16, 1, 0.3, 1) both; }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

- Hover/state transitions: **150ms**, and name the properties
  (`transition-[background-color,border-color,color,opacity]`) rather than
  `transition-all`.
- `fade-in` for inline content (expanding rows, revealed sections).
- `scale-in` for anything that arrives on top (modals, popovers, slide-overs).
- Chevrons rotate 90° over 200ms.
- Progress bars transition `width` over 300ms.

---

## 10. Base layer

```css
@layer base {
  /* MUST stay layered — see §2. */

  * { border-color: var(--line); }   /* so `border` alone is correct everywhere */

  html { color-scheme: light; }
  [data-theme="dark"] { color-scheme: dark; }

  body {
    background: var(--bg);
    color: var(--ink);
    font-family: var(--font-sans);
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    font-feature-settings: "ss01", "cv01";
  }

  ::selection { background: var(--accent); color: var(--accent-fg); }

  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 4px;
  }

  /* font-family/font-size only — never the `font` shorthand */
  input, textarea, select, button {
    font-family: inherit;
    font-size: inherit;
  }

  input[type="date"]::-webkit-calendar-picker-indicator {
    filter: var(--picker-filter, none);
    cursor: pointer;
    opacity: 0.55;
  }
  [data-theme="dark"] { --picker-filter: invert(1); }

  @supports (scrollbar-width: thin) {
    * { scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
  }
}
```

---

## 11. Component recipes

### Button

Base, applied to every variant:

```
inline-flex shrink-0 items-center justify-center font-semibold
transition-[background-color,border-color,color,opacity] duration-150
disabled:pointer-events-none disabled:opacity-45
```

| Variant | Classes |
|---|---|
| primary | `bg-accent text-accent-fg hover:bg-accent-hover active:bg-accent-active shadow-sm border border-transparent` |
| secondary | `bg-surface text-ink border border-line hover:bg-hover active:bg-active shadow-sm` |
| ghost | `text-muted hover:bg-hover hover:text-ink border border-transparent` |

Sizes: `sm` → `h-8 px-3 text-[13px] gap-1.5 rounded-lg` ·
`md` → `h-9.5 px-4 text-sm gap-2 rounded-[10px]`

**Any filled accent button uses `text-accent-fg` (white) at weight 600.** A
destructive confirm reuses the primary treatment — don't invent a red outline
variant with red text; it reads as disabled and fails contrast on the tint.
Primary buttons carry a transparent border so swapping variants doesn't shift
layout by a pixel.

### Status pill

Tinted background from the same color as the text, plus a dot:

```
inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium whitespace-nowrap
sm: px-2 py-0.5 text-[11px]   ·   md: px-2.5 py-1 text-xs
```

```js
style={{
  color: statusColor,
  background: `color-mix(in srgb, ${statusColor} calc(var(--status-tint) * 100%), transparent)`,
}}
```

Dot is `h-1.5 w-1.5` (sm) / `h-2 w-2` (md), `rounded-full`, solid in the status
color. `color-mix` driven by `--status-tint` is what makes one pill component
work in both themes.

### Input / select / textarea

```
w-full rounded-[10px] border border-line bg-surface px-3 text-sm text-ink
placeholder:text-faint transition-colors
focus:border-[color-mix(in_srgb,var(--accent)_55%,transparent)]
focus:outline-none focus:ring-2 focus:ring-[var(--ring)]
```

Height `h-9.5`; textareas use `py-2.5 leading-relaxed resize-y`. Selects need
`appearance-none` plus an inline SVG chevron and `pr-9`.

### List row

The core pattern:

```
group overflow-hidden rounded-xl border bg-surface transition-colors
```

- A **3px full-height colored stripe** down the left edge for category/status.
- Title 14.5px/500, description 12.5px `text-muted`, both `truncate`.
- Hover-revealed actions live **outside** the row's main button (nested buttons
  are invalid HTML): `opacity-100 md:opacity-0 md:group-hover:opacity-100` —
  always visible on touch, revealed on hover on desktop.
- An "attention" state tints the whole row: `background: var(--accent-wash)`
  with `border-color: color-mix(in srgb, var(--accent) 40%, transparent)`.
- Reserve the tint for **one** meaning. Two competing highlight states and the
  signal is gone.

### Modal & slide-over

Overlay: `fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]`.

- **Modal** — `rounded-2xl`, `shadow-lg`, `sm:max-w-lg` / `sm:max-w-2xl`,
  centered at `sm:pt-[8vh]`. On mobile it becomes a bottom sheet:
  `items-end` + `rounded-t-2xl` + full width.
- **Slide-over** — right-side panel `sm:w-[30rem] md:w-[34rem]` with
  `sm:border-l`; bottom sheet on mobile at `max-h-[92dvh]`.
- Both: header with title + close, scrolling body, footer on `bg-surface` with
  a top border. Escape closes, body scroll locks, focus moves into the panel.
- Use a **slide-over** for detail you read while the list stays visible, a
  **modal** for a form that demands completion.

### Navigation

Sidebar on desktop (17rem, `bg-surface`, right border), fixed tab bar on
mobile. The active item gets `bg-hover` plus a **3px accent bar on the left
edge**, and its icon turns accent-colored. Counts render as a pill in
`--accent` with white text.

---

## 12. Rules of thumb

1. **Never a raw hex in a component.** If a value isn't in the token list, add
   it to the token list.
2. **Semantic over literal.** `--bg-surface`, not `--grey-50`. The name should
   survive a rebrand.
3. **Borders over shadows** for separation. Shadows are for things that float.
4. **One accent.** Shadrach's red is for the primary action, the active nav
   item, focus, and urgency. Spending it elsewhere costs you all four.
5. **Dense but breathing.** Small type, tight tracking, generous padding.
6. **Every interactive element gets hover, active, focus-visible, and
   disabled.** The derived `-hover` / `-active` tokens exist so this is cheap.
7. **Touch gets no hover.** Anything hover-revealed must be visible by default
   below `md`.
8. **Both themes, every time.** A component isn't done until it's been looked at
   in light and dark.
9. **One system across apps.** Every Shadrach's Coffee app shares these tokens.
   If an app needs something new, add it here first so the others can use it.
