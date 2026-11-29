# Released vs `dev`

Released: https://neomjs.com · `dev` tree: `/private/tmp/neo-22725-dev.Tx3pcl`

2 runs (surface × scheme): 2 differ, 0 equal, 0 new on `dev`, 0 fail on `dev` only, 0 fail on both, 0 scheme unverified.

Elements that only appear after an interaction (a tooltip's bubble, a menu, a drag proxy) are never sampled. "Owner" is measured: overriding it changed the `dev` value. "Equal value" only shares the value.

## apps/portal · neo-light

Sampled (released/`dev`): button 6/6, toolbar 1/1

| Element | Property | Released | `dev` | Owner | Equal value |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `button#0 Neo.mjs` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#1 Learn` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#2 News` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#3 Examples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `button#4 Connect` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |
| `toolbar#0 Neo.mjsLearnNewsExamples` | font-weight | `600` | `500` | `--neo-button-text-font-weight` = `var(--neo-font-weight-medium)` |  |

## apps/portal · neo-dark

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
