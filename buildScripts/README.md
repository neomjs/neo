# Neo.mjs Application Engine Build Scripts & CLI Tools

This directory contains the build tooling, CLI commands, and utility scripts that power the Neo.mjs Application Engine.
The scripts are organized into subdirectories based on their function.

Most of these scripts are exposed via `npm run` commands in the root `package.json`.

## Directory Structure

- **`build/`**: Core build scripts (ES Modules, Themes, Workers).
- **`create/`**: Scaffolding generators for apps, components, and classes.
- **`docs/`**: Documentation generation and SEO tools.
- **`helpers/`**: Development helpers (linters, token converters, watchers).
- **`release/`**: Automated release and publishing workflows.
- **`util/`**: Shared low-level utilities and CI checks.
- **`webpack/`**: Webpack configurations for development and production.

---

## 1. Build Operations (`buildScripts/build/`)

The core build pipeline. Note that Neo.mjs in **development mode** requires **zero builds**. These scripts are for production deployment, publishing, or generating static assets.

| Script | NPM Command | Description |
| :--- | :--- | :--- |
| `all.mjs` | `npm run build-all` | Meta-script that runs all build steps: themes, workers, and docs. |
| `esmodules.mjs` | `npm run build-dist-esm` | Generates the `dist/` production output (minified, native ES modules). |
| `highlightJs.mjs` | `npm run build-highlightjs` | Builds the custom HighlightJS bundle used by the docs app. |
| `parse5.mjs` | `npm run bundle-parse5` | Bundles the Parse5 HTML parser for the platform. |
| `themes.mjs` | `npm run build-themes` | Copies the plain-CSS theme sources into `dist/<env>/css` through autoprefixer (and cssnano for esm and production). |

---

## 2. Scaffolding Generators (`buildScripts/create/`)

Generators to quickly scaffold new code structures following project conventions.

| Script | NPM Command | Description |
| :--- | :--- | :--- |
| `app.mjs` | `npm run create-app` | Creates a new multi-window application structure. |
| `appMinimal.mjs` | `npm run create-app-minimal` | Creates a lightweight, single-window app. |
| `class.mjs` | `npm run create-class` | Generates a new Neo.mjs class file with standard boilerplate. |
| `component.mjs` | `npm run create-component` | Scaffolds a new UI component with CSS and JS. |
| `theme.mjs` | `npm run create-theme` | Creates an editable theme from an existing base theme. |
| `addConfig.mjs` | `npm run add-config` | Injects configuration into an existing application. |

---

## 3. Documentation (`buildScripts/docs/`)

Tools for generating the API documentation and handling SEO for the portal.

| Script | NPM Command | Description |
| :--- | :--- | :--- |
| `generateDocsJson.mjs` | `npm run generate-docs-json` | Parses JSDoc comments across the codebase via the native Acorn pass and emits compact `docs/output/{index.json,search.json,classes/*.json,class-hierarchy.json}`. |
| `seo/generate.mjs` | N/A | Generates static HTML snapshots for Search Engine Optimization. |
| `captureExamples.mjs` | `npm run capture-examples` | Captures catalog examples from recorded public-browser recipes and writes cover receipts and a contact sheet. |

#### Upgrading Existing `--docs` Workspaces to v14.3

Fresh `npx neo-app --docs` workspaces inherit `docs/neo-config.json` and `docs/index.html` from the installed Engine automatically without overwriting existing files on reruns. Existing pre-14.3 workspaces upgrading in place should:

1. Replace `docs/app.mjs` with the 2-line Engine import (`import Viewport from '../node_modules/neo.mjs/docs/app/view/Viewport.mjs'; export const onStart = () => Neo.app({mainView: Viewport, name: 'Docs'});`) and delete any copied `docs/app/` folder.
2. Apply the `docs/neo-config.json` delta (removing retired `HighlightJS` if present):
   - `"mainThreadAddons": ["DragDrop", "LocalStorage", "Navigator", "ResizeObserver", "Stylesheet"]`
   - `"themes": ["neo-theme-neo-dark", "neo-theme-neo-light", "neo-theme-light", "neo-theme-dark"]`
   - `"themeStorageKey": "docsTheme"`
3. Keep `<script src="../src/MicroLoader.mjs" type="module"></script>` in `docs/index.html` (the minimal 4-line `src/MicroLoader.mjs` works as-is; Engine's App worker resolves `themeStorageKey` and `?theme=`).

Start the normal local development server, then capture one example or every recipe in a family:

```bash
npm run capture-examples -- --base-url http://localhost:8080/ --record grid-cell-editing
npm run capture-examples -- --base-url http://localhost:8080/ --family grid-table
```

The catalog lives in `apps/portal/resources/data/examples/`: one `<group>.json` per group, and `index.json`
naming them. A record's `order` places it among all records, so a group's file can hold a featured card or one
another group borrows through `alsoIn`; a record without `order` comes after the others. An examples PR leaves
`apps/portal/resources/data/seo.json` alone: `buildScripts/release/prepare.mjs` regenerates it at the cut, for the
published package that middleware-v2 reads it from.

**A cover is the frame a visitor lands on.** A covered record without a recipe is captured from its landing frame:
a 960×540 viewport at device scale 1⅓ (a 1280×720 JPEG), the whole frame, once the network is idle, a configured theme
shows on `<body>` or inside it, the app's view has mounted and the DOM has held still for a second. A simulation never
holds still: after 15 seconds it is caught in motion, and `report.json` says `isMoving`. Each is shot twice,
opened with `?theme=` as the catalog in that theme opens it: Neo Dark under the base name (`devmode/<id>-<suffix>.jpg`)
and Neo Light as its partner (`devmode/<id>-<suffix>-light.jpg`), so a card's cover follows the Portal's theme. A pass
whose frame opens in the other scheme (an example that ignores `?theme=`) fails: a light frame is no dark cover, and a
copy of the dark one is no partner. `--record <id>` captures a covered card in any family; a run of one `--family` or
of all keeps to the families the manifest declares. An example whose cover needs a state (an open editor, a selection,
a zoom) starts in that state, set in its own code, so the visitor lands on it too. The recipes in
`buildScripts/docs/captureExamples.json`, beside this script and out of the published package, are frozen: add none,
and delete an example's recipe once it lands on its state. A recipe cover is dark only; its record gets a light partner
when its recipe goes. The catalog owns IDs and development URLs; each remaining
recipe supplies its viewport, theme action, feature-state checks and 640×360 CSS region. Captures produce 1280×720
JPEGs of at most 150,000 bytes.

Some examples ask the visitor to choose before starting Neo. For that first screen, set `data-neo-landing-ready`
on the single top-level `<main>` once its scheme, choices and handlers are ready. The camera checks that the heading
and at least one usable button or link are visible in the frame. It records the rendered `color-scheme` as
`openedScheme` and checks it against the requested dark or light pass. An app with a configured launch theme still
needs to show that theme. Once Neo starts, only an app theme can satisfy the check.

To capture the choice in a browser with WebMCP, run
`npm run capture-examples -- --record board-sales-pipeline --webmcp` against the local server. This option enables
the Chromium feature for a single landing record and checks that the browser offers it. The camera leaves both
choices untouched. Omit the flag to capture the browser's default behavior.

Each run uses a new empty output directory under `test-results/example-covers/` unless `--output-dir`
names another empty directory. `report.json` records successful files, checksums and failures;
`sheet.html` shows the actual covers at 445 px. Failed state/data checks produce no cover.

`--preview` opens the real local Portal with generated image requests fulfilled from that run. The
branch's catalog must already name those images. This previews local bytes before the companion
Pages change; it neither routes the worker's catalog request nor verifies deployed assets. Public
data dependencies remain explicit, and live/random examples reproduce framing and state rather
than promising identical bytes.

Recipe steps support click, double-click, fill, key press, scroll and visible-state waits. Checks
can require an exact count, input value or distinct visible heights. `inRegion: true` requires
the first matching target to fit wholly inside the capture. Target each required control or
open surface explicitly; existence elsewhere on the page is insufficient. A region can use fixed
coordinates or a selector's top-left/center; anchored regions wait for stable geometry inside
the viewport. Recipes contain no executable JavaScript.

---

## 4. Helpers & Maintenance (`buildScripts/helpers/`)

Utilities for maintaining code quality and developer experience.

| Script | NPM Command | Description |
| :--- | :--- | :--- |
| `addReactiveTags.mjs` | `npm run add-reactive-tags` | Automatically adds `@reactive` JSDoc tags to config properties ending in `_`. |
| `checkReactiveTags.mjs` | `npm run check-reactive-tags` | Lints the codebase to ensure all reactive configs have the correct JSDoc tags. |
| `seatStart.mjs` | `npm run seat:start` | What a fresh seat Start needs: rebuilds the development themes only when they are missing or stale. |
| `watchThemes.mjs` | `npm run watch-themes` | Watches the theme sources and rebuilds changed sheets incrementally. |

---

## 5. Release Automation (`buildScripts/release/`)

Scripts used by the maintainers to publish new versions of the platform.

| Script | Description |
| :--- | :--- |
| `prepare.mjs` | Carries `package.json`'s version into the files that print it and rebuilds the Portal's release and label indexes. `publish.mjs prepare` runs it after setting the version. |
| `publish.mjs` | Releases in two phases joined by the operator's merge: `prepare --version <semver> --ticket <N>` sets the version in the release commit and opens the release PR to `dev`; `finish` squashes the merged PR onto `main` and creates the GitHub release, which publishes to npm. Re-running a phase resumes it; `--rehearse` reports the push gates. |
| `releaseState.mjs` | Decides a release phase's next step from what the remote already shows. |

---

## 6. Webpack Configurations (`buildScripts/webpack/`)

Webpack is used **only** for creating the builds in `dist/`. It is **not** used for the daily
development workflow, which loads native ES modules directly from the file server
(`npm run server-start`).

| Folder | Description |
| :--- | :--- |
| `development/` | Configs for the development build (`dist/development`). |
| `production/` | Configs for the production build (minification, tree-shaking). |
| `loader/` | Custom loaders for Neo.mjs templates. |

Main writes `DefaultConfig.mjs` and the Font Awesome stylesheet, fonts and license beside the bundle
before reporting success. Production minifies the config. App Worker copies each app’s resources
with the same exclusions in both modes. Workspace paths can contain spaces.

---

## 7. Utilities (`buildScripts/util/`)

Internal shared libraries used by the scripts above.

Run `npm run check-coding-guidelines` to check tracked modules under `src`, `apps`, `examples` and
`docs/app` against the [coding guidelines](../.github/CODING_GUIDELINES.md). Diagnostics identify
the source location and rule (including narrow anti-dodge guards `no-instance-method-patch` and
`no-positional-rest-dodge`). New findings fail the check. The baseline of existing findings is
one JSON shard per area in `util/check-coding-guidelines-baseline/` (for example `src/grid.json`),
so changes in different areas never edit the same file. Remove repaired findings in the same commit,
by hand or with `--write-baseline`. When a rebase conflicts on a shard, run `--write-baseline` and
stage the result rather than merging the JSON by hand. Staged and PR checks verify that
any added baseline occurrence already exists in the source at the base revision. Syntax diagnostics
belong to `check-parse.mjs`. An explicit full remeasurement with `--write-baseline` requires all
scanned files to parse, so a syntax error cannot erase known findings.

- `copyFile.mjs` / `copyFolder.mjs`: File system operations.
- `measure-esm-vs-bundled.mjs`: Reproducible HTTP/2 and HTTP/3 `dist/esm`, `dist/production`, and `esbuild --splitting` measurement harness.
- `minifyFile.mjs` / `minifyHtml.mjs`: Terser/HTMLMinifier wrappers.
- `resolve-sha.mjs`: Resolves a commit id from before the history rewrite of August 2026 (`npm run resolve-sha`, see below).
- `Sanitizer.mjs`: Input sanitization for CLI prompts.
- `fileServer.mjs`: The development server `npm run server-start` runs (see below).

---

# CLI Reference

Detailed usage for the primary command-line tools.

## `npm run add-config`
**Script:** `buildScripts/create/addConfig.mjs`

Injects a new configuration property into an existing Neo.mjs class file.

```bash
Usage: neo.mjs add-config [options]

Options:
  -c, --className <value>     The name of the class (e.g. MyApp.view.Main)
  -n, --configName <value>    The name of the config (e.g. myConfig)
  -t, --type <value>          The type of the config (e.g. Boolean, String, Object)
  -d, --defaultValue <value>  The default value
  -h, --hooks <value>         List of hooks to generate (e.g. beforeSet, afterSet)
```

## `npm run add-reactive-tags`
**Script:** `buildScripts/helpers/addReactiveTags.mjs`

Automatically adds `@reactive` JSDoc tags to all reactive configuration properties (ending in `_`) across the codebase.
*Note: This script has no CLI options.*

## `npm run build-all`
**Script:** `buildScripts/build/all.mjs`

A meta-script that orchestrates the entire build process.

```bash
Usage: neo.mjs buildAll [options]

Options:
  -V, --version             output the version number
  -i, --info                print environment debug info
  -e, --env <value>         "all", "dev", "esm", "prod"
  -l, --npminstall <value>  "yes", "no"
  -f, --framework
  -n, --noquestions
  -p, --parsedocs <value>   "yes", "no"
  -t, --themes <value>      "yes", "no"
  -w, --threads <value>     "yes", "no"
  -h, --help                display help for command
```

## `npm run build-themes`
**Script:** `buildScripts/build/themes.mjs`

Copies the plain-CSS theme sources (`resources/css`, plus the root a dependency names in `"neo": {"css": "<dir>"}`) into `dist/<env>/css` and writes the theme map.

The `theme-material` folder builds both Material schemes. To offer them in an app's theme switcher, add
`neo-theme-material-light` and `neo-theme-material-dark` to the `themes` array in its `neo-config.json`.

On the 14.0 development line Material is opt-in while shared widget bindings move to `theme-base`.
To check a release candidate, run `npm run theme-census -- --require-complete`. It lists unresolved
Engine variables by scheme and exits nonzero if a pair is incomplete. Both version preparation
and npm publication run this strict check.

```bash
Usage: neo.mjs buildThemes [options]

Options:
  -V, --version         output the version number
  -i, --info            print environment debug info
  -e, --env <value>     "all", "dev", "esm", "prod"
  -f, --framework
  -n, --noquestions
  -t, --themes <value>  all, theme-base, theme-classic, theme-cyberpunk, theme-material, theme-neo
  -h, --help            display help for command
```

The theme build writes `resources/theme-hooks.json` in the workspace and each built distribution.
The manifest lists exact role names and indexes component hooks by CSS-relative file, such as
`button/Base.css`. Each hook records its Engine declaration locations and role references, including
declarations in other files, and the selector chains and lines where the corresponding `src` sheet
reads it. The development watcher keeps the index current.

## `npm run build-threads`
**Script:** `buildScripts/webpack/buildThreads.mjs`

Builds the worker and main thread entry points using Webpack.

```bash
Usage: neo.mjs buildThreads [options]

Options:
  -V, --version          output the version number
  -i, --info             print environment debug info
  -e, --env <value>      "all", "dev", "prod"
  -f, --framework
  -n, --noquestions
  -t, --threads <value>  "all", "app", "canvas", "data", "main", "service", "task", "vdom"
  -h, --help             display help for command
```

## `npm run check-reactive-tags`
**Script:** `buildScripts/helpers/checkReactiveTags.mjs`

Lints the codebase to identify reactive configuration properties that are missing the `@reactive` JSDoc tag.
*Note: This script has no CLI options.*

## `npm run check-theme-palette`
**Script:** `buildScripts/util/check-theme-palette.mjs`

Validates every palette-bearing theme `Global.css` and product palette against the design system's grade-lightness, descent, role-set parity, and contrast-floor rules, or prints measured WCAG contrast ratios on demand:

```bash
# Default CI guard across all palettes and product overlays
npm run check-theme-palette

# Measure one foreground/background pair across light and dark schemes (short or full CSS custom property names)
npm run theme-contrast -- text-default background-selected
npm run theme-contrast -- --neo-color-text-muted --neo-color-background-surface --theme neo

# Print every checked CONTRAST_PAIRS row (ratio, floor, PASS/FAIL verdict) for an author's theme pair or all themes
npm run theme-contrast-report -- --theme neo
npm run theme-contrast-report -- --theme theme-acme
npm run theme-contrast-report -- --theme all

# Report a custom foreground/background pair with an optional floor
npm run theme-contrast-report -- text-default background-surface --floor 4.5
```

In a workspace generated by `neo-app`, run `node node_modules/neo.mjs/buildScripts/util/check-theme-palette.mjs --contrast-report --theme theme-acme` to evaluate both schemes of `resources/css/theme-acme/Global.css`. All rows print on both passing and failing palettes; weak, unresolvable, or unknown-theme runs exit non-zero with explicit diagnostics.

## `npm run create-app`
**Script:** `buildScripts/create/app.mjs`

Scaffolds a new Neo.mjs application. Exits with status 1 and lists colliding paths if any generated output file already exists, without overwriting existing files (unrelated files in `apps/<name>/` do not block generation).

```bash
Usage: neo.mjs create-app [options]

Options:
  -V, --version                   output the version number
  -i, --info                      print environment debug info
  --agent                         Connect the app to the Neural Link in development
                                  (writes useAiClient: "development")
  -a, --appName <value>           The name of your application
  -m, --mainThreadAddons <value>  Comma separated list (e.g., DragDrop, MapboxGL).
                                  Defaults to DragDrop, Navigator, Stylesheet
  -s, --useServiceWorker <value>  "yes", "no"
  -t, --themes <value>            all, neo-theme-dark, neo-theme-light, none
  -u, --useSharedWorkers <value>  "yes", "no"
  -h, --help                      display help for command
```

## `npm run create-app-minimal`
**Script:** `buildScripts/create/appMinimal.mjs`

Scaffolds a lightweight, single-window Neo.mjs application. Exits with status 1 and lists colliding paths if any generated output file already exists, without overwriting existing files (unrelated files in `apps/<name>/` do not block generation).

```bash
Usage: neo.mjs create-app [options]

Options:
  -V, --version                   output the version number
  -i, --info                      print environment debug info
  --agent                         Connect the app to the Neural Link in development
                                  (writes useAiClient: "development")
  -a, --appName <value>           The name of your application
  -m, --mainThreadAddons <value>  Comma separated list. Defaults to DragDrop, Navigator, Stylesheet
  -s, --useServiceWorker <value>  "yes", "no"
  -t, --themes <value>            all, neo-theme-dark, neo-theme-light, none
  -u, --useSharedWorkers <value>  "yes", "no"
  -h, --help                      display help for command
```

## `npm run create-theme`

**Script:** `buildScripts/create/theme.mjs`

Run `npm run create-theme` to choose a new theme folder and a base interactively. In the Engine checkout or a workspace generated by `neo-app` 14.1, the following commands copy Neo's Light and Dark schemes into one editable theme and build it for development. The generated workspace installs its build tools on the first generator run.

```bash
npm run create-theme -- --name theme-acme --base theme-neo --noquestions
npm run build-themes -- -n -e dev -t theme-acme
```

**Older workspaces.** If the workspace's `package.json` lacks a `create-theme` script, install the selector parser once and run the installed generator in a terminal. At the base prompt, choose a folder from the list for that installed Engine version. The generator prints the class names to register.

```bash
npm install --save-dev postcss-selector-parser@7.1.7
node node_modules/neo.mjs/buildScripts/create/theme.mjs --name theme-acme
```

The generator writes editable source under `resources/css/theme-acme`. It takes the selected theme's
files from the Engine, declared component packages and workspace in build order; later files replace
matching earlier paths. It changes the paired selectors to `.neo-theme-acme-light` and
`.neo-theme-acme-dark`, preserving their specificity.
Existing themes and application configuration are left intact. An invalid name, missing base or
existing destination fails without overwriting files.

Add both generated class names to your application's `neo-config.json` to make both schemes available.

```json
{
    "themes": ["neo-theme-acme-light", "neo-theme-acme-dark"]
}
```

Use `theme-acme` as the folder name in the build command. After adjusting the generated values, rebuild
to see them in your app. This is a snapshot of the base's current values. Future base changes are not copied automatically. The
snapshot includes the base's seven motion roles in its `Global.css`. The Engine's `src/Global.css`
sets the duration roles to zero when reduced motion is enabled.

To scaffold an editable light/dark OKLCH palette ramp on a palette-and-roles base (`theme-neo` by default), pass hue (`0..360`) and target chroma (`>= 0`) for all seven functional slots via `--slot <slot=hue,chroma>` (or `--palette <json-or-file>` mapping slots to `{hue, chroma}` or `[hue, chroma]`, where `hue` and `chroma` may each be a scalar or an 11-number per-grade array matching grades `50..950`, optionally wrapped as `{slots, lightness}`), plus an optional 11-grade descending `--lightness` ladder:

```bash
npm run create-theme -- \
  --name theme-studio \
  --base theme-neo \
  --noquestions \
  --slot neutral=250,0.014 \
  --slot accent=258,0.165 \
  --slot brand=165,0.135 \
  --slot danger=26,0.200 \
  --slot warning=68,0.145 \
  --slot success=150,0.160 \
  --slot info=235,0.130
```

A `--palette` JSON file can also supply 11-number per-grade `hue` and/or `chroma` arrays (for grades `50..950`) on any slot alongside scalar slots and a shared `lightness` ladder:

```json
{
  "lightness": [0.985, 0.96, 0.875, 0.79, 0.7, 0.61, 0.544, 0.47, 0.39, 0.28, 0.168],
  "slots": {
    "neutral": {
      "hue": [264, 264, 264, 264, 264, 264, 264, 264, 264, 264, 264],
      "chroma": [0.002, 0.004, 0.008, 0.015, 0.025, 0.036, 0.042, 0.036, 0.026, 0.014, 0.008]
    },
    "accent": { "hue": 258, "chroma": 0.165 }
  }
}
```

At each grade (`50..950`), `create-theme` holds lightness and hue fixed across slots, reduces chroma only as needed so unclamped linear-sRGB channels stay inside `[0, 1]` (within `1e-6` tolerance), writes `resources/css/theme-studio/Global.css` only (inheriting shared widget bindings from `theme-base` without copying base `apps/`, `examples/`, or per-widget override sheets — omit `--slot`/`--palette` for a full copy-only snapshot), and runs `check-theme-palette` to surface any remaining role-contrast warnings for manual tuning.

## `npm run create-class`
**Script:** `buildScripts/create/class.mjs`

Generates a new class file extending a core base class. Exits with status 1 and names the existing class file if it already exists, without overwriting it.

```bash
Usage: neo.mjs create-class [options]

Options:
  -V, --version                      output the version number
  -i, --info                         print environment debug info
  -d, --drop                         drops class in the currently selected folder
  -n, --singleton <value>            Create a singleton? Pick "yes" or "no"
  -s, --source <value>               name of the folder containing the project (default: apps)
  -b, --baseClass <value>            The base class to extend (e.g. component.Base)
  -c, --className <value>            The fully qualified class name (e.g. MyApp.view.Main)
  -C, --createController <value>     Create a matching controller.Component when generating a view? Pick "yes" or "no"
  -M, --createModel <value>          Create a matching data.Model when generating a data.Store? Pick "yes" or "no"
  -p, --createStateProvider <value>  Create a matching state.Provider when generating a view? Pick "yes" or "no"
  -m, --createStore <value>          Create a matching data.Store when generating a data.Model? Pick "yes" or "no"
  -r, --scss <value>                 The css class name
  -h, --help                         display help for command
```

## `npm run create-component`
**Script:** `buildScripts/create/component.mjs`

Scaffolds a component with CSS, JS, and optional example code. Exits with status 1 and names any colliding class or style sheet files before writing, leaving existing files untouched.

```bash
Usage: neo.mjs create-component [options]

Options:
  -V, --version            output the version number
  -i, --info               print environment debug info
  -n, --singleton <value>  Create a singleton? Pick "yes" or "no"
  -s, --source <value>     name of the folder containing the project (default: apps)
  -b, --baseClass <value>  The base class to extend
  -c, --className <value>  The fully qualified class name
  --no-preview             Return after the scaffold and theme build
  -h, --help               display help for command
```

In a terminal, a `Neo.*` class ends by starting the example server on its new example. Pass `--no-preview`
to return to the shell after the scaffold and theme build instead. App namespaces and non-TTY runs never
start the server.

```bash
npm run create-component -- --no-preview
```

## `npm run resolve-sha`
**Script:** `buildScripts/util/resolve-sha.mjs`

Resolves a commit id from before the history rewrite of 21 August 2026
([#17376](https://github.com/neomjs/neo/issues/17376)). Tickets, pull requests, ADRs and release notes written before
that day cite ids which git answers with `unknown revision`. The commit usually exists under a new id.

```bash
npm run resolve-sha -- fc40216031
# fc40216031 -> 96be3ff1deb0275d9dd97aeb216639e22fd2853a (neo)

npm run resolve-sha -- --scan learn/agentos/decisions
# one line per citation of a pre-rewrite commit below that path, then the counts
```

- An id is 7 to 40 hex characters. The answer names the repository (`neo` or `pages`), and says when the commit was
  dropped, when several commits share the prefix, and when the successor is not in the local clone.
- Resolving exits 1 when an id has no successor. A scan is a report and exits 0. It takes several paths and counts a
  file once, however many of them reach it.
- The maps cover that one rewrite. An id they do not know may be a current one, one of the few commits which earlier
  force pushes discarded from the tip of `dev` (for those there is no map), or no commit at all. The tool cannot tell
  these apart: its answer says that this rewrite did not replace the id, never that the commit did not exist.
- The maps come from the comments of that ticket: fetched once, checked against pinned SHA-256 digests, and cached
  in the temp folder. `NEO_SHA_BRIDGE_DIR` names a folder which already holds the extracted maps.

## `npm run server-start`
**Script:** `node ./buildScripts/util/fileServer.mjs --open --auto-refresh`

Starts the development server: it serves the working directory as files, the way dev mode loads them.
- Opens the browser on the served root. `-- --open <path>` opens a path under it, `-- --no-open` opens nothing.
- Listens on `--port <n>`, else on `PORT`, and fails if that port is taken. With neither, it listens on
  `8080` or the next free port.
- Prints the `localhost` URL and, for a phone on the same network, one URL per LAN IPv4 address.
- Serves `.mjs` and `.wasm` with their MIME types and honors range requests. A directory answers with its
  `index.html`, or else with a listing.
- Serves the engine's release notes at `/.github/RELEASE_NOTES/` and no other dot-path.
- Warns at startup, and while theme CSS is requested, when the development themes trail their sources.

### Live reload in development

`npm run server-start` refreshes what you have open. Saving source in `apps/`, `examples/`, `src/`, or the
configured development app mount reloads a ready single-window app on its current route. Rapid
source saves share one update once the edits settle. All windows of a browser share one connection for
this, so any number of them can stay open.

When multiple windows use the same App SharedWorker, a source save shows a notice and keeps the
windows open. The guard also holds navigation while a popup is opening or while Neo is starting.
Styles still refresh during a mixed save. To load the edited source, save your work, close every
window using that development worker, and reopen the app. A SharedWorker keeps the old modules as
long as another window holds it.

The server rebuilds watched theme sources in `resources/css/` after a successful initial development
theme build. Completed updates under `dist/development/css/` also refresh the styles in place, so
the app keeps its current state. A failed theme build leaves the last good styles applied. If the
server reports that theme watching is unavailable, build the development themes and restart it.

Compiled production and ESM pages keep their original HTML when served alongside development apps.
`npm run server-start -- --no-auto-refresh` serves every page as it is and watches nothing. So does the
file server when you start it directly, unless you pass `--auto-refresh`.

## `npm run test`
**Script:** `playwright test -c test/playwright/playwright.config.mjs`

Runs the aggregate Playwright suite. The default config collects every `*.spec.mjs` under
`test/playwright/`, with two intentional exclusions:

*   `clipboard/`: opt-in, because the specs mutate the host OS clipboard across Chromium, WebKit,
    and Firefox (hosted CI installs Chromium only). Run them deliberately with
    `npm run test-clipboard` (`playwright.config.clipboard.mjs`).
*   `update-chain/`: opt-in via its own config,
    `npx playwright test -c test/playwright/playwright.config.update-chain.mjs`. The update-chain
    goal bar is deliberately red until its Epic legs land, and its `retries: 0` invariant would be
    defeated by the aggregate runner's retries, so it stays out of the default gate.

Related commands:

*   `npm run test-components`: Runs component-level tests.
*   `npm run test-e2e`: Runs end-to-end tests.
*   `npm run test-unit`: Runs unit tests.
*   `npm run test-unit-tz`: Runs the timezone-discriminating unit tier
    (`TZ=Pacific/Kiritimati` by default).

## `npm run watch-themes`
**Script:** `buildScripts/helpers/watchThemes.mjs`

Watches the `resources/css` directory and incrementally rebuilds the changed sheets.

- Run `npm run build-themes -- -n -e dev -t all` once before starting the watcher. It refuses to watch an incomplete or stale development theme tree.
- Content changes to existing entry files keep the single-file fast path.
- Add, rename, and delete events reconcile missing/stale outputs, remove retired CSS and source maps, and replace the generated development theme map. A sheet the build cannot parse fails loudly.

*Note: This script has no CLI options.*

---

# Agent OS & MCP Scripts

All `ai:*` scripts, MCP servers, vector databases, and Agent OS tooling now reside in the [`neomjs/neo-agent-brain`](https://github.com/neomjs/neo-agent-brain) repository. Refer to the Brain repository for Knowledge Base maintenance, Memory Core, and MCP server CLI commands.
