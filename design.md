# Claude Code · Design Language

> Extracted from https://claude.com/product/claude-code · v2025.07

A specification of Anthropic Claude Code's product design system — colors, typography, spacing, components, motion. All values are token-level and ready to drop into a Tailwind config, Figma Variables, or a CSS custom properties layer.

---

## 0 · Foundations

### Brand

- **Voice**: Editorial, quiet, warm. Closer to a print magazine than a SaaS dashboard.
- **One accent**: Clay `#d97757` — terracotta. Carries every highlight, hover, selection, status indicator.
- **Three themes**: `theme-main` (warm cream, default), `theme-accent` (pure white, marketing), `theme-dark` (warm near-black).

### Principles

1. **Calm, not loud** — warm neutral grays; one accent.
2. **Editorial hierarchy** — Serif for voice, Sans for UI, Mono for code. Three families, strict roles.
3. **Quiet surfaces** — 1px borders + subtle bg shift, not drop shadows.
4. **Honest materials** — no glass, no neon gradients, no faux 3D.
5. **Generous whitespace** — 96–200px section gaps; 192–240px hero top.

---

## 1 · Color

### 1.1 Gray · 21 steps (warm-tinted)

Every gray leans slightly yellow-green. Step 50.

| Token | Hex | Use |
|---|---|---|
| `--gray-000` | `#fff` | pure white (theme-accent bg) |
| `--gray-050` | `#faf9f5` | page bg, theme-main primary |
| `--gray-100` | `#f5f4ed` | card bg, theme-main secondary |
| `--gray-150` | `#f0eee6` | theme-main tertiary |
| `--gray-200` | `#e8e6dc` | borders (light) |
| `--gray-250` | `#dedcd1` | — |
| `--gray-300` | `#d1cfc5` | borders (medium) |
| `--gray-350` | `#c2c0b6` | — |
| `--gray-400` | `#b0aea5` | borders (strong) |
| `--gray-450` | `#9c9a92` | — |
| `--gray-500` | `#87867f` | muted text |
| `--gray-550` | `#73726c` | — |
| `--gray-600` | `#5e5d59` | body text (secondary) |
| `--gray-650` | `#4d4c48` | button fg (secondary) |
| `--gray-700` | `#3d3d3a` | — |
| `--gray-750` | `#30302e` | terminal chrome |
| `--gray-800` | `#262624` | — |
| `--gray-850` | `#1f1e1d` | dark theme card |
| `--gray-900` | `#1a1918` | dark theme secondary bg |
| `--gray-950` | `#141413` | terminal bg, dark theme primary |
| `--gray-1000` | `#000` | pure black |

### 1.2 Accent palette

| Token | Hex | Use |
|---|---|---|
| `--clay` | `#d97757` | **signature accent** — logo star, links, status, selection |
| `--clay-hover` | `#c6613f` | CTA hover, interactive clay |
| `--clay-dark` | `#c46849` | dark-theme clay |
| `--oat` | `#e3dacc` | pictogram cream |
| `--olive` | `#788c5d` | data viz green |
| `--cactus` | `#bcd1ca` | data viz sage |
| `--sky` | `#6a9bcc` | data viz blue |
| `--heather` | `#cbcadb` | data viz lavender |
| `--fig` | `#c46686` | data viz pink |
| `--coral` | `#ebcece` | data viz rose |
| `--focus` | `#2c84db` | keyboard focus ring |
| `--error` | `#bf4d43` | error state |

> The 8 pastel accents (`oat` … `coral`) appear only in pictograms, illustrations, and small data-viz marks. Never as full backgrounds or primary CTAs.

### 1.3 Semantic tokens

Light (`theme-main`) / Dark (`theme-dark`):

| Token | Light | Dark | Purpose |
|---|---|---|---|
| `--theme-background-primary` | `gray-050` | `gray-950` | page bg |
| `--theme-background-secondary` | `gray-100` | `gray-900` | card / section bg |
| `--theme-background-tertiary` | `gray-150` | `gray-800` | hover bg |
| `--theme-background-overlay` | `gray-000` | `gray-900` | modal overlay |
| `--theme-foreground-primary` | `gray-950` | `gray-050` | body text |
| `--theme-foreground-secondary` | `gray-750` | `gray-400` | muted text |
| `--theme-foreground-tertiary` | `gray-600` | `gray-500` | caption / helper |
| `--theme-border-primary` | `gray-400` | `gray-600` | strong border |
| `--theme-border-secondary` | `gray-300` | `gray-700` | default border |
| `--theme-border-tertiary` | `gray-200` | `gray-750` | subtle border |
| `--theme-accent-clay-primary` | `clay` | `clay-dark` | brand accent |
| `--theme-accent-clay-interactive` | `clay-hover` | `clay-hover` | brand hover |
| `--theme-button-primary-bg` | `gray-950` | `gray-050` | primary btn bg |
| `--theme-button-primary-fg` | `gray-050` | `gray-950` | primary btn text |

### 1.4 Selection

```css
::selection { background: var(--clay); color: var(--gray-000); }
```

---

## 2 · Typography

### 2.1 Families

| Role | Family | Fallback |
|---|---|---|
| UI / body / caption | **Anthropic Sans** | `system-ui, sans-serif` |
| Display / headline / quote | **Anthropic Serif** | `Georgia, serif` |
| Code / terminal / token / micro | **Anthropic Mono** | `ui-monospace, monospace` |

Open-type features on all: `"pnum" on, "lnum" on, "liga" on`.

### 2.2 Scale (fluid via clamp)

| Token | Mobile → Desktop | Weight | LH | Family |
|---|---|---|---|---|
| `--display-1` | 42 → 72px | 500 | 1.1 | serif |
| `--display-2` | 36 → 64px | 500 | 1.1 | serif |
| `--headline-1` | 34 → 52px | 500 | 1.2 | serif |
| `--headline-2` | 30 → 44px | 500 | 1.2 | serif |
| `--headline-3` | 28 → 36px | 500 | 1.3 | serif |
| `--headline-4` | 23 → 32px | 500 | 1.1 | serif |
| `--headline-5` | 20 → 25px | 500 | 1.2 | serif |
| `--headline-6` | 16 → 19px | 600 | 1.2 | sans |
| `--body-large-1` | 22 → 24px | 400 | 1.6 | sans |
| `--body-large-2` | 20 → 23px | 400 | 1.5 | sans |
| `--body-1` | 19 → 20px | 400 | 1.7 | sans |
| `--body-2` | 17px | 400 | 1.7 | sans |
| `--body-3` | 15px | 400 | 1.7 | sans |
| `--caption` | 12px · letter-spacing .01em | 400 | 1.7 | sans |
| `--micro` | 10px · letter-spacing .05em · uppercase | 400 | 1.7 | sans |

> Headlines 1–5 are **medium (500)**, not bold. The serif does the weight.
> Headline-6 is the only sans-serif headline; it uses 600.

### 2.3 Line-height scale

`--lh-tight: 1` · `--lh-tighter: 1.1` · `--lh-snug: 1.2` · `--lh-normal: 1.3` · `--lh-relaxed: 1.5` · `--lh-loose: 1.6` · `--lh-looser: 1.7`

### 2.4 Code blocks

- Background: `--gray-950`
- Border: `1px solid --gray-750`
- Border-radius: `--br-12`
- Inline code: bg `--theme-background-secondary`, padding `.1em .35em`, radius `--br-4`, size `.9em`

---

## 3 · Spacing & Layout

### 3.1 Spacing scale

Mostly doubling. No 10, no 14.

`2 · 4 · 6 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 56 · 64 · 80 · 96 · 128 · 200`

Token names: `--sp-{value}` in px.

### 3.2 Section spacing

| Token | Mobile | Desktop | Use |
|---|---|---|---|
| `--section-spacing-none` | 0 | 0 | dense stacking |
| `--section-spacing-sm` | 32px | 64px | tight grouping |
| `--section-spacing-md` | 64px | 96px | between sub-sections |
| `--section-spacing-main` | 96px | 128px | default |
| `--section-spacing-lg` | 128px | 200px | dramatic |
| `--section-spacing-page-top` | 192px | 240px | top of page hero |

### 3.3 Container & grid

```
--container-max-width:  1440px
--container-margin:     clamp(2rem, calc(1.43rem + 2.86vw), 4rem)
--page-margin:          32px → 48px → 64px (responsive)
--gutter:               16px
--nav-height:           116px → 128px (responsive)
```

Grid: **12 columns**, gap `--sp-32`, collapses to 1 col below 833px.

### 3.4 Text widths (max line length)

`--text-width-narrow: 20ch` · `--text-width-headline: 30ch` · `--text-width-title: 45ch` · `--text-width-body: 60ch` · `--text-width-wide: 70ch` · `--text-width-prose: 80ch`

---

## 4 · Shape

### 4.1 Border radius

| Token | px | Use |
|---|---|---|
| `--br-2` | 2px | tags, code |
| `--br-4` | 4px | scrollbar thumb |
| `--br-6` | 6px | small chips |
| `--br-8` | 8px | **buttons, inputs, small cards** |
| `--br-12` | 12px | media, inline code |
| `--br-16` | 16px | terminal, panels |
| `--br-24` | 24px | **section containers** |
| `--br-32` | 32px | **CardLink, large cards** |
| `--br-48` | 48px | — |
| `--br-64` | 64px | hero blobs |
| `50%` | — | circular icons, pills (`9999px`) |

### 4.2 Border widths

Only four weights exist:

`--border-xs: .5px` · `--border-sm: 1px` · `--border-md: 1.5px` · `--border-lg: 2px`

### 4.3 Shadows

Three elevations, all soft:

| Name | Value | Use |
|---|---|---|
| `shadow-soft` | `0 4px 24px rgba(0,0,0,.04), 0 4px 32px rgba(0,0,0,.04), 0 2px 64px rgba(0,0,0,.03)` | card hover lift |
| `shadow-mid` | `0 4px 20px rgba(0,0,0,.05)` | dropdown, tooltip |
| `shadow-clay` | `0 4px 20px color-mix(in srgb, var(--clay) 10%, transparent)` | brand-emphasized surfaces |

> Default state is **no shadow**. Elevation appears on hover/dropdown only.

---

## 5 · Motion

### 5.1 Easings (all quart-style, never spring)

```
--ease-in-quart:       cubic-bezier(.895, .03, .685, .22)
--ease-out-quart:      cubic-bezier(.165, .84, .44, 1)
--ease-in-out-quart:   cubic-bezier(.77, 0, .175, 1)
--ease-in-out-expo:    cubic-bezier(1, 0, 0, 1)
--ease-out-power2:     cubic-bezier(.25, 1, .5, 1)
--ease-in-out-power3:  cubic-bezier(.645, .045, .355, 1)
```

| Easing | Used for |
|---|---|
| `ease-out-quart` | button hover, CTA appear, panel enter |
| `ease-in-quart` | element exit, close, collapse |
| `ease-in-out-quart` | page transition, tab switch, panel toggle |
| `ease-out-power2` | mobile menu, hamburger |

### 5.2 Transition table

```
color           100ms ease-in-out
background-color 200ms ease-in-out
border-color    200ms ease-in-out
box-shadow      200ms ease-in-out (cards 500ms)
transform       200ms ease-out-quart
opacity         200ms ease-in-out
```

### 5.3 Reduced motion

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: .01ms !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
  }
  :root { scroll-behavior: auto; }
}
```

---

## 6 · Components

### 6.1 Button

| Variant | bg | fg | border | hover |
|---|---|---|---|---|
| `primary` | `gray-950` (light) / `gray-050` (dark) | inverse | — | adds 2px ring shadow |
| `secondary` | `gray-200` / `gray-750` | `gray-650` / `gray-050` | 1px `border-secondary` | fg darkens to primary |
| `tertiary` | `bg-primary` | `fg-tertiary` | 1px `border-secondary` | fg darkens to primary |
| `clay` | `clay-hover` | `gray-000` | `clay-hover` | adds 2px clay ring |

Sizes:

| Size | height | padding | icon |
|---|---|---|---|
| `large` | 40px | 8 16 | 20px |
| `medium` | 36px | 8 12 | 18px |
| `small` | 28px | 4 12 | 16px |

Common: `border-radius: --br-8`, `font-weight: 500` (primary uses 480 in light), `line-height: 1`, `min-width: 44px`, gap 8/4. Focus: `outline 2px var(--focus), offset 4px`.

### 6.2 Terminal

```
background:  --gray-950
border:      1px --gray-750
radius:      --br-16
header bg:   --gray-750, height ~36px, padding 12 16
traffic dots: 10px circles, --gray-500
body bg:     --gray-950
body pad:    40 (desktop) / 16 (mobile)
fg:          --gray-200, mono 13px / line-height 1.6–1.7
keywords:    --gray-050 (bright)
strings:     --cactus
highlights:  --clay
scrollbar:   track --gray-950 / thumb --gray-700
```

### 6.3 CardLink

```
bg:          --theme-background-secondary
border:      1px --theme-border-tertiary
radius:      --br-32
padding:     32
min-height:  12.5rem
layout:      flex column, justify-content space-between
hover:       border → --theme-border-primary, shadow-soft
transition:  bg 200ms, border 200ms, shadow 500ms
```

### 6.4 Tabs

Container: `bg-2`, border `1px border-3`, radius `--br-12`, padding 4, gap 2.
Tab: height 36, padding 0 14, radius `--br-8`, color `fg-2`.
Active: `bg-000`, color `fg-1`, `box-shadow: 0 0 0 1px border-2`.

### 6.5 Input

```
height:       40px
padding:      0 14
bg:           --theme-input-bg  (--gray-000 light / --gray-800 dark)
border:       1px --theme-border-secondary
radius:       --br-8
font:         sans 14px, --theme-input-text
placeholder:  --theme-input-placeholder (--gray-600 light / --gray-500 dark)
focus:        border → --gray-600, ring `box-shadow: 0 0 0 3px color-mix(in srgb, fg-3 10%, transparent)`
```

### 6.6 LogoWall

Logo cells: `aspect-ratio: 2/1`, color `fg-3` (monochrome), font 12px, border `1px border-3`, radius `--br-8`, bg `--bg-2`. In dark theme, each logo has a `logoDark` SVG variant.

### 6.7 AppShell (Desktop app mock)

Dark UI chrome:
```
window bg:    --gray-950
titlebar bg:  --gray-900, height 32
sidebar bg:   --gray-900, 200px wide
main bg:      --gray-950
bubble bg:    --gray-800, border --gray-750, radius --br-12
tool card:    bg --gray-900, border --gray-750, radius --br-8
composer:     absolute bottom, radius --br-12
active row:   bg --gray-800
status dot:   --clay (active) / --gray-600 (idle)
```

---

## 7 · Iconography

- **viewBox**: `0 0 24 24`
- **stroke-width**: `2`
- **stroke-linecap/linejoin**: `round`
- **fill**: `none`
- **stroke**: `currentColor` (inherits from text)
- **size**: 20–24px in UI; 16px in compact contexts

The wordmark `ClaudeWordmark` is composed of a text path and a diamond/star glyph. Only the star is colored (`--clay`); the text path uses `currentColor` to adapt to theme.

---

## 8 · Accessibility

```css
/* Focus */
:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
button:focus-visible { outline-offset: 4px; }

/* Selection */
::selection { background: var(--clay); color: var(--gray-000); }

/* Skip link */
.skip-link {
  position: absolute;
  left: 16px; top: 16px;
  padding: 8 16;
  background: var(--theme-bg-primary);
  color: var(--theme-fg-primary);
  border: 2px solid var(--focus);
  border-radius: --br-8;
  transform: translateY(-200%);
}
.skip-link:focus-visible { transform: translateY(0); }

/* Reduced motion — see §5.3 */
```

---

## 9 · Page anatomy (Claude Code product page)

Top-to-bottom section flow:

| § | Section | Purpose |
|---|---|---|
| 01 | NavBar | sticky logo + dropdowns + CTAs |
| 02 | HeroDesktop | serif H1 + lead + AppShell + CTA |
| 03 | Changelog | "Latest features" inline list |
| 04 | MediaRow | terminal / editor / desktop / slack matrix |
| 05 | Resources | 3× CardLink grid |
| 06 | FeatureTerminal | interactive terminal demo |
| 07 | Testimonials | logo + quote + author cards |
| 08 | LogoWall | integration logos |
| 09 | Pricing | tiered plan cards |
| 10 | CtaBanner | full-bleed clay CTA |
| 11 | Faq | accordion list |
| 12 | Newsletter + Footer | subscription + 4-col footer |

> Section spacing: page-top 192–240px, main 96–128px between sections. Never less.

---

## 10 · Drop-in CSS

```css
:root {
  /* Gray */
  --gray-000:#fff; --gray-050:#faf9f5; --gray-100:#f5f4ed;
  --gray-200:#e8e6dc; --gray-300:#d1cfc5; --gray-400:#b0aea5;
  --gray-500:#87867f; --gray-600:#5e5d59; --gray-700:#3d3d3a;
  --gray-800:#262624; --gray-900:#1a1918; --gray-950:#141413;
  --gray-1000:#000;

  /* Accent */
  --clay:#d97757; --clay-hover:#c6613f; --clay-dark:#c46849;
  --oat:#e3dacc; --cactus:#bcd1ca; --sky:#6a9bcc;
  --focus:#2c84db; --error:#bf4d43;

  /* Spacing */
  --sp-2:2px; --sp-4:4px; --sp-8:8px; --sp-12:12px; --sp-16:16px;
  --sp-20:20px; --sp-24:24px; --sp-32:32px; --sp-40:40px; --sp-48:48px;
  --sp-64:64px; --sp-80:80px; --sp-96:96px; --sp-128:128px; --sp-200:200px;

  /* Radius */
  --br-4:4px; --br-8:8px; --br-12:12px; --br-16:16px;
  --br-24:24px; --br-32:32px; --br-48:48px; --br-64:64px;

  /* Borders */
  --bw-sm:1px; --bw-md:1.5px; --bw-lg:2px;

  /* Type */
  --font-sans: "Anthropic Sans", system-ui, sans-serif;
  --font-serif: "Anthropic Serif", Georgia, serif;
  --font-mono: "Anthropic Mono", ui-monospace, monospace;

  /* Motion */
  --ease-out-quart: cubic-bezier(.165, .84, .44, 1);
  --ease-in-out-quart: cubic-bezier(.77, 0, .175, 1);

  /* Semantic (light) */
  --bg-1: var(--gray-050);
  --bg-2: var(--gray-100);
  --fg-1: var(--gray-950);
  --fg-2: var(--gray-750);
  --fg-3: var(--gray-600);
  --border-1: var(--gray-400);
  --border-2: var(--gray-300);
  --border-3: var(--gray-200);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg-1: var(--gray-950);
    --bg-2: var(--gray-900);
    --fg-1: var(--gray-050);
    --fg-2: var(--gray-400);
    --fg-3: var(--gray-500);
    --border-1: var(--gray-600);
    --border-2: var(--gray-700);
    --border-3: var(--gray-750);
  }
}

body {
  font-family: var(--font-sans);
  font-feature-settings: "pnum" on, "lnum" on, "liga" on;
  font-size: 15px;
  line-height: 1.7;
  color: var(--fg-1);
  background: var(--bg-1);
  -webkit-font-smoothing: antialiased;
}

::selection { background: var(--clay); color: #fff; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
```

---

## 11 · Tailwind config (skeleton)

```js
module.exports = {
  theme: {
    colors: {
      gray: {
        50:  '#faf9f5', 100: '#f5f4ed', 200: '#e8e6dc',
        300: '#d1cfc5', 400: '#b0aea5', 500: '#87867f',
        600: '#5e5d59', 700: '#3d3d3a', 800: '#262624',
        900: '#1a1918', 950: '#141413',
      },
      clay: { DEFAULT: '#d97757', hover: '#c6613f', dark: '#c46849' },
      focus: '#2c84db',
      error: '#bf4d43',
    },
    fontFamily: {
      sans:   ['"Anthropic Sans"', 'system-ui', 'sans-serif'],
      serif:  ['"Anthropic Serif"', 'Georgia', 'serif'],
      mono:   ['"Anthropic Mono"', 'ui-monospace', 'monospace'],
    },
    borderRadius: {
      DEFAULT: '8px',
      sm: '4px', md: '8px', lg: '12px', xl: '16px',
      '2xl': '24px', '3xl': '32px', '4xl': '48px',
    },
    transitionTimingFunction: {
      'out-quart': 'cubic-bezier(.165, .84, .44, 1)',
      'in-out-quart': 'cubic-bezier(.77, 0, .175, 1)',
    },
  },
}
```

---

## 12 · Don'ts

- ❌ Pure `#000` or `#fff` outside the gray scale
- ❌ Drop shadows stronger than `rgba(0,0,0,.08)` — never use the standard `shadow-md` defaults
- ❌ Bold (`font-weight: 700`) on headlines — medium (500) is the heaviest weight for voice
- ❌ Spring / elastic easings
- ❌ Transitions longer than 500ms
- ❌ Accent colors (`oat`, `olive`, `cactus`, `sky`, `heather`, `fig`, `coral`) as full backgrounds — they're pictogram-only
- ❌ More than one accent color visible at a time
- ❌ Icon strokes that aren't `currentColor`
- ❌ Border radius below 4px on anything larger than a tag

---

**Source**: https://claude.com/product/claude-code
**Extracted**: 2025.07
**License note**: Anthropic fonts are proprietary. Use Inter / DM Serif Display / JetBrains Mono as substitutes with the same roles.