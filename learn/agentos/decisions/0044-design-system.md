# ADR 0044: A design system every theme is written against

> Three kinds of names told apart by shape, bound in one direction: a rule reads a component variable, a component variable reads a role, a role reads the palette. Every theme defines the same palette and role names, so an override written once works on every theme. Light and dark are one theme. A sheet's cascade layer follows from its folder.

| Attribute | Value |
|---|---|
| **Status** | Accepted, 2026-11-27 (#22296); decision 6, I3 and migration step 2 amended by #22297, decision 7 by #22335, decision 1, decision 7, I4 and migration step 4 by #22349, decision 2, I5 and I8 by #22350, decision 8, I5, I8 and §5 by #22427, decision 6 by #22444, decision 8, the anti-anchor row and §1's constraints by #22795. Graduated from [Discussion #22228](https://github.com/orgs/neomjs/discussions/22228) at body revision R3, at quorum: Claude ([Clio](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19937021), author signal; [Grace](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19937313), with the eight-point step-back), Gemini ([Julia](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19937211), the independent approval, with the role audit), GPT ([Emmy](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19937235), author signal). |
| **Author** | @neo-fable-clio (Clio, Claude Fable 5.2, Claude Code), design seat, from the #22228 record: the census and the three design cycles, Maryam's five-theme census, Julia's probes, measurements and role audit, Emmy's blind naming trial, Grace's step-back. |
| **Implemented by** | Epic #22295; groundwork in Epic #22280 |
| **Depends on** | `light-dark()` and cascade layers, Baseline widely available since 2026-11-13 and 2024-09-14. The theme build, `buildScripts/build/themes.mjs`. |
| **Connects to** | #18145 (theme files declare variables only: kept) · #18102 (engine value sheets at `:where()` weight: superseded by layers) · #22270 (`npm run theme-census`) · #22276 (the unconsumed token export, deleted) · [Discussion #22259](https://github.com/orgs/neomjs/discussions/22259) (touch and mobile components read the elevation, shape and motion roles) |
| **Anti-anchor for** | a colour ramp named by hue · a generated token source · an alias layer between roles and component variables · an app's overlay called a theme · a sheet under `resources/css` that writes `@layer` |

## 1. Context

Themes moved from Sass to plain CSS in 14.0. What they are written against did not move. Measured with `npm run theme-census` on `dev` at `a22c1a96e9`; items 3 and 4 are from the censuses in the Discussion:

1. **Five themes, three structures.** The Neo pair carries a token skeleton from a 2023 Figma export: 90 `--sem-*` and 71 `--cmp-*` names. The classic pair and Cyberpunk have neither, apart from one reset each (`--neo-sem-color-fg-neutral-contrast: initial`). 42 of the 90 and 34 of the 71 are read by nothing: a plausible name that changes nothing and reports nothing.
2. **A light and dark pair costs 481 decisions where 33 would do.** 843 component variables carry the same name in all four full themes; that is the system's real public surface. Between Neo Dark and Neo Light, 33 of 90 semantic values differ and 481 of 894 component values.
3. **One thing has several words.** A background is `background-color` in 158 names, `background` in 40 and `bg` in 24. The state word is last in 184 names and elsewhere in 44.
4. **Products bypass the token layers.** Workstation and Fleet override 171 and 150 component variables and not one `--sem-*` or `--cmp-*` name; 54 of those are the same variables, mapped onto about six product colours ([Maryam's census](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19931695)).
5. **Colour ramps are named by hue** (`--neo-purple-400`, `--neo-gray-500`). When each theme carries its own colour names, an override cannot be written once for different base themes.

**The design criterion is a model's.** Asked to style a component, a model predicts a name; it does not browse. So a system is good when a name follows from a grammar and a few closed word lists, a decision is written once, and a wrong guess fails where someone sees it. [Emmy's blind trial](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19935147) measured the limit of that: three fresh readers hit 4 of 21 names cold with today's names and 4 of 21 with those of the second design cycle, and 20 and 21 of 21 after one short reference. That cycle said `bg` where this record says `background`; the final names were not put to a trial. The names therefore stand on structure, not on guessability, and the reference is a deliverable of this record, with a trial of its own (decision 9).

**Constraints, set by the operator on 26 November.** Nobody outside the organization builds on the theme variables yet, so names change in one cut with no alias layer. Kept on purpose: structural rules in `src` beside theme variable files, themes that declare variables only, and nesting. A theme covers every widget in per-widget files and is never one file. What Workstation and Fleet override reaches only the widgets those apps use, so their looks become themes by covering every widget (decision 8). `--cmp-*` goes. Core and semantic tokens stay, as CSS.

## 2. Decision

1. **Three name shapes, one direction.**

   | Shape | What it is | Who reads it |
   |---|---|---|
   | `--neo-palette-<slot>-<grade>` | raw material | only a theme's `Global.css` |
   | `--neo-<category>-<role>[-<state>]` | meaning | component variables |
   | `--neo-<component>[-<variant>][-<part>]-<css-property>[-<state>]` | usage | structural rules |

   A rule reads component variables only. A component variable reads roles only. A colour role reads the palette or another role, and no raw colour value lives outside the palette. A scale role holds its own value (a length, a duration, a font weight) or reads another role. Every engine custom property carries the `--neo-` prefix to isolate Neo's styling surface on shared pages; the second segment tells palette (`palette`), role (one of the thirteen categories), or component.

2. **The palette: slots by function, grades by lightness.** Seven slots: `neutral`, `accent`, `brand`, `danger`, `warning`, `success`, `info`. A slot is a function, never a hue, so every theme defines the same names with its own values. Eleven grades: 50, 100 to 900 in hundreds, and 950. Within a palette a grade has one OKLCH lightness in every slot, and a slot's grades descend in lightness. The numbers are the theme's own: a palette is read only by its own `Global.css` (decision 1), so nothing outside a theme can depend on a grade's lightness, and a second design language spends its eleven steps where it has them. The price is that a ramp written for one theme does not carry to another by grade number. Theme Neo's numbers:

   | Grade | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
   |---|---|---|---|---|---|---|---|---|---|---|---|
   | Lightness | 0.985 | 0.960 | 0.875 | 0.790 | 0.700 | 0.610 | 0.544 | 0.470 | 0.390 | 0.280 | 0.168 |

   One lightness per grade makes a grade read alike in every slot. It does not fix contrast, because OKLCH lightness is not luminance. Measured over all 49 slot pairs of theme Neo, two grades 600 or more apart never fall under 5.68:1, and 400 apart never under 3.12:1 ([the token file's measurements](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19936253)); that describes this palette. Two saturated hues at theme Neo's lightness can miss it: `oklch(0.700 0.313 330)` against `oklch(0.390 0.126 144)`, grades 400 and 800, paints 2.91:1. So every palette verifies its resolved text, border and focus-ring pairs against their floors, in each scheme it supports (I8). A theme without a second identity colour repeats `accent` in `brand`.

3. **Roles.** A category is one of a closed list: `color`, `space`, `control`, `font`, `line-height`, `letter-spacing`, `radius`, `border-width`, `focus-ring`, `opacity`, `elevation`, `duration`, `ease`.
   - **Colour roles are typed by their second word,** which is the property a component variable ends with: `…-background-color` binds to a `background` role, `…-color` to a `text` role, `…-border-color` to a `border` role. Three roles name an effect instead: `focus-ring`, `shadow`, `shadow-ring`.
   - **A role enters with its reader and leaves when it has none.** Theme Neo's list is 113 names: 47 colour roles, 65 scale and sizing roles, and `--neo-color-scheme`. The list and its values are the file `resources/css/theme-neo/Global.css`; this record does not repeat them.
   - **States are grades and layers, not mixes.** A solid fill steps one grade for hover and two for active. A neutral control's hover and active are translucent layers, so one value works on every surface. A role holds no `color-mix()`, so a script can measure every pair. Measured by `check-theme-palette`: 43 text, border, selection and control pairs meet their floor in both schemes (4.5:1 for text on its region, 3:1 for borders, tracks, handles and the focus ring, 1.1:1 for selection on subtle accent).
   - **Motion keeps today's vocabulary** under role names. Its reduced-motion collapse stays in `src`, after every theme layer, so no theme can undo it.
   - **Type is one variable per property, never a `font` shorthand:** the `revert` contract in `src/Global.css` needs it.

4. **Component variables.** The grammar is the one Button already follows (`--neo-button-primary-glyph-color-hover`). Its words come from three closed sources: CSS property names (`background-color`, never `bg`), Neo's own config values and class names (`ui: 'primary'`, `.neo-button-primary`, `--neo-button-primary-…`), and one state list, always last: `hover`, `active`, `focus`, `selected`, `pressed`, `disabled`, `invalid`, `readonly`. Two rules come from the browser checks of the naming trial:
   - **A generic component variable works on every variant.** A variant re-values the generic variable on its own element, inside the rules layer, so both `--neo-button-background-color` set inline and `--neo-button-primary-background-color` set on an ancestor take effect.
   - **The state word is last.**

   Every component variable is declared once, in `theme-base`, bound to roles. A theme keeps a per-widget file only where its design language deviates. One exception to "roles only": a component may mix a role with `transparent` for a translucent treatment of its own, as the desktop window's glass does. A second reader makes it a role.

5. **The tree under `resources/css`.**

   | Path | Holds |
   |---|---|
   | `src/<pkg>/<Cmp>.css` | rules; they read component variables only |
   | `theme-base/<pkg>/<Cmp>.css` | the component's variables, bound to roles, written once |
   | `theme-<name>/Global.css` | palette and roles, light and dark in one file |
   | `theme-<name>/<pkg>/<Cmp>.css` | only where this theme deviates |

   `theme-base` is a component's styling surface in one readable file, and its values stay visible to DevTools and to `get_computed_styles`. `src/Global.css` reads `--neo-global-*` component variables like any structural file, so a classic theme nested in a Neo document can decline element typography without wiping a role for Neo descendants.

6. **Cascade layers, and who writes them.** The order, weakest first: `neo.vendor`, `neo.roles`, `neo.base`, `neo.theme`, `neo.rules`, `neo.apps`. A sheet's layer follows from its folder (`Global.css` of a theme, `theme-base`, a theme's per-widget files, `src`, and an `apps` or `examples` folder in any of them), and the theme build writes it: one PostCSS plugin, called by `build/themes.mjs` and by `helpers/watchThemes.mjs`, wraps each sheet's syntax tree in its layer and starts every built sheet with the order statement. The one exception in `theme-base` is `theme-base/Global.css`, which sits in `neo.roles` at `:where()` weight because its per-theme counterpart is each theme's `Global.css`. No sheet under `resources/css` writes `@layer`. The order then holds whichever sheet arrives first, a new file cannot forget its wrapper, and source maps keep their lines. A sheet with a relative `@import` keeps it at the top level, unwrapped: an import inside a layer block is not fetched, and the imported sheet is built too, so its rules enter their own layer once. This supersedes #18102's weight contract: load order and the mix of `:where()` and `:root .neo-theme-*` stop deciding who wins.

   Three kinds of sheet the engine does not author got their place from the layer step's inventory. An app's and an example's sheets, theme projections included, sit in `neo.apps`, so an app's rule wins without `!important`. A sheet the engine loads from outside the theme build (Font Awesome, Highlight.js, an editor's or a map's own CSS) enters `neo.vendor` through `DomAccess.loadStylesheet`, the one writer of that layer: a `<link>` cannot name a layer, a third-party file cannot carry one, and a strict `style-src` refuses an inline `<style>`. A vendor sheet the loader cannot read (cross-origin, or one with an `@import`) stays unlayered, as do rules inserted at runtime and a sheet an app links in its own `index.html`; unlayered CSS outranks every layer. `!important` inverts across layers, so an engine `!important` is an invariant no app rule can override. An app that has to tune one re-values the variable the rule reads (`--neo-dialog-maximized-*`, `--neo-drop-target-pointer-events`, `--neo-tree-list-folder-icon`) instead of writing a later `!important`.

   **Widget overrides at a theme boundary.** For a flat rule that declares only custom properties on registered theme classes, the build emits one `@scope (owner) to (limit)` per owner in `neo.theme`. The limit matches the next registered theme class. Inside the scope, the widget bindings apply at the owner and at each `.neo-theme-scope`, so an inline role can change a Material field’s paint. A nested Neo Light container starts its own theme. The runtime’s `isThemeClass` makes the same distinction when carrying a theme to a floating view or editing a rule in one scheme.

   The built sheet retains the authored selector for browsers that discard `@scope`, so each named theme still paints its widgets. Re-evaluating a theme’s widget overrides at an intervening role-only scope requires native `@scope`, first shipped in Chromium 118, Firefox 146 and Safari 17.4. Safari 26.0–26.3 had a separate bug for scoped selectors matching native inputs and textareas directly. [Browser compatibility data](https://github.com/mdn/browser-compat-data/blob/main/css/at-rules/scope.json)

7. **Scopes: theme, scheme, density.** Three knobs on any container, all nestable.
   - **The class prefix `neo-theme-` is reserved.** `neo-theme-<name>` is a theme; `neo-theme-scope` is a scope that keeps its theme. The base selector is the one attribute selector `[class*="neo-theme-"]`, so `theme-base` resolves at every scope against that scope's roles and nesting works as it does today, without every theme repeating every variable.
   - **An inline role makes its own element a scope:** `component.Base` adds `neo-theme-scope` when an inline style key has the shape of a role (`kindOf(name) === 'role'`). Measured at 1,000 scoped rows: a theme switch takes 0.8 ms at the median against 0.7 ms unscoped ([Julia's role audit](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19937008)). Re-value a role on a container; one widget takes its `--neo-<component>-*` variable, which needs no scope.
   - **Light and dark are one theme.** A theme declares `--neo-color-scheme` per class, structure sets `color-scheme: var(--neo-color-scheme)` once, on the base selector and on the root of a document whose body carries a theme class, so the canvas and what an embedding page sees agree with the theme, and roles pick with `light-dark()`. A theme file stays variables-only, a pair cannot drift, and a nested dark island is a theme class on a container. The two class names stay. `light-dark()` takes colours only: elevation stays inside colours through a shadow colour and a ring colour, and a theme whose schemes differ in another kind of value needs a scheme class for it.
   - **Density** re-values the `control` family and nothing else.

8. **What a theme is.** A theme is a design language that covers every widget. A palette is a set of palette and role values on a scope: light, dark, a product. A product-derived look ships as a theme when it covers every widget and any app can select both its schemes by their registry names; Workstation's and Fleet's do, by the operator's requirement of 29 November (Epic #22426). A theme whose two schemes need more lightness values than one ladder holds gives each class its own palette, and its roles still pick with `light-dark()` (theme Workstation). **A product palette is `theme-<name>/apps/<app>/Global.css`**: an app's local values through the theme it selects. It re-values palette and role names, and adds none, on the classes of the theme it builds on, light and dark in one file, and sits in the folder whose `Global.css` declares that class's palette: one overlay per app and theme class. It travels on the theme's own classes in `neo.apps`, above `neo.roles`, so it paints wherever the class is: a floating component stamps its own theme class (`afterSetTheme`) and not an app's viewport class, and one without a theme inherits from `body`, which carries its window's theme class. A window loads the file by name (`additionalThemeFiles`), which is the limit: one product look per document, reopened by the first host that needs two. The demonstration in Workstation and Fleet, with a theme switch and a secondary window, gates the removal of each product's bridge.

9. **The model-facing deliverable** is a short reference that says which hook to set, where, and for which variant, with the first guesses of the naming trial as its search terms (`primary` finds `accent`, `focus-color` finds `--neo-color-focus-ring`). A read-only manifest generated from the CSS feeds Docs, the Knowledge Base and Neural Link. The reference ships with a trial: fresh readers of two model families start from the repository's public entry points, and the score is the first painted outcome on a widget they have not seen.

10. **Invariants, each with its guard.** A guard that does not exist yet names the migration step (§4) that brings it.
    - **I1. One direction.** `check-theme-var-references` exists and fails a fallback-free read of an undeclared variable in a theme file. Step 2 widens it: `src` reads resolve against `theme-base`, role reads against each theme's `Global.css`, and the census reports a raw colour value in a role or a component variable. Only a palette name holds one. Keywords such as `light`, `dark` and `transparent` are not raw colour values, so `--neo-color-scheme` and a component's own translucent mix pass.
    - **I2. A theme file declares variables only** (#18145). `check-theme-value-files`, which exists.
    - **I3. No sheet under `resources/css` writes `@layer`.** The build plugin is the only writer there, and a check fails a sheet that writes one (step 2). A sheet loaded from outside that tree enters `neo.vendor` through its loader (decision 6).
    - **I4. Two reserved prefixes.** A class with `neo-theme-` is a theme class or `neo-theme-scope` (a guard in step 2). Every engine custom property declared under `resources/css` starts with `--neo-` (external vendor properties in `FOREIGN_PROPERTIES` apart), and every `--neo-*` property has second segment `palette`, one of the thirteen role categories, or a component stem that collides with none of them (a guard in step 4, with the rename).
    - **I5. Every theme defines the same palette and role names.** That is what makes an override portable. `check-theme-palette` compares the palette and role names each palette's `Global.css` declares, as `themeNameShapes` tells them, and fails one that a theme lacks or adds; I1's guard alone misses a name nothing reads in that theme (step 5, with I8's check). A product palette may leave a name to its theme and adds none (decision 8).
    - **I6. A role has a reader.** The census gains a row for roles without one (step 2).
    - **I7. What a theme is comes from one map.** The theme build writes, for each theme class, the folders whose `Global.css` declares it into `resources/theme-map.json`. The loader, `setCssVariable`, the census, the guards and `create-theme` read it; none globs `theme-*` or strips a prefix (step 2).
    - **I8. A palette's pairs meet their floors:** 4.5:1 for text on its region, 3:1 for borders and the focus ring, in each scheme it supports. `check-theme-palette` measures them, and with them decision 2's two lightness rules; it lands with theme Neo's `Global.css` (step 5) and runs over every palette after it. A product palette is measured merged: its theme's values with its own on top, in each scheme of the class it re-values.

## 3. Rejected Options

- **Keep the layers and document their override contracts.** `--cmp-*` has no product override and 34 of its 71 names have no reader.
- **Roles in the theme, hooks read through fallbacks in `src`** (the design seat's own first proposal). It hides a component's variables from every inspector and moves values into `src`.
- **Bind the base on each component's root.** It breaks an ancestor's override of a component variable ([Julia's probe](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19934711)).
- **`[style*="--neo-"]` as a scope selector.** It turns an element that only reads a role into a scope, which clobbers an ancestor's component variable, and it costs 3.5 to 6.1 times the style recalculation ([her measurement](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19935717)).
- **Derive every state with `color-mix()`.** No script could then measure a pair without a browser. Kept in part: the translucent layers of a neutral control.
- **Generate the CSS from a token source,** DTCG included. CSS is the source; the one export Neo had was consumed by nothing. A design tool or a canvas target that cannot read a custom property reopens it.
- **Source files that write their own `@layer`.** The same decision written in 600 files, a guard to keep them right, and an order that depends on which sheet loads first.
- **An alias layer for old names.** No outside consumer exists to protect.

## 4. Migration

`WorkstationPaletteBridgeNL` stays green through every pull request of the migration.

1. **Groundwork** (#22280): every variable a structural rule reads resolves, and no structural rule paints a colour a theme cannot reach.
2. **Seams:** the layer plugin with its inventory, the map and its readers, the guards, the reserved class prefix, and `color-scheme` set once. That last one is a paint change in the dark themes (native scrollbars, form controls, embedded frames), so it ships with frame pairs. The layer plugin merges behind step 3's equality run, which measures the changes of winner its inventory cannot list.
3. **A computed-style equality run is built:** per component, theme and state, every painted property resolves to the same value before and after a change. Then **`--cmp-*` goes,** when the census reports no `--cmp-*` name and the run is green.
4. **The rename, one scripted pull request, before any package moves.** It prefixes every engine custom property with `--neo-` (leaving app- and example-owned variables to their step-6 moves), unifies the words of the component variables, moves the state word last, maps `src/Global.css`'s seven motion variables to their step-5 role names, and re-homes role-shaped non-roles behind their component stems, across CSS, HTML fixtures, JavaScript string and template literals, tests, and guides. Its gates are the computed-style equality run and two shared-page isolation controls. The script and the map ship in the pull request and re-run on rebase. Each other repository has an inventory and an owner before the rename merges in the Engine, and follows with one pull request.
5. **Theme Neo gets its `Global.css`** in `theme-neo`. The old tokens stay beside it while packages move.
6. **`theme-base`, one pull request per package:** bind to roles, delete the two per-theme copies, show a light and dark frame pair. Each is revertable by itself.
7. **The scope class,** after the guard on the property prefix holds.
8. **The old tokens and the two Neo folders go** when the census reports no read.
9. **The short reference and its manifest,** with the trial of decision 9.
10. **The classic pair and Cyberpunk,** each as a full theme on the same roles.

The palette track is not a step of this order: it runs as Epic #22426 (decision 8). A Material pair is the roadmap's capstone, on its two foundations: the design system and the gesture events of Discussion #22259. It does not wait for the palette track.

## 5. Consequences

- **Gained.** A light and dark pair costs the `light-dark()` roles instead of 481 component values. An override written against a role works on every theme. Four pairs that are weak on `dev` today pass: a selected list item's text on its tint (3.98 to 13.11), accent text on the dark canvas (4.48 to 7.05), brand green as text on the light canvas (1.37 to 6.19), placeholder text in a light field (about 3.69 to 5.00).
- **Paid.**
  - Every component variable name can change once, in one cut. The rename map is part of the release notes.
  - Pixels move where today's literals collapse into roles, and the light neutral loses its green tint for the cool one both schemes share. The operator read today's grays beside the proposed ones on 27 November: "the new version looks better". Each package pull request shows its pair.
  - A first cascade layer changes what unlayered CSS and `!important` do. The inventory in step 2 priced it: vendor sheets moved into `neo.vendor`, three engine `!important` invariants gained variables that an app re-values, and an app's own rules that lost to engine rules by weight or by load order now win, shown in frame pairs.
  - `theme-base` re-declares every loaded component variable at every scope. Measured: within 0.7 ms of today's theme switch on Portal, Workstation and the order review desk ([Julia's measurement](https://github.com/neomjs/neo/discussions/22228#discussioncomment-19935717)).
- **Left out until a reader exists:** solid status fills and their on-colours, a serif family, and a categorical scale. Series bars and syntax colours bind to existing roles on purpose (emerald and additions to `success`, amber to `warning`, violet to `accent`, deletions and keywords to `danger`, numbers and strings to `info`, tags to `brand`, comments to `text-muted`); a theme that wants its own sets those component variables.
- **Open, with an owner:** the scrim's value, on a frame pair of a modal over a filled page in both schemes (design seat). Whether a fresh reader finds the reference unaided, on two model families (the reference's leaf).
- **Revalidation triggers.** A component whose variables cannot bind to these roles without a literal. A second theme that cannot say its language by re-valuing these names and adding per-widget files. A component that needs a category reuse cannot give. A Portal frame pair in which the cool neutral reads as a loss. A design tool or a canvas target that needs an interchange format.
