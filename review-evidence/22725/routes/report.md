# Released vs `dev`

Released: https://neomjs.com · `dev` tree: `/private/tmp/neo-22725-dev.Tx3pcl`

8 runs (surface × route × scheme): 8 differ, 0 equal, 0 new on `dev`, 0 fail on `dev` only, 0 fail on both, 0 scheme unverified, 0 route unverified.

Elements that only appear after an interaction (a tooltip's bubble, a menu, a drag proxy) are never sampled. "Owner" is measured: overriding it changed the `dev` value. "Equal value" only shares the value.
- **apps/portal · `/learn`** · neo-theme-neo-light: differs (released: neo-theme-neo-light (via its theme switcher) at `/learn`; `dev`: neo-theme-neo-light (via its theme switcher) at `/learn`) · [released frame](frames/apps-portal-light-route-1-released.png) · [dev frame](frames/apps-portal-light-route-1-dev.png)
- **apps/portal · `/learn`** · neo-theme-neo-dark: differs (released: neo-theme-neo-dark at `/learn`; `dev`: neo-theme-neo-dark at `/learn`) · [released frame](frames/apps-portal-dark-route-1-released.png) · [dev frame](frames/apps-portal-dark-route-1-dev.png)
- **apps/portal · `/news`** · neo-theme-neo-light: differs (released: neo-theme-neo-light (via its theme switcher) at `/news/releases/14.0.0`; `dev`: neo-theme-neo-light (via its theme switcher) at `/news/releases/14.0.0`) · [released frame](frames/apps-portal-light-route-2-released.png) · [dev frame](frames/apps-portal-light-route-2-dev.png)
- **apps/portal · `/news`** · neo-theme-neo-dark: differs (released: neo-theme-neo-dark at `/news/releases/14.0.0`; `dev`: neo-theme-neo-dark at `/news/releases/14.0.0`) · [released frame](frames/apps-portal-dark-route-2-released.png) · [dev frame](frames/apps-portal-dark-route-2-dev.png)
- **apps/portal · `/examples`** · neo-theme-neo-light: differs (released: neo-theme-neo-light (via its theme switcher) at `/examples`; `dev`: neo-theme-neo-light (via its theme switcher) at `/examples`) · [released frame](frames/apps-portal-light-route-3-released.png) · [dev frame](frames/apps-portal-light-route-3-dev.png)
- **apps/portal · `/examples`** · neo-theme-neo-dark: differs (released: neo-theme-neo-dark at `/examples`; `dev`: neo-theme-neo-dark at `/examples`) · [released frame](frames/apps-portal-dark-route-3-released.png) · [dev frame](frames/apps-portal-dark-route-3-dev.png)
- **apps/portal · `/services`** · neo-theme-neo-light: differs (released: neo-theme-neo-light (via its theme switcher) at `/services`; `dev`: neo-theme-neo-light (via its theme switcher) at `/services`) · [released frame](frames/apps-portal-light-route-4-released.png) · [dev frame](frames/apps-portal-light-route-4-dev.png)
- **apps/portal · `/services`** · neo-theme-neo-dark: differs (released: neo-theme-neo-dark at `/services`; `dev`: neo-theme-neo-dark at `/services`) · [released frame](frames/apps-portal-dark-route-4-released.png) · [dev frame](frames/apps-portal-dark-route-4-dev.png)

## apps/portal · `/learn` · neo-light

Sampled (released/`dev`): button 6/6, toolbar 1/1, list-item 6/6

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `list-item#0 What Is Neo.mjs?` | color | `rgba(62, 99, 221, 1)` | `rgba(14, 15, 19, 1)` | `--neo-list-item-color-selected` = `var(--neo-color-text-default)` | `--neo-color-background-inverse`, `--neo-color-text-default`, `--neo-list-container-list-color`, `--neo-list-item-color-selected` |
| `list-item#1 1. The friction — what a` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#2 2. Why a better loop can` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#3 3. The soul — trust as a` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#4 4. What Neo.mjs is — two` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#5 🤖 The Body — the founde` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |

## apps/portal · `/learn` · neo-dark

Sampled (released/`dev`): button 6/6, toolbar 1/1, list-item 6/6

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#5` | color | `rgba(0, 0, 0, 1)` | `rgba(255, 255, 255, 1)` |  | `--neo-color-background-handle`, `--neo-color-text-on-accent`, `--neo-color-text-strong`, `--neo-button-color-active` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | background-color | `rgba(13, 15, 18, 1)` | `rgba(37, 41, 52, 1)` | `--neo-toolbar-background-color` = `var(--neo-color-background-surface-raised)` | `--neo-color-background-disabled`, `--neo-color-background-surface-raised`, `--neo-color-border-subtle`, `--neo-toolbar-background-color` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `list-item#0 What Is Neo.mjs?` | color | `rgba(84, 114, 228, 1)` | `rgba(241, 242, 245, 1)` | `--neo-list-item-color-selected` = `var(--neo-color-text-default)` | `--neo-color-text-default`, `--neo-list-container-list-color`, `--neo-list-item-color-selected`, `--neo-palette-neutral-100` |

## apps/portal · `/news` · neo-light

Sampled (released/`dev`): button 6/6, toolbar 2/2, tab 5/5, list-item 6/6

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `list-item#0 Neo.mjs v14.0.0 Release ` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#1 14 in two minutes` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#2 Web Desktop: the window ` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#3 Scheduler, Gantt, Task B` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#4 Neural Link: the same pl` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |
| `list-item#5 The Agent Institution: a` | color | `rgba(69, 75, 66, 1)` | `rgba(62, 68, 88, 1)` | `--neo-app-content-sections-item-color` = `var(--neo-color-text-muted)` | `--neo-color-text-muted`, `--neo-list-item-glyph-color`, `--neo-palette-neutral-800`, `--neo-app-content-sections-item-color` |

## apps/portal · `/news` · neo-dark

Sampled (released/`dev`): button 6/6, toolbar 2/2, tab 5/5, list-item 6/6

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#5` | color | `rgba(0, 0, 0, 1)` | `rgba(255, 255, 255, 1)` |  | `--neo-color-background-handle`, `--neo-color-text-on-accent`, `--neo-color-text-strong`, `--neo-button-color-active` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | background-color | `rgba(13, 15, 18, 1)` | `rgba(37, 41, 52, 1)` | `--neo-toolbar-background-color` = `var(--neo-color-background-surface-raised)` | `--neo-color-background-disabled`, `--neo-color-background-surface-raised`, `--neo-color-border-subtle`, `--neo-toolbar-background-color` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |

## apps/portal · `/examples` · neo-light

Sampled (released/`dev`): button 6/6, field 1/1, toolbar 1/1, list-item 4/4

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `list-item#0 Multi-windowMulti-Window` | height | `352.688px` | `361.688px` |  |  |
| `list-item#1 Grid & TableData Grid: 1` | height | `352.688px` | `361.688px` |  |  |
| `list-item#2 Grid & TableTreeGrid - B` | height | `352.688px` | `361.688px` |  |  |
| `list-item#3 AppsGitHub Meritocracy I` | height | `352.688px` | `361.688px` |  |  |

## apps/portal · `/examples` · neo-dark

Sampled (released/`dev`): button 6/6, field 1/1, toolbar 1/1, list-item 4/4

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#5` | color | `rgba(0, 0, 0, 1)` | `rgba(255, 255, 255, 1)` |  | `--neo-color-background-handle`, `--neo-color-text-on-accent`, `--neo-color-text-strong`, `--neo-button-color-active` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | background-color | `rgba(13, 15, 18, 1)` | `rgba(37, 41, 52, 1)` | `--neo-toolbar-background-color` = `var(--neo-color-background-surface-raised)` | `--neo-color-background-disabled`, `--neo-color-background-surface-raised`, `--neo-color-border-subtle`, `--neo-toolbar-background-color` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `list-item#0 Multi-windowMulti-Window` | height | `352.688px` | `361.688px` |  |  |
| `list-item#1 Grid & TableData Grid: 1` | height | `352.688px` | `361.688px` |  |  |
| `list-item#2 Grid & TableTreeGrid - B` | height | `352.688px` | `361.688px` |  |  |
| `list-item#3 AppsGitHub Meritocracy I` | height | `352.688px` | `361.688px` |  |  |

## apps/portal · `/services` · neo-light

Sampled (released/`dev`): button 6/6, toolbar 1/1

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |

## apps/portal · `/services` · neo-dark

Sampled (released/`dev`): button 6/6, toolbar 1/1

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#5` | color | `rgba(0, 0, 0, 1)` | `rgba(255, 255, 255, 1)` |  | `--neo-color-background-handle`, `--neo-color-text-on-accent`, `--neo-color-text-strong`, `--neo-button-color-active` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | background-color | `rgba(13, 15, 18, 1)` | `rgba(37, 41, 52, 1)` | `--neo-toolbar-background-color` = `var(--neo-color-background-surface-raised)` | `--neo-color-background-disabled`, `--neo-color-background-surface-raised`, `--neo-color-border-subtle`, `--neo-toolbar-background-color` |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
