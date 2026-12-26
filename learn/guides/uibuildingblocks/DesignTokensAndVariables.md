---
seoTitle: "Design Tokens and CSS Variables in Neo.mjs"
seoDescription: "All 142 semantic role variables in Neo.mjs grouped by category, the palette to role to component hook token flow, light and dark scheme behaviour, and live examples you can edit."
---
# Design Tokens and CSS Variables

A theme in Neo.mjs is not a pile of colours. It is a small set of named decisions, and every component reads
those decisions through variables. Change one decision in one place and every button, field, tab and row that
depends on it follows. This guide is the map of those names: what each layer means, every semantic role the
engine ships, and how to try new values live.

[Styling and Theming](./StylingAndTheming.md) covers how the CSS layers and theme builds work.
[Themes on Demand](./ThemesOnDemand.md) covers what a window loads and when.
[Built-in Themes](./BuiltInThemes.md) is the catalog of shipped themes. This guide is the token reference
behind all three.

## Three kinds of names

Every engine variable tells you its layer by its shape:

1. **Palette** names look like `--neo-palette-accent-600`. A palette slot is a function, never a hue, and a
   grade means the same lightness in every slot. Palette values are raw material. Only the theme sheet that
   defines the roles reads them, so application code should never bind to a palette name directly.
2. **Semantic role** names look like `--neo-color-background-accent` or `--neo-space-4`. A role carries
   meaning: what the value is for, not what it looks like. Roles are the public contract of a theme. Every
   theme defines the same role names, so an override written once works on every theme.
3. **Component hook** names look like `--neo-button-primary-background-color-hover`. A hook is one component
   part in one state. Component rules read hooks, and the shared theme bindings point each hook at a role.

Values flow in one direction only. A rule never reaches past its hook, a hook never reaches past its role,
and a role is the only layer that touches the palette.

```mermaid
flowchart TD
    rule["Component rule<br/>reads one hook"]
    hook["Component hook<br/>--neo-button-primary-background-color"]
    role["Semantic role<br/>--neo-color-background-accent"]
    palette["Palette<br/>--neo-palette-accent-600"]
    scope["Nested scope<br/>neo-theme-scope revalues roles locally"]
    rule --> hook
    hook --> role
    role --> palette
    scope --> role
```

The scope node matters in practice. When you set a role on a container through its `style` config, the engine
marks that container with `neo-theme-scope`, and every component binding inside it resolves again against your
local role values. The rest of the page keeps the theme it had. One widget is the exception: set its own
component hook on the widget itself, which needs no scope at all.

## Light and dark in one sheet

Theme Neo keeps both schemes in one file, `resources/css/theme-neo/Global.css`. Colour roles use the CSS
`light-dark()` function, which picks its first value in a light scheme and its second value in a dark scheme.
Which scheme applies is decided by `--neo-color-scheme` on the nearest themed ancestor.

That design makes a nested island cheap. A dark panel inside a light page does not need a second set of role
values. It only needs the dark theme class, which flips `--neo-color-scheme`, and every `light-dark()` role
inside resolves to its dark value. Solid fills such as the accent background are the same in both schemes, so
they are written once with no `light-dark()` wrapper.

## Try the roles live

The card below overrides three roles on its container: the accent fill, the surface behind the controls and
the focus ring. The buttons and the field inside follow, because their hooks bind to those roles. Edit any
value in the code and watch the preview repaint.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';
import TextField from '../form/field/Text.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.designTokens1.MainView',
        layout   : {ntype: 'vbox', align: 'start'},
        style    : {
            '--neo-color-background-accent': '#7c3aed',
            '--neo-color-background-surface': 'var(--neo-color-background-accent-subtle)',
            '--neo-color-focus-ring'       : '#7c3aed',
            backgroundColor                : 'var(--neo-color-background-surface)',
            gap                            : '12px',
            padding                        : '16px'
        },
        items: [{
            module: Container,
            layout: {ntype: 'hbox', align: 'center'},
            style : {flexWrap: 'wrap', gap: '8px'},
            items : [
                {module: Button, text: 'Save',    ui: 'primary'},
                {module: Button, text: 'Preview', ui: 'secondary'}
            ]
        }, {
            module       : TextField,
            labelPosition: 'top',
            labelText    : 'Station',
            value        : 'North ridge'
        }]
    }
}

export default Neo.setupClass(MainView);
```

Tab into the field to see the focus ring in the new colour. Remove the three role lines and the card falls
back to the Portal theme, because nothing else in the example names a colour.

## Density, radius and control size

Space and control roles work the same way. The three columns below hold the same button and field. The first
keeps the default density, the second uses the compact density class, and the third uses the comfortable
density class with a larger control radius role on top.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';
import TextField from '../form/field/Text.mjs';

const column = (title, cls, style) => ({
    module: Container,
    cls,
    layout: {ntype: 'vbox', align: 'start'},
    style : {gap: '8px', ...style},
    items : [
        {module: Button,    text: title, ui: 'primary', size: 'medium'},
        {module: TextField, hideLabel: true, placeholderText: 'Name', width: 170}
    ]
});

class MainView extends Container {
    static config = {
        className: 'Guides.designTokens2.MainView',
        layout   : {ntype: 'hbox', align: 'start'},
        style    : {flexWrap: 'wrap', gap: '24px'},
        items    : [
            column('Default',     [],                        {}),
            column('Compact',     ['neo-density-compact'],     {}),
            column('Comfortable', ['neo-density-comfortable'], {'--neo-control-radius': '16px'})
        ]
    }
}

export default Neo.setupClass(MainView);
```

A density class revalues the whole `--neo-control-*` family at once, so heights, padding, gaps and font sizes
move together. The radius override in the third column shows the other move: one role, set on one container,
for one local decision.

## A dark island in a light page

The outer card is light. The inner panel carries the dark theme class, so its scheme flips and every role
inside resolves to its dark value. No role is restated anywhere in this example.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';
import Panel     from '../container/Panel.mjs';
import TextField from '../form/field/Text.mjs';

class MainView extends Panel {
    static config = {
        className: 'Guides.designTokens3.MainView',
        theme    : 'neo-theme-neo-light',
        headers  : [{
            dock : 'top',
            items: [{
                ntype: 'label',
                text : 'Light page'
            }]
        }],
        containerConfig: {style: {gap: '12px', padding: '16px'}},
        itemDefaults   : {flex: 'none'},
        items: [{
            module: Button,
            text  : 'Light action',
            ui    : 'primary'
        }, {
            module: Panel,
            theme : 'neo-theme-neo-dark',
            headers: [{
                dock : 'top',
                items: [{
                    ntype: 'label',
                    text : 'Dark island'
                }]
            }],
            containerConfig: {style: {gap: '12px', padding: '16px'}},
            itemDefaults   : {flex: 'none'},
            items: [{
                module: Container,
                layout: {ntype: 'hbox', align: 'center'},
                style : {flexWrap: 'wrap', gap: '8px'},
                items : [
                    {module: Button, text: 'Dark action', ui: 'primary'},
                    {module: Button, text: 'Preview',     ui: 'secondary'}
                ]
            }, {
                module       : TextField,
                labelPosition: 'top',
                labelText    : 'Station',
                value        : 'North ridge'
            }]
        }]
    }
}

export default Neo.setupClass(MainView);
```

Swap the inner theme class for `neo-theme-neo-light` and the island rejoins the page. That one class is the
whole mechanism, which is why nested themes stay cheap even in a deep tree.

## The 142 semantic roles

The tables below list every semantic role declared in `resources/css/theme-neo/Global.css`, grouped by
category, with the value Theme Neo gives it. Other themes define the same names with their own values, so
this table doubles as the checklist for writing a theme of your own. Palette names are not listed here on
purpose: they are raw material for role definitions, not a surface to bind to.

### Scheme

One variable tells the browser which scheme this subtree paints in. Every `light-dark()` value below reads it, so a nested island only has to flip this one value and the whole subtree follows.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-color-scheme` | `light` / `dark` | Selects the light or dark scheme for this subtree. Set by `.neo-theme-neo-light` / `.neo-theme-neo-dark`. |

### Color: Background

Background roles paint regions and fills. The name after `background` says which region or state the fill belongs to. Solid accent, brand and status fills stay the same in both schemes in Theme Neo (dark-inverted themes swap them through `light-dark()`), while surfaces and subtle tints swap through `light-dark()`.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-color-background-canvas` | `light-dark(var(--neo-palette-neutral-50),  var(--neo-palette-neutral-950))` | The page behind everything. |
| `--neo-color-background-surface` | `light-dark(var(--neo-palette-neutral-50),  var(--neo-palette-neutral-950))` | A normal region such as a panel body. |
| `--neo-color-background-surface-raised` | `light-dark(var(--neo-palette-white),       var(--neo-palette-neutral-900))` | A region lifted above the surface, such as a card. |
| `--neo-color-background-field` | `light-dark(var(--neo-palette-white),       var(--neo-palette-neutral-950))` | The inside of an input field. |
| `--neo-color-background-inverse` | `light-dark(var(--neo-palette-neutral-950), var(--neo-palette-neutral-50))` | A region that flips against the canvas. |
| `--neo-color-background-scrim` | `light-dark(var(--neo-palette-shade-4),     var(--neo-palette-shade-5))` | The dim layer under a modal surface. |
| `--neo-color-background-neutral-hover` | `light-dark(var(--neo-palette-shade-1),     var(--neo-palette-tint-1))` | A neutral control under the pointer. |
| `--neo-color-background-neutral-active` | `light-dark(var(--neo-palette-shade-2),     var(--neo-palette-tint-2))` | A neutral control while it is pressed. |
| `--neo-color-background-disabled` | `light-dark(var(--neo-palette-neutral-200), var(--neo-palette-neutral-900))` | A disabled control fill. |
| `--neo-color-background-track` | `light-dark(var(--neo-palette-neutral-500), var(--neo-palette-neutral-600))` | The track of a switch or range slider. |
| `--neo-color-background-track-hover` | `light-dark(var(--neo-palette-neutral-600), var(--neo-palette-neutral-500))` | The track under the pointer. |
| `--neo-color-background-handle` | `var(--neo-palette-white)` | The handle that rides on a track. |
| `--neo-color-background-accent` | `var(--neo-palette-accent-600)` | The solid accent fill for primary actions. |
| `--neo-color-background-accent-hover` | `var(--neo-palette-accent-700)` | The accent fill under the pointer. |
| `--neo-color-background-accent-active` | `var(--neo-palette-accent-800)` | The accent fill while it is pressed. |
| `--neo-color-background-accent-subtle` | `light-dark(var(--neo-palette-accent-100),  var(--neo-palette-accent-900))` | A quiet accent tint for selected or highlighted regions. |
| `--neo-color-background-selected` | `light-dark(var(--neo-palette-accent-200),  var(--neo-palette-accent-800))` | The selected row or pressed toggle. |
| `--neo-color-background-selected-strong` | `light-dark(var(--neo-palette-accent-300),  var(--neo-palette-accent-700))` | The active cell inside a selected row or column. |
| `--neo-color-background-brand` | `var(--neo-palette-brand-600)` | The solid brand fill. |
| `--neo-color-background-brand-subtle` | `light-dark(var(--neo-palette-brand-100),   var(--neo-palette-brand-900))` | A quiet brand tint. |
| `--neo-color-background-danger` | `var(--neo-palette-danger-600)` | The solid danger fill for destructive actions. |
| `--neo-color-background-danger-hover` | `var(--neo-palette-danger-700)` | The solid danger fill under the pointer. |
| `--neo-color-background-danger-active` | `var(--neo-palette-danger-800)` | The solid danger fill while it is pressed. |
| `--neo-color-background-danger-subtle` | `light-dark(var(--neo-palette-danger-100),  var(--neo-palette-danger-900))` | A quiet danger tint for error regions. |
| `--neo-color-background-warning` | `var(--neo-palette-warning-600)` | The solid warning fill for caution actions. |
| `--neo-color-background-warning-hover` | `var(--neo-palette-warning-700)` | The solid warning fill under the pointer. |
| `--neo-color-background-warning-active` | `var(--neo-palette-warning-800)` | The solid warning fill while it is pressed. |
| `--neo-color-background-warning-subtle` | `light-dark(var(--neo-palette-warning-100), var(--neo-palette-warning-900))` | A quiet warning tint for alert regions. |
| `--neo-color-background-success` | `var(--neo-palette-success-600)` | The solid success fill for confirmation actions. |
| `--neo-color-background-success-hover` | `var(--neo-palette-success-700)` | The solid success fill under the pointer. |
| `--neo-color-background-success-active` | `var(--neo-palette-success-800)` | The solid success fill while it is pressed. |
| `--neo-color-background-success-subtle` | `light-dark(var(--neo-palette-success-100), var(--neo-palette-success-900))` | A quiet success tint for confirmation regions. |
| `--neo-color-background-info` | `var(--neo-palette-info-600)` | The solid info fill for informational actions. |
| `--neo-color-background-info-hover` | `var(--neo-palette-info-700)` | The solid info fill under the pointer. |
| `--neo-color-background-info-active` | `var(--neo-palette-info-800)` | The solid info fill while it is pressed. |
| `--neo-color-background-info-subtle` | `light-dark(var(--neo-palette-info-100),    var(--neo-palette-info-900))` | A quiet info tint for notice regions. |

### Color: Text

Text roles paint words, icons and glyphs. Pick the role by how loud the text should be, not by a raw colour. Status text roles pair with the subtle status backgrounds above, and the `on-<status>` roles pair with the solid status fills.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-color-text-default` | `light-dark(var(--neo-palette-neutral-950), var(--neo-palette-neutral-100))` | Normal body text. |
| `--neo-color-text-strong` | `light-dark(var(--neo-palette-black),       var(--neo-palette-white))` | Headings and text that must stand out. |
| `--neo-color-text-muted` | `light-dark(var(--neo-palette-neutral-800), var(--neo-palette-neutral-400))` | Secondary text that still needs to be read. |
| `--neo-color-text-subtle` | `light-dark(var(--neo-palette-neutral-600), var(--neo-palette-neutral-500))` | Quiet hints and metadata. |
| `--neo-color-text-disabled` | `light-dark(var(--neo-palette-neutral-300), var(--neo-palette-neutral-600))` | Text on a disabled control. |
| `--neo-color-text-inverse` | `light-dark(var(--neo-palette-white),       var(--neo-palette-black))` | Text on an inverse region. |
| `--neo-color-text-accent` | `light-dark(var(--neo-palette-accent-600),  var(--neo-palette-accent-400))` | Accent coloured text and links. |
| `--neo-color-text-on-accent` | `var(--neo-palette-white)` | Text that sits on the solid accent fill. |
| `--neo-color-text-brand` | `light-dark(var(--neo-palette-brand-700),   var(--neo-palette-brand-200))` | Brand coloured text. |
| `--neo-color-text-danger` | `light-dark(var(--neo-palette-danger-700),  var(--neo-palette-danger-300))` | Error text. |
| `--neo-color-text-on-danger` | `var(--neo-palette-white)` | Text that sits on the solid danger fill. |
| `--neo-color-text-warning` | `light-dark(var(--neo-palette-warning-700), var(--neo-palette-warning-300))` | Warning text. |
| `--neo-color-text-on-warning` | `var(--neo-palette-white)` | Text that sits on the solid warning fill. |
| `--neo-color-text-success` | `light-dark(var(--neo-palette-success-700), var(--neo-palette-success-300))` | Success text. |
| `--neo-color-text-on-success` | `var(--neo-palette-white)` | Text that sits on the solid success fill. |
| `--neo-color-text-info` | `light-dark(var(--neo-palette-info-700),    var(--neo-palette-info-300))` | Info text. |
| `--neo-color-text-on-info` | `var(--neo-palette-white)` | Text that sits on the solid info fill. |

### Color: Border

Border roles paint edges. The strong border is the one an outlined field uses when its edge has to be seen on its own. Status borders match the status text and background roles.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-color-border-default` | `light-dark(var(--neo-palette-neutral-200), var(--neo-palette-neutral-800))` | The normal edge between regions. |
| `--neo-color-border-subtle` | `light-dark(var(--neo-palette-neutral-100), var(--neo-palette-neutral-900))` | A barely there edge for quiet separation. |
| `--neo-color-border-strong` | `light-dark(var(--neo-palette-neutral-500), var(--neo-palette-neutral-600))` | An edge that has to be seen on its own. |
| `--neo-color-border-strong-hover` | `light-dark(var(--neo-palette-neutral-600), var(--neo-palette-neutral-500))` | The strong edge under the pointer. |
| `--neo-color-border-repaired` | `var(--neo-color-border-strong)` | The strong edge value, kept for repaired borders. |
| `--neo-color-border-accent` | `var(--neo-palette-accent-600)` | An accent coloured edge. |
| `--neo-color-border-accent-hover` | `light-dark(var(--neo-palette-accent-700),  var(--neo-palette-accent-500))` | The accent edge under the pointer. |
| `--neo-color-border-brand` | `light-dark(var(--neo-palette-brand-600),   var(--neo-palette-brand-400))` | A brand coloured edge. |
| `--neo-color-border-danger` | `light-dark(var(--neo-palette-danger-600),  var(--neo-palette-danger-400))` | An error edge. |
| `--neo-color-border-warning` | `light-dark(var(--neo-palette-warning-600), var(--neo-palette-warning-400))` | A warning edge. |
| `--neo-color-border-success` | `light-dark(var(--neo-palette-success-600), var(--neo-palette-success-400))` | A success edge. |
| `--neo-color-border-info` | `light-dark(var(--neo-palette-info-600),    var(--neo-palette-info-400))` | An info edge. |

### Color: Focus and Shadow

The focus ring shows where keyboard focus sits. Shadow roles give raised surfaces their edge and depth, and the ring colour keeps that edge visible on a dark canvas.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-color-focus-ring` | `light-dark(var(--neo-palette-accent-600),  var(--neo-palette-accent-400))` | The keyboard focus outline colour. |
| `--neo-color-shadow` | `light-dark(var(--neo-palette-shade-3),     var(--neo-palette-shade-5))` | The soft shadow colour under raised surfaces. |
| `--neo-color-shadow-ring` | `light-dark(transparent,                    var(--neo-palette-tint-2))` | The ring colour that keeps a raised edge visible. |
| `--neo-color-shadow-strong` | `light-dark(var(--neo-palette-shade-4),     var(--neo-palette-shade-5))` | The deeper shadow colour for floating layers. |

### Space

Space steps are multiples of 4px. The number is an index into the scale, so a density change can revalue the scale without renaming anything. Use these for gaps, padding and margins instead of raw pixel values.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-space-0-5` | `2px` | Spacing step worth 2px. |
| `--neo-space-1` | `4px` | Spacing step worth 4px. |
| `--neo-space-2` | `8px` | Spacing step worth 8px. |
| `--neo-space-3` | `12px` | Spacing step worth 12px. |
| `--neo-space-4` | `16px` | Spacing step worth 16px. |
| `--neo-space-5` | `20px` | Spacing step worth 20px. |
| `--neo-space-6` | `24px` | Spacing step worth 24px. |
| `--neo-space-8` | `32px` | Spacing step worth 32px. |
| `--neo-space-10` | `40px` | Spacing step worth 40px. |
| `--neo-space-12` | `48px` | Spacing step worth 48px. |
| `--neo-space-16` | `64px` | Spacing step worth 64px. |
| `--neo-space-20` | `80px` | Spacing step worth 80px. |
| `--neo-space-24` | `96px` | Spacing step worth 96px. |

### Control and Density

One sizing family drives buttons, fields, tabs, toolbar items and rows. A density class revalues this family and nothing else, so compact and comfortable layouts come from the same components.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-control-height-small` | `24px` | Small control height at normal density. |
| `--neo-control-height-medium` | `32px` | Medium control height at normal density. |
| `--neo-control-height-large` | `48px` | Large control height at normal density. |
| `--neo-control-height-small-compact` | `20px` | Small control height at compact density. |
| `--neo-control-height-medium-compact` | `26px` | Medium control height at compact density. |
| `--neo-control-height-large-compact` | `40px` | Large control height at compact density. |
| `--neo-control-height-small-comfortable` | `34px` | Small control height at comfortable density. |
| `--neo-control-height-medium-comfortable` | `44px` | Medium control height at comfortable density. |
| `--neo-control-height-large-comfortable` | `60px` | Large control height at comfortable density. |
| `--neo-control-padding-inline-small` | `var(--neo-space-2)` | Side padding inside a small control. |
| `--neo-control-padding-inline-medium` | `var(--neo-space-3)` | Side padding inside a medium control. |
| `--neo-control-padding-inline-large` | `var(--neo-space-4)` | Side padding inside a large control. |
| `--neo-control-font-size-small` | `var(--neo-font-size-caption)` | Text size inside a small control. |
| `--neo-control-font-size-medium` | `var(--neo-font-size-small)` | Text size inside a medium control. |
| `--neo-control-font-size-large` | `var(--neo-font-size-body)` | Text size inside a large control. |
| `--neo-control-gap` | `var(--neo-space-1)` | The gap between parts of a control. |
| `--neo-control-radius` | `var(--neo-radius-medium)` | The corner radius of a control. |
| `--neo-control-border-width` | `var(--neo-border-width-thin)` | The border width of a control. |

### Typography

Type roles keep one variable per property. There is no font shorthand role, so family, weight, size, line height and letter spacing can move on their own.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-font-family-sans` | `'Source Sans 3', sans-serif` | The main text face. |
| `--neo-font-family-display` | `var(--neo-font-family-sans)` | The heading face. |
| `--neo-font-family-mono` | `'Source Code Pro', monospace` | The code face. |
| `--neo-font-smoothing` | `antialiased` | Font smoothing for text rendering. |
| `--neo-font-weight-regular` | `400` | Normal text weight. |
| `--neo-font-weight-medium` | `500` | Medium text weight. |
| `--neo-font-weight-semibold` | `600` | Semibold text weight. |
| `--neo-font-weight-bold` | `700` | Bold text weight. |
| `--neo-font-size-caption` | `0.75rem` | Caption text size. |
| `--neo-font-size-small` | `0.875rem` | Small text size. |
| `--neo-font-size-body` | `1rem` | Body text size. |
| `--neo-font-size-code` | `0.875rem` | Code text size. |
| `--neo-font-size-heading-3` | `1.25rem` | Third level heading size. |
| `--neo-font-size-heading-2` | `1.75rem` | Second level heading size. |
| `--neo-font-size-heading-1` | `2.5rem` | First level heading size. |
| `--neo-line-height-tight` | `1.2` | Tight line height for headings. |
| `--neo-line-height-normal` | `1.5` | Normal line height for body text. |
| `--neo-letter-spacing-heading` | `-0.02em` | Letter spacing for headings. |

### Shape

Shape roles cover corner radius, border width, the focus ring geometry and disabled opacity. The Theme Neo radius scale ends at 8px, so its two largest steps repeat that value.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-radius-none` | `0` | Square corners. |
| `--neo-radius-small` | `4px` | Small corner radius. |
| `--neo-radius-medium` | `8px` | Medium corner radius. |
| `--neo-radius-large` | `8px` | Large corner radius. |
| `--neo-radius-extra-large` | `8px` | Extra large corner radius. |
| `--neo-radius-full` | `9999px` | Fully round corners, for pills and circles. |
| `--neo-border-width-thin` | `1px` | The thin border width. |
| `--neo-border-width-thick` | `2px` | The thick border width. |
| `--neo-focus-ring-width` | `2px` | How thick the focus ring is. |
| `--neo-focus-ring-offset` | `-2px` | How far the focus ring sits from the edge. |
| `--neo-opacity-disabled` | `0.5` | How faded a disabled control looks. |

### Elevation

Elevation roles are complete shadow values. Each one pairs a ring with a shadow, and both colours come from roles, so `light-dark()` carries the scheme for you.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-elevation-0` | `none` | Flat, with no shadow. |
| `--neo-elevation-1` | `0 0 0 1px var(--neo-color-shadow-ring), 0 1px 2px var(--neo-color-shadow)` | A slight lift for cards. |
| `--neo-elevation-2` | `0 0 0 1px var(--neo-color-shadow-ring), 0 4px 16px var(--neo-color-shadow)` | A clear lift for menus and popovers. |
| `--neo-elevation-3` | `0 0 0 1px var(--neo-color-shadow-ring), 0 12px 32px var(--neo-color-shadow)` | A strong lift for dialogs. |
| `--neo-elevation-4` | `0 0 0 1px var(--neo-color-shadow-ring), 0 2px 8px var(--neo-color-shadow-strong), 0 16px 48px var(--neo-color-shadow-strong), 0 32px 80px -16px var(--neo-color-shadow)` | The highest lift for floating layers. |

### Motion

Motion roles name how long a change takes and how it settles. Hover feedback is fast, panels take longer, and list entrances stagger by a small step.

| Variable | Theme Neo value | What it controls |
|---|---|---|
| `--neo-duration-fast` | `120ms` | Hover and press feedback time. |
| `--neo-duration-base` | `200ms` | State change time for chips, badges and fills. |
| `--neo-duration-panel` | `280ms` | Panel and pane movement time. |
| `--neo-duration-stage` | `400ms` | Window level choreography time. |
| `--neo-duration-stagger` | `24ms` | Delay step for list entrances. |
| `--neo-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Easing for entering and settling. |
| `--neo-ease-in` | `cubic-bezier(0.55, 0, 0.55, 0.2)` | Easing for leaving. |

## Finding the hook for one component

Roles are the shared vocabulary. Hooks are where a single component part in a single state gets its value, and
there are far too many to copy into a guide by hand. The theme build already indexes them, so look them up
where the index is rendered:

1. Open the [API docs](https://neomjs.com/docs/) and find the component class page. Every component page
   lists its CSS theme hooks, with the sheet that declares each hook, the roles it binds to and the rules that
   read it.
2. In a checkout, read `resources/theme-hooks.json` after a theme build. It maps each component sheet to its
   hooks, and each hook to its bound roles and readers.
3. In source, the component sheet path mirrors the class path, and the shared bindings live under
   `resources/css/theme-base/`. [Styling and Theming](./StylingAndTheming.md) walks through that lookup with
   a button example.

Reach for a hook when one part of one component should differ. Reach for a role when a whole region or a
whole theme should move together. Reach for the palette only when you are authoring a theme sheet itself.

## Where to go next

- [Styling and Theming](./StylingAndTheming.md) for CSS layers, component styling and creating a theme.
- [Themes on Demand](./ThemesOnDemand.md) for runtime theme loading and switching.
- [Built-in Themes](./BuiltInThemes.md) for the catalog of shipped themes and their classes.
- [The design system decision](../../agentos/decisions/0044-design-system.md) for the reasoning behind the
  three name shapes and the one way token flow.
