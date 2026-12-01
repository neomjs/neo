# Styling and Theming in Neo.mjs

This guide provides a comprehensive overview of how to style your Neo.mjs applications, from basic component styling to creating entirely new themes.

## Find a theme hook

Start with the part and state you want to change. In `resources/css/src/button/Base.css`, the hover rule reads a button variable. The `.neo-button-primary` variant gives that variable its primary value. The shared bindings in `resources/css/theme-base/button/Base.css` show the roles behind the component defaults.

### One primary button

Search for **primary** to find the Button variant. The **accent** roles supply its action colors. Set the variant's component variable on the button itself to change a single state.

```javascript readonly
{
    ntype: 'button',
    text : 'Publish',
    ui   : 'primary',
    style: {
        '--neo-button-primary-background-color-hover': 'var(--neo-color-background-accent-active)'
    }
}
```

Hover Publish. Its fill changes from the resting accent to the active accent for the current scheme. In Neo, you’ll see the color normally used when pressing the button. Material uses the same color for hover and active.

### A group of controls

If you look for **focus-color**, the shared role is `--neo-color-focus-ring`. Set it on the container when related controls should share a focus color. The inline role gives that container a local CSS scope in its current theme.

```javascript readonly
{
    ntype: 'container',
    style: {'--neo-color-focus-ring': 'var(--neo-color-border-warning)'},
    items: [
        {ntype: 'button', text: 'Publish', ui: 'primary'},
        {ntype: 'button', text: 'Preview'}
    ]
}
```

Tab through the two buttons to see the warning-colored outline. Set the role to `null` in the container's `style` config to restore its inherited value. A descendant with an explicitly assigned theme starts its own theme boundary.

For defaults that apply throughout a theme, set roles in that theme's `Global.css`. Set widget-specific values in its component file, using its declared theme class.

### Any other component

Every component works the way the button does. Its stylesheet path mirrors its class (see [CSS File & Namespace Mapping](#4-css-file--namespace-mapping)): `Neo.component.Chip` reads its paint in `resources/css/src/component/Chip.css`, and each `var(--neo-chip-…)` there is a hook, such as `--neo-chip-background-color`. `resources/css/theme-base/component/Chip.css` binds each hook to its default role. The theme build also writes an index of every hook, `resources/theme-hooks.json`. To list one component's hooks:

```bash readonly
node -e "const {components} = require('./resources/theme-hooks.json'); console.log(components['component/Chip.css'].map(hook => hook.name))"
```

The index exists after a theme build (`npm run build-themes`). To change a hook for a whole theme, set it in that theme's sheet at the path the class mirrors, under the theme's classes. For a theme generated as `theme-acme` (see [Creating a New Theme](#7-creating-a-new-theme)):

```css readonly
/* resources/css/theme-acme/component/Chip.css */
.neo-theme-acme-light,
.neo-theme-acme-dark {
    --neo-chip-background-color: var(--neo-color-background-accent-subtle);
}
```

A role keeps the chip legible in both schemes; a literal color works too, if the text still reads on it.

## The Core Concepts

Styling in Neo.mjs is a layered system designed for both performance and flexibility. It combines component-level styles, a plain-CSS theme engine, and a lazy-loading mechanism to ensure that only the necessary CSS is loaded at any given time.

Here are the key pillars of the styling system:

1.  **Component-Based Styles**: Applying styles directly to component instances.
2.  **VDOM-Based Styles**: How component styles are translated into the virtual DOM.
3.  **CSS & Theming**: The structure of the CSS source files and how themes are built.
4.  **Theme Inheritance**: How themes can extend and override base styles.
5.  **Build Process**: The scripts that copy the CSS theme sources into the build.
6.  **Lazy Loading**: How the engine efficiently loads theme styles on demand.

Let's dive into each of these areas.

## 1. Component-Based Styles

The primary way to style individual components is through configuration properties on the component itself. The `Neo.component.Base` class provides several key configs for this purpose.

### `style`

For applying inline CSS styles, use the `style` config. It accepts a standard JavaScript object. While the recommended convention is to use camelCased keys for CSS properties, you can also use quoted kebab-case keys.

```javascript readonly
// Recommended: camelCase
{
    ntype: 'button',
    text: 'Click Me',
    style: {
        backgroundColor: 'blue',
        color: 'white',
        borderRadius: '5px'
    }
}

// Also valid: quoted kebab-case
{
    ntype: 'button',
    text: 'Click Me',
    style: {
        'background-color': 'blue',
        'color': 'white',
        'border-radius': '5px'
    }
}
```

This will be rendered as `style="background-color: blue; color: white; border-radius: 5px;"` on the component's main HTML element.

### `cls`

To apply CSS classes, use the `cls` config, which accepts an array of strings.

```javascript readonly
{
    ntype: 'panel',
    cls: ['my-custom-panel', 'another-class']
}
```

Neo.mjs will automatically add its own classes for theming and functionality, so your custom classes will be merged with the engine's classes.

### `ui`

The `ui` config is a special styling hook that provides a simple way to apply a predefined set of styles to a component. It works by adding a CSS class in the format `neo-<ntype>-<ui>`.

For example, if you have a button:

```javascript readonly
{
    ntype: 'button',
    text: 'Important Button',
    ui: 'primary'
}
```

This will add the class `neo-button-primary` to the button's element, allowing you to target it with specific styles in your theme.

#### Implementing a Custom `ui` Style

To create your own `ui` variant, you simply add the corresponding CSS rule to your theme's CSS file. For example, to create a "success" button style, you would first set the config:

```javascript readonly
{
    ntype: 'button',
    text: 'Save Changes',
    ui: 'success'
}
```

Then, in your theme's CSS file (e.g., `resources/css/theme-my-theme/button/Base.css`), give the variant its component variables. The button's own rule reads them. A theme sheet sets variables, not properties: the engine's rules sit in a later cascade layer, so a `background-color` set here would lose to them (see [Cascade Layers Decide Who Wins](#cascade-layers-decide-who-wins)).

```css readonly
.neo-button-success {
    --neo-button-background-color: #28a745; /* Green for success */
    --neo-button-color           : white;
}
```

### Advanced Styling: Wrappers and Root Nodes

For more advanced control, `Neo.component.Base` provides a set of five style and class-related configs. Understanding them requires understanding the difference between a component's **outermost node** and its **logical root node** (`getVdomRoot()`).

-   For many simple components, these two nodes are the same.
-   For complex components, the logical root might be a child of the outermost node. For example, a grid cell component's logical root might be a `<div>`, but its outermost node is the `<td>` that wraps it.

This distinction explains the purpose of the different configs:

-   **`style`**: An object of inline styles applied to the component's **logical root node**.
-   **`cls`**: An array of CSS classes applied to the component's **logical root node**.
-   **`wrapperStyle`**: An object of inline styles applied to the component's **outermost node**. This is only needed when the outermost node is different from the logical root.
-   **`wrapperCls`**: An array of CSS classes applied to the component's **outermost node**, for the same reason as `wrapperStyle`.
-   **`baseCls`**: An array of fundamental CSS classes applied by the component class itself for its core functionality. This is for internal engine use and is automatically merged into the final `cls` array.

### Best Practice: `cls` vs. `style`

Whenever possible, it is considered **best practice to use `cls` instead of `style`**. Defining styles in CSS classes keeps your component definitions cleaner and makes your styles more reusable and maintainable.

The `style` config should be reserved for situations where style properties are being calculated dynamically at runtime and are specific to that single component instance. A perfect example is a resizable `Dialog` component. As a user drags the corner of the dialog, the engine will dynamically update its `width` and `height` via the `style` config. These are transient, calculated values that don't belong in a reusable CSS class.

## 2. VDOM-Based Styles

All component configurations, including `style` and `cls`, are ultimately applied to the component's Virtual DOM (VDOM) tree. The engine then efficiently updates the real DOM based on changes to the VDOM.

When you change a style-related config at runtime, the component's `afterSet` hook for that config (e.g., `afterSetStyle()`) is triggered. This hook updates the VDOM, and the engine's rendering pipeline applies the changes to the live DOM. This reactive system ensures that UI updates are fast and automatic.

### Where to Apply Styles: A Critical Distinction

To avoid conflicts and ensure the reactive system works correctly, it is critical to follow this rule:

-   **For the component's root VDOM node(s):** Always use the component-level configs (`cls`, `style`, `wrapperCls`, `wrapperStyle`). Do **not** add `cls` or `style` attributes directly to the root node within the `vdom` object itself. This allows the engine to manage these styles reactively. If you set them directly on the VDOM root, your styles could be overwritten by a config change, or they could conflict with it.

-   **For all other descendant VDOM nodes:** Use the standard inline `cls` (as an array) and `style` (as an object) attributes directly inside the VDOM structure. This is the correct and intended way to style the inner parts of your component.

```javascript readonly
// GOOD EXAMPLE
{
    ntype: 'container',
    // Use component configs for the root node
    cls: ['my-container'],
    style: { border: '1px solid blue' },

    // Define VDOM with inline styles for descendants
    vdom: {
        // No cls or style here!
        cn: [{
            tag: 'h1',
            cls: ['my-title'], // Correct for a descendant
            style: { color: 'blue' }, // Correct for a descendant
            text: 'My Component'
        }, {
            // ... other descendant nodes
        }]
    }
}
```

## 3. CSS & Theming

Neo.mjs's theme sources are plain CSS, using native nesting. The source files are located in the `resources/css` directory.

The structure is typically:

-   `resources/css/src/`: Contains the base structural styles for all components. These are the un-themed, core styles.
-   `resources/css/theme-base/` contains the shared component variables and their role bindings.
-   `resources/css/theme-classic/` contains the Classic Light and Dark palette, roles, and widget overrides. The theme classes are `neo-theme-light` and `neo-theme-dark`.

Within each of these folders, the CSS files are organized to mirror the component's namespace in the `src` directory. For example, the styles for `Neo.button.Base` would be located at:

-   `resources/css/src/button/Base.css`
-   `resources/css/theme-base/button/Base.css`
-   `resources/css/theme-classic/button/Base.css`

### The Browser Reads a Build, Not Your Sources

In development Neo.mjs serves **JavaScript from source** as native ES modules, so a class change is live on reload. **CSS is different:** the browser loads the built stylesheets from `dist/development/css/`, which are only as fresh as your last theme build. Edit a sheet in `resources/css` without rebuilding and you get current JS against an older stylesheet — a render that is confidently wrong, and whose first suspect is always your component code rather than the build.

**The workflow that makes that state impossible** — two steps, and worth making a habit:

1. **On a fresh checkout — and after any `git pull` or branch switch that brings someone else's CSS changes**, build the themes:

    ```bash readonly
    npm run build-themes -- -n -e dev -t all
    ```

    Those flags are not optional decoration: without `-n` the script stops to *ask* you which themes and environment to build, and `-e dev -t all` is what produces the full set the browser and the suites expect. This is the exact string the watcher, the dev server and the e2e preflight all print when they refuse — they share one constant, so the command you are told to run is always the command documented here.

    The built CSS is gitignored, so it never travels with a pull or a branch switch. The watcher only rebuilds what it *observes changing*, which means incoming CSS changes are covered when the watcher happens to be running and missed entirely when it is not. Rebuilding after a pull costs seconds and removes the question.

2. **Before you start editing CSS**, start the watcher and leave it running:

    ```bash readonly
    npm run watch-themes
    ```

    It rebuilds each sheet you touch, so the built CSS cannot fall behind your sources while you work.

The watcher is also your safety net if you skip step 1: it **refuses to start** against an incomplete or stale build, names exactly which outputs are missing or stale, and prints the rebuild command. A watcher that started anyway would silently paper over the problem, so a startup failure here is the feature.

Two things worth knowing about the failure mode itself:

- `npm run server-start` warns when served CSS trails your sources, but **that warning is a dev-server feature.** Serve the same app from anything else — an IDE's built-in web server, `python -m http.server`, nginx — and there is no signal at all.
- The browser-based suites never run against a stale build, by two different mechanisms: the **e2e and component** suites *materialize* fresh assets in their shared `globalSetup`, while the **visual** suite *refuses to run* and points you at the rebuild. Either way a green suite is **not** evidence that what you are looking at in your own browser is current — the suites fixed their own inputs, not yours.

## 4. CSS File & Namespace Mapping

For the automatic lazy-loading of theme files to work, it is **critical** that the path of a CSS file mirrors the namespace of the JavaScript class it styles. The build process uses this convention — together with the theme class selectors declared in each theme folder's `Global.css` — to generate `resources/theme-map.json`.

```mermaid
flowchart TD
    GlobalCss["Theme Global.css selectors (.neo-theme-*)"] --> ThemeBuild["build-themes / watch-themes"]
    ComponentCss["src, theme-base & theme-* component sheets"] --> ThemeBuild
    ThemeBuild --> ThemeMap["resources/theme-map.json (themes: class -> folders + class namespaces)"]
    ThemeMap --> AppWorker["Neo.worker.App (resolves window themes & class chains)"]
    AppWorker --> StylesheetAddon["Neo.main.addon.Stylesheet (requests src, theme-base & mapped folders once)"]
```

### Engine Components

For standard engine components, the mapping is direct. The path within `resources/css/src` (or a theme folder) matches the class path after `Neo.`.

-   **JS Class:** `src/button/Base.mjs` (which defines `Neo.button.Base`)
-   **Maps to CSS:** `resources/css/src/button/Base.css`

### Application Components (The `view` rule)

Applications follow a similar rule, but with one important exception: the `view` folder in the JavaScript path is **omitted** from the CSS path. It is a mandatory convention that only components inside an application's `view` folder should have associated CSS files.

-   **JS Class:** `apps/portal/view/Viewport.mjs` (defines `Portal.view.Viewport`)
-   **Maps to CSS:** `resources/css/src/apps/portal/Viewport.css`

Notice how `view/` is not present in the CSS path. The engine's build tools and runtime loader are specifically coded to handle this convention. Adhering to it is essential for your application's styles to be loaded correctly.

## 5. Theme Inheritance

The theming engine uses a powerful and automatic inheritance model. You **do not** need to manually `@import` base styles into your theme's CSS files. The engine handles this for you at runtime.

Here's how it works: When a component is created, the `insertThemeFiles()` method (in `src/worker/App.mjs`) inspects the component's entire JavaScript prototype chain. It walks **up** the chain from the component's class (e.g., `MyApp.view.CustomButton`) through its parents (like `Neo.button.Base`, `Neo.component.Base`, etc.) and loads the corresponding CSS file for each class that has one.

This means that the styles from `src` are always loaded as the base, and your theme's styles are automatically applied on top of them as overrides.

This approach has two major benefits:
1.  **Simplicity:** Your theme files only need to contain the specific styles you want to change. You don't need to worry about managing complex CSS imports.
2.  **Accuracy:** The CSS inheritance perfectly mirrors the JavaScript class inheritance.

A theme file can therefore be very clean and focused:

```css readonly
/* Dark section of resources/css/theme-classic/button/Base.css */

/* No @import needed! */

:root .neo-theme-dark {
    --neo-button-background-color: #3c3f41;
    --neo-button-color: #bbb;
}
```

This inheritance follows **JavaScript classes**, not a relationship between theme names. Each configured theme loads its own value sheets, whose selectors must match that theme's class. To start a custom theme from an existing skin, generate an editable snapshot as described below; listing both names in `themes` does not retarget the base skin's selectors to the new theme.

## 6. Architecting Nestable Themes

A key feature of the Neo.mjs theming architecture is the ability to nest components with different themes inside each other. For example, you could have a dark-themed grid inside a light-themed panel. To make this work reliably, themes must follow a strict separation of concerns.

**The Golden Rule:**
-   **`resources/css/src/` defines structure:** The CSS files in the `src` directory should define all the CSS selectors and structural properties (like `display`, `position`, `overflow`, etc.). They use CSS variables (`var()`) for all cosmetic properties (like `color`, `background-color`, `border`, etc.).
-   **`resources/css/theme-*/` defines the skin:** Theme files should, ideally, **only** contain definitions for CSS variables. They should not introduce new selectors or override structural properties.

### A Practical Example: `list/Base.css`

This principle is clearly demonstrated in the styling for `Neo.list.Base`.

**Structure (`src/list/Base.css`):**
```css readonly
.neo-list-wrapper {
    background-color: var(--neo-list-container-background-color);
    border          : var(--neo-list-container-border);
    overflow        : hidden;
    position        : relative;
}

.neo-list-item {
    background-color: var(--neo-list-item-background-color);
    padding         : var(--neo-list-item-padding);
    /* ... more structural styles */
}
```
This file sets up the rules. It says that a `.neo-list-wrapper` *can* have a `border`, and its value is determined by the `--neo-list-container-border` variable.

The dark section of `theme-classic/list/Base.css` gives the list its border.
```css readonly
:root .neo-theme-dark {
    --neo-list-container-border: 1px solid #282829;
    /* ... other dark theme variables */
}
```
The light section resets that value.
```css readonly
:root .neo-theme-light {
    --neo-list-container-border: 0;
    /* ... other light theme variables */
}
```
The light theme explicitly sets the border variable to `0`. This is called **nullification**. It's critical for nesting. If a light-themed list is placed inside a dark-themed component, this rule ensures the list does not incorrectly inherit the dark theme's 1px border. It actively resets the property defined in the `src` structure.

### Cascade Layers Decide Who Wins

The theme build puts every sheet into a cascade layer chosen by its folder, and starts each built sheet with the same order statement, so the order holds whichever sheet the browser loads first. Weakest first:

| Layer | Sheets |
|---|---|
| `neo.vendor` | CSS the engine loads from outside the theme build: Font Awesome, Highlight.js, an editor's or a map's own |
| `neo.roles` | `theme-<name>/Global.css` |
| `neo.base` | `theme-base/**` |
| `neo.theme` | `theme-<name>/<pkg>/**`, a theme's per-widget value sheets |
| `neo.rules` | `src/**`, the structural rules |
| `neo.apps.base` | `theme-base/apps/**` and `theme-base/examples/**`, an application's defaults |
| `neo.apps.theme` | `theme-<name>/apps/**` and `theme-<name>/examples/**`, a theme's values for an application |
| `neo.apps.rules` | `src/apps/**` and `src/examples/**`, an application's own rules |

A later layer wins over an earlier one whatever the selectors weigh. An application's projection therefore outranks the engine's value sheet at any weight, with no `:where()` arithmetic and no `!important`:

```css readonly
/* engine: resources/css/theme-base/tooltip/Base.css, layer neo.base */
[class*="neo-theme-"] {
    --neo-tooltip-background-color: var(--neo-color-background-accent);
}

/* application: theme-neo/apps/myapp/Viewport.css, layer neo.apps.theme */
.neo-theme-neo-dark {
    --neo-tooltip-background-color: var(--myapp-panel-2);
}
```

The three `neo.apps` positions follow the same rule, so a theme's value for an application outranks the application's default in `theme-base` whichever sheet arrives first. Inside one layer or position, specificity and source order still decide.

Three things sit outside the order:

- **Unlayered CSS beats every layer.** Rules inserted at runtime (`util/Css.insertRules`) stay unlayered so they win, and so does a sheet an application links in its own `index.html`.
- **`!important` inverts the order.** An important declaration in an earlier layer beats one in a later layer, and any layered important declaration beats an unlayered one. An engine `!important` is an invariant no application rule can override; only an inline style can.
- **No sheet under `resources/css` writes `@layer`.** The build fails a sheet that does: the folder decides the layer, once, in the build.

### Bad Practice & The Right Way Forward

While you technically *can* add new selectors or structural overrides inside a theme file, it is considered **bad practice** if you want your theme to be nestable and composable with other themes. Doing so can lead to unpredictable side effects when themes are mixed and matched.

**What if a needed selector doesn't exist in `src`?**

There might be cases where your custom design requires styling a part of a component that doesn't have a dedicated CSS class or selector in the base `src` files. Here is the recommended workflow:

1.  **Temporarily add the selector to your theme:** To keep your project moving, it is acceptable to add the new structural selector directly into your theme's CSS file as a temporary measure.
2.  **Open a feature request:** Immediately after, you should open a feature request ticket in the [Neo.mjs GitHub repository](https://github.com/neomjs/neo/issues). The ticket should describe the component you are styling and the new selector(s) you need.

This process allows you to continue your work without being blocked, while also contributing back to the engine. Once the new selectors are added to the `src` files in a future Neo.mjs update, you can refactor your theme to remove the temporary structural code and use the new, official CSS variables instead. This keeps themes clean and aligned with the engine's architecture for the long term.

If you are creating a one-off, custom theme that will never be nested, this rule is less critical. However, for creating robust, reusable themes, sticking to the "structure vs. skin" separation is essential.

### Value Typography vs. Interface Chrome

Data-heavy skins often pair a proportional sans face (`--neo-font-family-sans`) on labels, column headers, buttons, and navigation menus with a fixed-advance monospace face (`--neo-font-family-mono`) on stored record values and picker options. Because `theme-base` binds `--neo-grid-cell-font-family` and `--neo-combobox-option-font-family` to `inherit` (preserving surrounding app/container font inheritance by default) while exposing each value reader through its own component variable, a theme or scoped `cellCls` can opt into monospace values (such as `var(--neo-font-family-mono)`) without shifting surrounding chrome:

| Hook | Value sheet | What it styles | What stays on its own font |
|---|---|---|---|
| `--neo-grid-cell-font-family` | `grid/Body.css` | `.neo-grid-cell` record text | `.neo-grid-header-button`, icon columns (`Neo.grid.column.Icon`), and component columns (`Neo.grid.column.Component`) |
| `--neo-combobox-option-font-family` | `form/field/ComboBox.css` | `.neo-combobox-list .neo-list-item` option rows, including floating popups mounted on `document.body` | Ordinary `Neo.list.Base` navigation lists, `Neo.menu.List` command menus, and checkbox/icon glyphs |
| `--neo-textfield-input-font-family` | `form/field/Text.css` | `<input>` / `<textarea>` text and `ComboBox` typeahead hints | `.neo-textfield-label`, `.neo-textfield-sublabel`, and `.neo-button-text` |
| `--neo-selectfield-input-font-family` | `form/field/Select.css` | Native `<select>` and `<option>` values | `.neo-selectfield-label` |

```css readonly
/* resources/css/theme-my-ledger/grid/Body.css (layer neo.theme) */
.neo-theme-my-ledger-light,
.neo-theme-my-ledger-dark {
    --neo-grid-cell-font-family: var(--neo-font-family-mono);
}

/* resources/css/theme-my-ledger/form/field/ComboBox.css (layer neo.theme) */
.neo-theme-my-ledger-light,
.neo-theme-my-ledger-dark {
    --neo-combobox-option-font-family: var(--neo-font-family-mono);
}
```

When a `ComboBox` or other `Neo.form.field.Picker` opens inside a nested themed container, `Picker` resolves the closest explicit `theme` config or `neo-theme-*` class along its component ancestry and stamps it onto the floating `.neo-picker-container` on `document.body`, so both `color-scheme` and `--neo-combobox-option-font-family` follow the inner container rather than the outer page.

### Density Classes

Every theme's `Global.css` defines a single `--neo-control-*` sizing family (`--neo-control-height-{small,medium,large}`, `--neo-control-height-{small,medium,large}-{compact,comfortable}`, `--neo-control-padding-inline-*`, `--neo-control-font-size-*`, `--neo-control-gap`) that buttons, form fields, toolbars, tabs, and rows read through `theme-base`. Instead of writing per-component pixel overrides when an application needs a denser data workspace or larger touch targets, apply one of the two engine density classes declared in `resources/css/src/Global.css`, which re-point `--neo-control-height-*` at the active theme's own compact or comfortable roles:

| Class | Theme Neo (`small / medium / large`) | Theme Material (`small / medium / large`) | Control gap & inline padding | Intended use |
|---|---|---|---|---|
| *(default — omitted)* | `24 / 32 / 48px` | `32 / 40 / 56px` | Theme default | Standard desktop or theme-native rhythm |
| `.neo-density-compact` | `20 / 26 / 40px` | `26 / 32 / 46px` | `2px` gap; `4 / 8 / 12px` inline padding | High-density tables, toolbars, inspector sidebars, and trading/operations views |
| `.neo-density-comfortable` | `34 / 44 / 60px` | `38 / 48 / 64px` | `8px` gap; `12 / 16 / 24px` inline padding | Touch-first layouts and spacious forms |

Because `resources/css/src/Global.css` compiles into `neo.rules` (after every theme's `neo.roles` sheet) while reading each theme's `--neo-control-height-*-{compact,comfortable}` roles, adding `neo-density-compact` or `neo-density-comfortable` to a viewport or nested container steps cleanly from the active theme's own scale across every registered theme without repeating theme-specific CSS:

```javascript readonly
// Viewport-wide compact density:
cls: ['my-viewport', 'neo-density-compact']

// Or a compact inspector panel nested inside a default-density viewport:
{
    module: Panel,
    cls   : ['neo-density-compact'],
    items : [/* buttons, fields, and toolbars inherit the compact --neo-control-* scale */]
}
```

When a nested `Neo.component.Base` carries a density class without its own `neo-theme-*` class, the engine automatically attaches `neo-theme-scope` to that node so `theme-base` and enclosing `@scope` widget bindings re-evaluate against the local `--neo-control-*` values (for plain DOM elements outside a Neo component, pair the density class with `neo-theme-scope` explicitly). To preview all three densities live across every registered theme, open the Display Settings popover in `examples/theme/kitchenSink/index.html`.

**Toolbar gap opt-out (`--neo-toolbar-gap`):** Standalone `Neo.toolbar.Base` instances read `gap: var(--neo-toolbar-gap)` (bound to `--neo-control-gap` in `theme-base/toolbar/Base.css`) inside zero-specificity `:where(.neo-toolbar)`, so adjacent toolbar buttons separate cleanly and track density by default. Flush engine toolbar subclasses (`grid/header`, `grid/footer`, `tab/header`, `Breadcrumb`, `Paging`, dialog header/footer toolbars, and calendar headers) reset `--neo-toolbar-gap: 0`. If an application toolbar already spaces its buttons with explicit CSS margins or requires flush edges, set `--neo-toolbar-gap: 0;` (or an explicit `gap`) on that toolbar's class so spacing is not doubled.

## 7. Creating a New Theme

Start from an existing theme with the theme generator. It gives you the base's value sheets under a new theme name, so you can change the palette without reconstructing every component's variables or editing the installed engine.

1.  **Choose a Base Theme and Generate Your Source:**
    In a workspace generated by `neo-app`, install the selector parser as a development dependency once. Use the paired `theme-neo` base to copy Neo's Light and Dark schemes into one folder.

    ```bash readonly
    npm install --save-dev postcss-selector-parser@7.1.7
    node node_modules/neo.mjs/buildScripts/create/theme.mjs --name theme-acme --base theme-neo --noquestions
    ```

    Inside the Engine checkout, pass the same flags to `npm run create-theme --`. Omitting the flags opens the name and base-theme prompts. The generator creates `resources/css/theme-acme` and keeps the base's folder structure. It renames both selectors to `.neo-theme-acme-light` and `.neo-theme-acme-dark`, preserving their specificity. The snapshot includes the base's seven motion roles in `Global.css`.

    When the selected base has component-package or workspace overrides, the generated snapshot includes those effective files in the same precedence as the theme build. Existing destinations are refused. [Build-script usage](https://github.com/neomjs/neo/blob/dev/buildScripts/README.md#npm-run-create-theme) documents the command options and workspace invocation.

2.  **Customize Your Theme's Variables:**
    Adjust the CSS variables in `resources/css/theme-acme` to suit your application.

    The generated value sheets are yours to edit. Later changes to the base theme are not copied automatically. Keep the seven normal-motion role declarations in your theme's `Global.css`. The Engine's `src/Global.css` sets the duration roles to zero when reduced motion is enabled.

3.  **Configure Your Application:**
    In your `neo-config.json`, add both generated class names to `themes`. The first class in this example starts the application in Light, and the theme switcher can select Dark.

    ```json readonly
    {
        "themes": ["neo-theme-acme-light", "neo-theme-acme-dark"]
    }
    ```
    **Note:** Theme classes are resolved to folders through the `themes` map in `resources/theme-map.json`, derived directly from the selectors declared in each folder's `Global.css` rather than by stripping prefixes from the class name. A single folder whose `Global.css` declares both a light and a dark theme class serves both classes and is requested once.

4.  **Build Your New Theme:**
    Run the full theme build process to copy your new theme's sheets into `dist` and, critically, to update the `theme-map.json` file to include it.

    ```bash readonly
    node node_modules/neo.mjs/buildScripts/build/themes.mjs -n -e dev -t theme-acme
    ```

    Inside the Engine checkout, use `npm run build-themes -- -n -e dev -t theme-acme`. Rebuild after editing its CSS, or use the watcher described above.

## 8. Theming in a Workspace

While the concepts above apply everywhere, it's important to understand *where* you should place your custom theme files when developing your own application. For this, Neo.mjs uses a **workspace** structure, typically created with `npx neo-app`.

A workspace mirrors the main `neo.mjs` repository structure, including its own `resources/css` directory. This allows you to add themes and styles for your custom applications without modifying the engine's source code (which is included as an npm dependency in `node_modules`).

### The CSS Merge Mechanism

When you run `npm run build-themes` from your workspace, the script discovers CSS files from the installed Engine, declared component packages, and the workspace's own `resources/css` directory. A later file at the same relative path replaces the earlier file's built output; it does not merge individual declarations into that file.

The workspace's files act as an overlay, giving you fine-grained control.

This enables several powerful workflows:

1.  **Override an Existing Theme File.** A workspace file such as `my-workspace/resources/css/theme-classic/button/Base.css` replaces the Engine file at that path. If you are moving a Classic override from `theme-light` or `theme-dark`, start with the paired file, keep both selectors, and edit the declarations under the intended scheme. For a few variable changes, an application theme-root projection, as described in section 6, avoids replacing the component's whole value sheet.

2.  **Create an Entirely New Theme:** You can create a brand new theme folder (e.g., `my-workspace/resources/css/theme-corporate`) inside your workspace. By creating CSS files that match the paths of the engine components, you can provide a complete set of CSS variable definitions for your theme. The build script will discover and copy your new theme, allowing you to build a unique look and feel from the ground up without ever touching the engine's source code.

3.  **Style App-Specific Components:** If you create a component that is only used within a single application (e.g., `my-workspace/apps/my-app/view/MyComponent.mjs`), you can create its structural styles in your workspace at `my-workspace/resources/css/src/apps/my-app/MyComponent.css`. The build script will pick it up and process it just like a core component.

4.  **Style Workspace-Shared Components:** For components intended to be shared across multiple apps in your workspace, you can create them in the workspace's main `src` folder. These components must use the `Neo` namespace (e.g., `my-workspace/src/component/MyWorkspaceWidget.mjs` defining `Neo.component.MyWorkspaceWidget`). You can then provide their structural styles in the corresponding path within your workspace's `resources/css/src` folder (e.g., `my-workspace/resources/css/src/component/MyWorkspaceWidget.css`).

5.  **Consume Styles from Installed Packages:** An external component package installed in `node_modules/<pkg>` can ship its own CSS tree by declaring `"neo": {"css": "resources/css"}` in its `package.json`. When `npm run build-themes` runs in a workspace, every direct dependency (`dependencies` and `devDependencies`) that declares `neo.css` joins the build as a CSS root between the engine (`node_modules/neo.mjs/resources/css`) and the workspace (`resources/css`). Package classes outside `Neo.` resolve their theme paths under `apps.<lowercased namespace root>` (for example, `resources/css/src/apps/<root>/...`), and a same-path file in the workspace still overlays the package's file.

This overlay approach is extremely powerful. It lets you maintain a clean separation between your application code and the engine, making engine upgrades significantly easier.

## 9. The Build Process

To turn the CSS sources into the stylesheets the browser loads, Neo.mjs provides two main build scripts.

### `build-themes`

The `npm run build-themes` command is the main script for a full theme build. It:
1.  Copies every `.css` source in `resources/css`, plus the root each declared package names in `"neo": {"css": "<dir>"}`. There is no compile step: the sources are already plain CSS with native nesting.
2.  Passes each sheet through `postcss` on the way: `autoprefixer` adds vendor prefixes, the layer plugin wraps the sheet in its folder's cascade layer (§6), and `cssnano` minifies the CSS for the esm and production builds. `watch-themes` runs the same plugin, so a watched save is layered exactly as the full build layers it.
3.  Places the output into the `dist/<environment>/css/` directory.
4.  Generates a critical file: `resources/theme-map.json`.

The `theme-map.json` file records two things in one artifact:
- **`themes` (`class → folders`):** Maps every `.neo-theme-*` class selector declared in a folder's `Global.css` to the folder(s) that serve it. A theme class with no entry in `themes` loads no theme sheets and logs a single warning.
- **Class namespaces (`Neo.*`, `apps.*`):** Lists which folders (`src`, `theme-base`, and theme folders) provide a sheet for each component or view class.

A full build **regenerates** the map from the effective CSS tree on every run — it does not merge the previous map, so deleting or renaming a CSS file removes its key on the next build. The one merge that remains is the workspace overlay (§8): a workspace build seeds from the *engine's* map so engine components stay resolvable, then overlays the workspace's own scan.

### `watch-themes`

For development, you can use `npm run watch-themes`. Content changes to existing sheets stay on the fast path: the watcher rebuilds only the file whose content changed.

Run `npm run build-themes -- -n -e dev -t all` once before starting the watcher. The watcher refuses to start when the development CSS or generated map is missing, stale, incomplete, or borrowed through a symbolic link.

Structural events use a wider source-census reconciliation. Adding or renaming an entry builds every newly discovered or stale output; deleting or renaming an entry removes retired CSS and source maps; and each structural pass replaces both development copies of `theme-map.json` from the effective engine-plus-workspace CSS tree. A sheet the build cannot parse fails loudly instead of silently retaining stale CSS.

## 10. Lazy Loading in Action

You do not need to manually include any theme CSS files in your application's `index.html`. The engine handles it automatically.

Here's how it works:

1.  When the application starts, `worker.App` loads `resources/theme-map.json`, syncs the `themes` (`class → folders`) table to `main.addon.Stylesheet`, and queues `Neo.Global` ahead of component stylesheets.
2.  When a component is created, `worker.App` walks its prototype chain against `theme-map.json` and sends the available folders to `main.addon.Stylesheet#addThemeFiles`.
3.  `Stylesheet` admits `src` and `theme-base` unconditionally and resolves the application's configured `themes` classes through the `themes` map, requesting each folder's `Global.css` and per-component sheet once. `Neo.setCssVariable` resolves target sheets through the same map, walks into `@layer` blocks, and skips inline `<style>` elements.
4.  The browser then loads the CSS file.

This process ensures that you only ever load the CSS that is actually needed for the components currently in your application, which can significantly improve initial load times.

### VDOM Updates and Style Loading

The lazy loading of styles is tightly integrated with the rendering engine to prevent a "flash of unstyled content" (FOUC) and unnecessary layout recalculations.

Imagine you are showing a complex component, like a grid, for the first time. The engine will trigger the lazy loading of the grid's theme CSS. If a VDOM update for the grid were to proceed immediately, the browser might render the grid's DOM structure *before* its styles have arrived, causing a flicker or a jarring layout shift once the styles are applied.

To prevent this, the `updateVdom()` method in `src/mixin/VdomLifecycle.mjs` contains a crucial check. It looks at the `Neo.worker.App` instance to see if any theme files are currently being loaded (`countLoadingThemeFiles > 0`). If they are, it will pause the VDOM update for the component and listen for a `themeFilesLoaded` event. Once all pending CSS files have been loaded, the VDOM update is automatically resumed.

This elegant mechanism ensures that a component's DOM is only mounted or updated after its required styles are in place, leading to a smoother and more professional user experience.

## 11. Verifying Paint Parity Across Theme Changes

When refactoring token layers, renaming custom properties, or moving shared rules across theme folders, visual inspection alone misses subtle one-step colour shifts and hidden interaction states (`hover`, `active`, `focus`, `selected`, `pressed`, `disabled`, `invalid`, `readonly`). `npm run theme-equality` accepts either a **checkout or worktree root** (resolving `<root>/dist/<env>/css` and `<root>/resources/theme-map.json`) or a **portable built-CSS directory** (`<snapshot>/css` with `theme-map.json` copied beside it at `<snapshot>/theme-map.json` or `<snapshot>/css/theme-map.json` so mapped theme folders resolve identically):

```bash
# Compare two worktrees directly
npm run theme-equality -- --base ../neo-base --head .

# Or snapshot dist/development/css + resources/theme-map.json before editing, rebuild, and compare
npm run theme-equality -- --base /tmp/neo-css-base/css --head . --expected expected-diffs.json
```

The runner fails fast if `src/Global.css` or any requested theme folder is missing, mounts the engine's component matrix across all five shipped themes in both `inherited` (`body`/viewport) and `scoped` (`component.Base#afterSetTheme` on each component's own root) passes, samples resolved `getComputedStyle` values across declared element and `::before`/`::after` pseudo-element parts, and exits non-zero on any undeclared difference or unmet expected rule (`{component, theme?, scope?, state?, part?, property?, base?, head?, reason?}`).
