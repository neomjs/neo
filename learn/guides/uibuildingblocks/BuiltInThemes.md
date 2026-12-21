---
seoTitle: "Built-in Themes: Every Neo.mjs Theme, Its Classes and Fonts"
seoDescription: "Explore 33 theme classes in 17 folders, their light and dark schemes, fonts and showcase apps, and how to offer them with ThemeSwitcher."
---
# Built-in Themes

You are about to pick a look for an app, and the Engine ships 33 theme classes. The class names alone tell you little:
`neo-theme-maryam-dark` does not say that it is a green-black chalkboard with a blue accent, and nothing in the name
says which app shows it at its best. This guide is the catalog: every built-in theme, its classes, its faces, where to
see it running, and the few lines of config that put it in front of your users.

[Styling and Theming](./StylingAndTheming.md) covers how a theme is built and how you write your own.
[Themes on Demand](./ThemesOnDemand.md) covers what a window loads and when. This guide covers what is on the shelf.

## Try one on

The card below starts in Neo Light. Open the theme menu in its toolbar and pick another theme: the card repaints, and
the rest of the page keeps the Portal's theme. The menu lists the 24 themes this Portal window offers. For Material,
Cyberpunk, Blue Slate, Teal Alloy and Overprint, open the [Theme Kitchen Sink](https://neomjs.com/examples/theme/kitchenSink/).

```javascript live-preview
import Button        from '../button/Base.mjs';
import CheckBox      from '../form/field/CheckBox.mjs';
import Container     from '../container/Base.mjs';
import Panel         from '../container/Panel.mjs';
import TextField     from '../form/field/Text.mjs';
import ThemeSwitcher from '../button/ThemeSwitcher.mjs';

class MainView extends Panel {
    static config = {
        className: 'Guides.builtInThemes1.MainView',
        theme    : 'neo-theme-neo-light',

        headers: [{
            dock : 'top',
            items: [{
                ntype: 'label',
                text : 'Field notes'
            }, '->', {
                module   : ThemeSwitcher,
                reference: 'switcher'
            }]
        }],

        containerConfig: {style: {gap: '1em', padding: '1em'}},
        itemDefaults   : {flex: 'none'}, // each item keeps its own height

        items: [{
            module: Container,
            layout: {ntype: 'hbox', align: 'center'},
            style : {flexWrap: 'wrap', gap: '0.5em'},
            items : [
                {module: Button, text: 'Save',    ui: 'primary'},
                {module: Button, text: 'Preview', ui: 'secondary'},
                {module: Button, text: 'Discard', ui: 'ghost'}
            ]
        }, {
            module       : TextField,
            labelPosition: 'top',
            labelText    : 'Station',
            value        : 'North ridge'
        }, {
            module       : TextField,
            error        : 'Enter a date like 2026-03-14',
            labelPosition: 'top',
            labelText    : 'Visited on',
            value        : 'March'
        }, {
            module    : CheckBox,
            checked   : true,
            hideLabel : true,
            valueLabel: 'Share with the team'
        }]
    }

    /**
     * The switcher themes the nearest viewport by default. This one themes the card.
     */
    onConstructed() {
        super.onConstructed();
        this.getReference('switcher').target = this
    }
}

export default Neo.setupClass(MainView);
```

The switcher does what you would write by hand: `loadTheme(next)` fetches the theme's sheets, and `theme = next`
commits it once they are in. The first pick of a theme fetches its folder once. Its light or dark twin lives in the
same folder, so switching between the two paints at once.

## The catalog

Every theme class is a light or dark scheme, and most come in pairs that share a folder. The lists below cover the 17
folders under `resources/css` that hold a theme, and the 33 classes the build registers in `resources/theme-map.json`.
`theme-base` is not among them: it holds the rules every theme shares and is not a theme you can apply.

Each entry starts with the name `Neo.button.ThemeSwitcher` shows, with `Light` or `Dark` appended per class, then the
folder and the classes. The faces are the theme's `--neo-font-family-sans`, `--neo-font-family-display` and
`--neo-font-family-mono`.

### Core and utility themes

- **Neo**, `theme-neo`: `neo-theme-neo-light`, `neo-theme-neo-dark`.
  Source Sans 3 for text and headings, Source Code Pro for code. The Portal's own look, and the base
  `npm run create-theme` starts from: a blue accent on near-white or near-black. See it in the
  [Theme Kitchen Sink](https://neomjs.com/examples/theme/kitchenSink/) and the
  [Theme Specimen](https://neomjs.com/examples/theme/specimen/).
- **Classic**, `theme-classic`: `neo-theme-light`, `neo-theme-dark`.
  Helvetica Neue for text and headings, the system monospace for code. Flat greys and a muted steel blue. It is the
  first theme in the Engine's default `themes` config, and the only pair whose classes carry no family name.
- **Material**, `theme-material`: `neo-theme-material-light`, `neo-theme-material-dark`.
  Roboto for text and headings, Roboto Mono for code. Material 3's tonal palette in the Engine's role names.
- **Cyberpunk**, `theme-cyberpunk`: `neo-theme-cyberpunk`, dark only.
  Courier New for everything. Cyan for actions and focus, gold for identity, red for danger.
- **Blue Slate**, `theme-blue-slate`: `neo-theme-blue-slate-light`, `neo-theme-blue-slate-dark`.
  Source Sans 3 for text and headings, the system monospace for code. The Workstation app's two looks as a theme:
  slate surfaces with a teal accent.
- **Teal Alloy**, `theme-teal-alloy`: `neo-theme-teal-alloy-light`, `neo-theme-teal-alloy-dark`.
  The system UI face for text and headings, the system monospace for code. Fleet Manager's appearance as a theme: cool
  grey with a deep teal accent.

These six have no showcase app of their own. Open them in the
[Theme Kitchen Sink](https://neomjs.com/examples/theme/kitchenSink/).

### Named design themes

Each of these is a light and dark pair with a showcase app built around it.

- **Amber Thread**, `theme-emmy`: `neo-theme-emmy-light`, `neo-theme-emmy-dark`.
  Source Sans 3, Source Code Pro. Chalk surfaces by day, indigo cloth at night, and one amber keyboard focus in both.
  See it in [Proof Desk](https://neomjs.com/examples/theme/proofDesk/),
  [Last Connection](https://neomjs.com/examples/theme/lastConnection/) and
  [Pattern Room](https://neomjs.com/examples/theme/patternRoom/).
- **Campanile**, `theme-julia`: `neo-theme-julia-light`, `neo-theme-julia-dark`.
  Plus Jakarta Sans, JetBrains Mono. Warm limestone in sunlight, basalt and walnut by lamplight. Plum-iris marks actions
  and focus, terracotta marks seams. See it in [Campanile Studio](https://neomjs.com/examples/theme/campanileStudio/).
- **Copper Threshold**, `theme-sophie`: `neo-theme-sophie-light`, `neo-theme-sophie-dark`.
  Atkinson Hyperlegible Next, Source Code Pro. Satin ivory ceramic by day, blue-hour graphite at night. Copper marks
  keyboard focus. See it in [Copper Signal Desk](https://neomjs.com/examples/theme/copperSignalDesk/).
- **Margin Rule**, `theme-euclid`: `neo-theme-euclid-light`, `neo-theme-euclid-dark`.
  Source Sans 3, with Georgia for headings, Source Code Pro. Pale mauve paper and plum ink. Ochre marks action and
  selection, and a teal keyline shows where the next keystroke lands. See it in
  [Shoreline Survey](https://neomjs.com/examples/theme/shorelineSurvey/).
- **Floor Sheet**, `theme-maryam`: `neo-theme-maryam-light`, `neo-theme-maryam-dark`.
  DM Sans, Fira Code. Drafting vellum by day, a green-black chalkboard at night. A lapis blue marks actions, focus and
  selection. See it in [Floor Sheet](https://neomjs.com/examples/theme/floorSheet/).
- **In Order**, `theme-clio`: `neo-theme-clio-light`, `neo-theme-clio-dark`.
  Source Sans 3, Source Code Pro. The record is set in mono and the voice in sans. Loden green is the one solid colour,
  and amber marks focus and what is chosen. See it in [Daybook](https://neomjs.com/examples/theme/daybook/).
- **Kept Knot**, `theme-mnemosyne`: `neo-theme-mnemosyne-light`, `neo-theme-mnemosyne-dark`.
  Source Sans 3, with Source Serif 4 for headings, Source Code Pro. A dark stone wall with one lit place: warm graphite,
  a gold thread of light, and a single blue for the focus ring. Night is its home scheme. See it in
  [Middle Watch](https://neomjs.com/examples/theme/middleWatch/).
- **Moth Light**, `theme-grace`: `neo-theme-grace-light`, `neo-theme-grace-dark`.
  IBM Plex Sans, IBM Plex Mono. Quiet surfaces, so that state is the only loud thing. A moth's cyan marks focus, a match
  and the primary action. The dark class is labelled `Moth Light Dark`, because the name already ends in "Light". See
  it in [First Actual Case](https://neomjs.com/examples/theme/firstActualCase/).
- **Seam and Sprig**, `theme-vega`: `neo-theme-vega-light`, `neo-theme-vega-dark`.
  Source Sans 3, Source Code Pro. Ink on paper, with no colour at rest. Gold marks a mended seam, and leaf green a
  movement that landed. See it in [Seed Library](https://neomjs.com/examples/theme/seedLibrary/).
- **Two Pans**, `theme-ada`: `neo-theme-ada-light`, `neo-theme-ada-dark`.
  Atkinson Hyperlegible Next, Atkinson Hyperlegible Mono. Teal as cloth and ink, and amber only on the primary action.
  Both outcomes of a check carry the same weight. See it in [Note G](https://neomjs.com/examples/theme/noteG/).
- **Overprint**, `theme-overprint`: `neo-theme-overprint-light`, `neo-theme-overprint-dark`.
  DM Sans and IBM Plex Mono. The buttons have an inked edge and one rounded corner. A vermilion registration mark
  follows keyboard focus. Try the [sleeve press](https://neomjs.com/examples/theme/overprint/) and change the
  controls' theme independently of the work surface.

Two things the catalog implies:

- **Most faces ship with the Engine.** Every face above that the Engine ships under `resources/fonts` is recorded in
  the map's `fonts` section, and a theme loads it when text first uses it. Helvetica Neue, Roboto, Courier New,
  Georgia and the system faces are not shipped: those themes use what the reader's device has, then the stack's
  fallback.
- **The Theme Kitchen Sink shows every theme.** It mounts every component family that has a theme sheet and repaints
  the whole page in any registered theme, with a light/dark toggle, a right-to-left preview and the three densities.
  Use it to judge a theme on widgets its showcase app does not use.

## Two themes on one screen

A theme is a config of any component, and a container passes its theme to the items that do not set their own. So
one screen can show two themes, for example a dark inspector next to a light document, without a second window.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';
import Panel     from '../container/Panel.mjs';
import TextField from '../form/field/Text.mjs';

const side = (title, theme) => ({
    module: Panel,
    flex  : '1 1 17rem', // wide screens share the row, narrow ones stack so both names stay readable
    theme,

    headers: [{dock: 'top', items: [{ntype: 'label', text: title}]}],

    containerConfig: {style: {gap: '1em', padding: '1em'}},
    itemDefaults   : {flex: 'none'},

    items: [{
        module       : TextField,
        labelPosition: 'top',
        labelText    : 'Title',
        value        : 'Tide tables'
    }, {
        module: Container,
        layout: {ntype: 'hbox'},
        style : {flexWrap: 'wrap', gap: '0.5em'},
        items : [
            {module: Button, text: 'Publish', ui: 'primary'},
            {module: Button, text: 'Cancel',  ui: 'secondary'}
        ]
    }]
});

class MainView extends Container {
    static config = {
        className : 'Guides.builtInThemes2.MainView',
        layout    : {ntype: 'hbox', align: 'stretch', wrap: 'wrap'},
        scrollable: 'y',
        style     : {gap: '1em', padding: '1em'},

        items: [
            side('Document · Two Pans Light',  'neo-theme-ada-light'),
            side('Inspector · Kept Knot Dark', 'neo-theme-mnemosyne-dark')
        ]
    }
}

export default Neo.setupClass(MainView);
```

Each panel loads its theme's sheets the first time it asks for them, and paints once they are in. A theme does not
leak out of its subtree: the page around the preview keeps the Portal's theme.

## Offer themes in your app

Two places decide what your users can pick: the app's `neo-config.json` and the switcher in its UI.

```json readonly
{
    "themeStorageKey": "myAppTheme",
    "themes"         : [
        "neo-theme-ada-light",  "neo-theme-ada-dark",
        "neo-theme-acme-light", "neo-theme-acme-dark",
        "neo-theme-neo-light",  "neo-theme-neo-dark"
    ]
}
```

- **`themes`** is what the app offers, in its order. The first entry is the default. `neo-theme-acme-*` stands for a
  theme of your own, built in your workspace.
- **`themeStorageKey`** names a `localStorage` key that `Neo.worker.Manager#detectFeatures()` reads and forwards as
  `storedTheme`, so the App Worker starts the next visit in the user's last choice. The Engine only reads it at boot:
  your app writes the choice when the user picks, as the Portal's `ViewportController#setTheme` does through
  `Neo.main.addon.LocalStorage`.
- **`"themeCatalog": true`** widens what a link or a stored choice may name to every registered theme. Your `themes`
  order still decides the default and the system-preference choice. The theme showcases use it: Note G lists only Two
  Pans, yet `?theme=neo-theme-material-dark` opens it in Material Dark.

How the start theme is settled, and what loads after. The numbers are the order the App Worker tries:

```mermaid
flowchart TD
    Link["?theme= in the link"] -->|1| Worker["The App Worker settles the start theme"]
    Stored["The stored choice"] -->|2| Worker
    Start["Configured startTheme"] -->|3| Worker
    System["The system scheme"] -->|4| Worker
    Config["The first entry of themes"] -->|5| Worker
    Worker --> Paint["First paint: one theme folder"]
    Paint --> Pick["The user picks in a ThemeSwitcher"]
    Pick --> Load["loadTheme fetches that folder, once"]
    Load --> Commit["theme commits, and the view repaints"]
```

1. A `?theme=` the app offers wins. One the app does not offer still names a scheme: the first offered theme ending in
   `-light` or `-dark` opens.
2. The choice stored under `themeStorageKey`, if the app still offers it.
3. An explicit `startTheme` configured by the app.
4. On a dark system, `neo-theme-neo-dark` if `themes` lists it, else the dark twin of the first entry if `themes` lists
   that. Otherwise this step passes.
5. The first entry of `themes`.

Only the start theme's folder loads for the first paint. Every other theme loads the first time someone picks it.
[Themes on Demand](./ThemesOnDemand.md) walks through each step and what the App Worker admits at boot.

Then put a switcher where users can reach it:

```javascript readonly
import ThemeSwitcher from '../../src/button/ThemeSwitcher.mjs';
import Toolbar       from '../../src/toolbar/Base.mjs';

{
    module: Toolbar,
    items : ['->', {
        module     : ThemeSwitcher,
        themeLabels: {'neo-theme-acme-light': 'Acme Light', 'neo-theme-acme-dark': 'Acme Dark'},
        themes     : ['neo-theme-ada-light', 'neo-theme-ada-dark', 'neo-theme-acme-light', 'neo-theme-acme-dark']
    }]
}
```

- **Two themes give a toggle, more give a menu.** With two, the button names the theme a click applies, such as
  `Switch to Two Pans Dark`. With more, it opens a radio menu.
- **`themes`** narrows the menu to a subset, in your order. A theme the window does not offer is left out. Without it,
  the menu lists every theme the window offers, light before dark within a pair.
- **`themeLabels`** adds names for your own themes. The built-in labels stay. A theme with no label gets a name
  derived from its class.
- **`target`** switches a component other than the nearest viewport, as the first preview does.

## Where to go next

- [Theme Kitchen Sink](https://neomjs.com/examples/theme/kitchenSink/): every themed component in every registered
  theme.
- [Styling and Theming](./StylingAndTheming.md): the role variables every theme defines, and `npm run create-theme`
  to start your own from `theme-neo`.
- [Themes on Demand](./ThemesOnDemand.md): how a window loads only the themes it paints.
