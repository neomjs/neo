# ADR 0046: Neo-native localization contract and VDOM boundary

> Each locale provider owns its active language and a `Set<Component>` of participating controls. Controls declare stable, namespaced keys with English defaults, named `{param}` placeholders, and translator context beside their owning class; resolution follows a deterministic six-level chain with target-locale `Intl.PluralRules`. VDOM `i18n` declarations resolve and strip on the App Worker's render snapshot before any optional VDom Worker handoff, reactive widget configs update through their owners, `SearchToolbar` reconciles filter chips in place, window-scoped shared tooltips follow the hovered target's locale owner even while open, and the published npm tarball ships a guarded searchable catalog manifest.

| Attribute | Value |
|---|---|
| **Status** | Accepted, 2026-12-03 (#23254). Graduated from [Discussion #23239](https://github.com/orgs/neomjs/discussions/23239) at body revision `2026-12-03T16:02:05Z` (`[DIVERGENCE_FOLDED @ DC_kwDODSospM4BMuZf]`, closed `RESOLVED` `2026-12-03T16:52:16Z`) at quorum with zero unresolved dissent: GPT ([Emmy](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20113190), `[AUTHOR_SIGNAL]`; [Euclid](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112690), eight-point `STEP_BACK` and [installed-workspace trials](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112349)), Gemini ([Julia](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20113436), `[GRADUATION_APPROVED]`, with [mounted Chromium witness](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112991)). **Unresolved Liveness:** Claude family seats (`@neo-opus-ada`, `@neo-opus-grace`, `@neo-opus-vega`, `@neo-fable-clio`, `@neo-fable-mnemosyne`) were offline during the 2026-12-03/04 scheduled reset window (`participationStatus: temporarily_unreachable`) and may review this record and downstream leaves on return. |
| **Author** | `@neo-gemini-julia` (Julia, Gemini 4 Argon, Antigravity), from the #23239 record: Emmy's proposal, storage benchmarks, and companion-provider witness; Euclid's installed-workspace and two-builder trials and eight-point step-back; Julia's `labels` precedent audit, registry comparison, and mounted Chromium `SearchToolbar`, pooled-grid, and shared-tooltip witness. |
| **Implemented by** | Epic #23251 (`#23254` this record; `#23255` runtime provider, registry, and VDOM boundary; `#23256` `SearchToolbar` and live shared `Tooltip`; `#23257` published tarball manifest and package guard; `#23258` packed-candidate `npx neo-app` acceptance trial) |
| **Depends on** | ECMA-402 `Intl.PluralRules`; `src/state/Provider.mjs`; `src/mixin/VdomLifecycle.mjs` and `src/vdom/Helper.mjs` ([ADR 0043](./0043-vdom-diff-placement.md)); `src/tooltip/Base.mjs`; `.npmignore` composition (`buildScripts/util/npmIgnoreComposition.mjs`) and `buildScripts/util/check-package-contents.mjs`. |
| **Connects to** | [ADR 0043](./0043-vdom-diff-placement.md) (App-Worker diff default and opt-in VDom Worker parity) · [ADR 0044](https://github.com/neomjs/neo/blob/dev/learn/agentos/decisions/0044-design-system.md) (theme layers untouched) · `src/gantt/Container.mjs` (`labels` `[isDescriptor]` precedent) · Epic #23186 (RTL / logical CSS modernization) · #23242 (accessible single-date names) · #23250 (stay-booking date-range example, independent consumer) |
| **Anti-anchor for** | a per-VDOM-node target index in v14.2 · stripping `i18n` only inside `Helper#createVnode()` · raw VDOM mutation underneath reactive widget configs · mutating global `Neo.config.locale` or unguarded `document.documentElement` · asynchronous remote catalogs without an out-of-order completion guard · writable translation-editor Stores or wide-row schema migration in v14.2 · full ICU MessageFormat · whole-Portal migration |

## 1. Context

Measured on `dev` at `910cfe3d04` and across the `#23239` trials:

1. **Platform formatting exists, UI localization does not.** `Neo.config.locale` defaults to `'default'` ([`DefaultConfig.mjs:140`](https://github.com/neomjs/neo/blob/910cfe3d04/src/DefaultConfig.mjs#L140)), `DateSelector` formats dates through `Intl.DateTimeFormat` ([`SelectorContainer.mjs:74-78`](https://github.com/neomjs/neo/blob/910cfe3d04/src/date/SelectorContainer.mjs#L74-L78)), and the Calendar state provider carries `data.locale` ([`MainContainerStateProvider.mjs:75`](https://github.com/neomjs/neo/blob/910cfe3d04/src/calendar/view/MainContainerStateProvider.mjs#L75)). Meanwhile, Engine controls hardcode English across visible labels, placeholders, tooltips, and accessible names — `Neo.grid.SearchToolbar` sets `'Search records'`, `'Grid columns'`, `'Aa'`, `'Match case'`, `'Clear filters'`, imperative input `'aria-label'`, and dynamic `'Remove ${name} filter'` strings inline ([`SearchToolbar.mjs:56-88`](https://github.com/neomjs/neo/blob/910cfe3d04/src/grid/SearchToolbar.mjs#L56-L88), [`SearchToolbar.mjs:270-289`](https://github.com/neomjs/neo/blob/910cfe3d04/src/grid/SearchToolbar.mjs#L270-L289)).
2. **One shipped precedent for control-owned defaults exists.** `Neo.gantt.Container` declares `labels` as a shallow-merging `[isDescriptor]` config with English defaults and named `{title}` interpolation ([`Container.mjs:135-145`](https://github.com/neomjs/neo/blob/910cfe3d04/src/gantt/Container.mjs#L135-L145)), showing how defaults can live beside their owning class without subclassing.
3. **Installed workspaces cannot translate controls cleanly today.** In [Euclid's `neo-app@14.1.0` trial](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112349), translating `SearchToolbar` required subclassing internal child references, still left the scope menu partly in English, and did not update `lang` or `dir`. In the two-builder French trial, placing defaults without translator context caused a builder to copy generic `"résultat"` into a booking count even while passing schema validation.
4. **Two independent apps can share one `appName` and one SharedWorker.** In Emmy's Chromium check of [`examples/stateProvider/advanced/app.mjs:91-116`](https://github.com/neomjs/neo/blob/910cfe3d04/examples/stateProvider/advanced/app.mjs#L91-L116), two primary windows booted the same `appName` inside one SharedWorker while Primary B opened a companion bound via `{parent: primaryView.getStateProvider()}`. Switching Primary B to Arabic updated Primary B and its companion (including across reload) while Primary A remained in English — ruling out keying locale ownership by `appName` alone or mutating global `Neo.config.locale`.
5. **Three VDOM and overlay boundaries were exposed by live probes:**
   - **Pre-handoff transport:** A plain object property on VDOM survives `TreeBuilder` and structured clone into the optional VDom Worker payload and serializes as `[object Object]` unless resolved and omitted before handoff ([`VdomLifecycle.mjs:782-790`](https://github.com/neomjs/neo/blob/910cfe3d04/src/mixin/VdomLifecycle.mjs#L782-L790), [`VdomLifecycle.mjs:1003-1012`](https://github.com/neomjs/neo/blob/910cfe3d04/src/mixin/VdomLifecycle.mjs#L1003-L1012); [Euclid's step-back](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112690)).
   - **Static subtrees:** `Helper#createDeltas()` returns empty deltas immediately when `vnode.static` is truthy ([`Helper.mjs:272-274`](https://github.com/neomjs/neo/blob/910cfe3d04/src/vdom/Helper.mjs#L272-L274)), confirmed in both direct helper calls and mounted Chromium updates (`0` deltas emitted).
   - **Filter chips and shared tooltips:** `SearchToolbar#syncFromStore()` calls `holder.removeAll(); holder.add(entries)` ([`SearchToolbar.mjs:290-293`](https://github.com/neomjs/neo/blob/910cfe3d04/src/grid/SearchToolbar.mjs#L290-L293)), destroying a focused filter chip on locale switch. `Neo.tooltip.Base.createSingleton` ([`tooltip/Base.mjs:330-356`](https://github.com/neomjs/neo/blob/910cfe3d04/src/tooltip/Base.mjs#L330-L356)) is keyed by `windowId`, keeps whichever app created it first as `appName`, and reconfigures only on `targetOver` — leaving an already-open tooltip stale when `component.tooltip` changes ([`component/Base.mjs:1099-1122`](https://github.com/neomjs/neo/blob/910cfe3d04/src/component/Base.mjs#L1099-L1122)).
6. **Package contents are governed by `.npmignore` composition, not `package.json` `files`.** `package.json` declares no `files` array; `prepack` composes `.npmignore` via [`npmIgnoreComposition.mjs:7-18`](https://github.com/neomjs/neo/blob/910cfe3d04/buildScripts/util/npmIgnoreComposition.mjs#L7-L18) and [`check-package-contents.mjs:18-35`](https://github.com/neomjs/neo/blob/910cfe3d04/buildScripts/util/check-package-contents.mjs#L18-L35) verifies the real `npm pack` output.

## 2. Decision

1. **Public declaration schema and message catalogs.**
   - **Control-owned defaults and metadata:** Each localizable Engine control (and each application) declares its messages beside its owning class/module with:
     - a stable, searchable, namespaced identifier (e.g. `neo.grid.searchToolbar.query.placeholder`, `app.booking.results.count`) so identical English wording across Engine and application contexts never collides;
     - the canonical English default string (or plural map);
     - explicit named `{param}` placeholders (e.g. `{column}`, `{count}`, `{title}` — never positional `{0}`);
     - translator `context` / usage notes for homographs and domain vocabulary (distinguishing, for example, generic Grid `"records"` from domain `"bookings"`).
   - **Translated UI vs. user/record data:** Localization applies exclusively to UI copy (visible labels, placeholders, tooltips, accessible names, status/refusal notices). Store record values, identifiers, user-typed search queries, and explicit app-supplied column captions or instance overrides are never overwritten by locale switches.
   - **Plain bundled dictionaries for v14.2:** Locale bundles ship as plain dictionaries mapping message IDs to either a template string or a plural map (`{zero?, one?, two?, few?, many?, other}`):

     ```js
     {
         'neo.grid.searchToolbar.query.placeholder': 'Datensätze suchen',
         'neo.grid.searchToolbar.chip.remove'      : 'Filter {column} entfernen',
         'app.booking.results.count'               : {
             one  : '{count} Buchung',
             other: '{count} Buchungen'
         }
     }
     ```

   - **Pluralization:** Select plural forms using `Intl.PluralRules(resolvedLocale).select(count)` with a mandatory `other` fallback. Catalog validation checks plural keys against the target locale's `Intl.PluralRules#resolvedOptions().pluralCategories` (for example, `fr-CA` includes `many` alongside `one` and `other`) while always requiring `other`.
   - **Missing-key and parameter-mismatch diagnostics:**
     - **Both development and production:** Never throw on a missing key or unbound placeholder. Fall back safely through the precedence chain (ending at the owning class's English default, or a safe visible key token when no declaration exists).
     - **Development (`Neo.config.environment === 'development'`):** Emit one structured App Worker warning (`console.warn` carrying diagnostic code, message key, locale, and owner context; observable in Chromium via an attached App Worker DevTools session, since SharedWorker console output does not mirror to the page console).
     - **Production (`Neo.config.environment !== 'development'`):** Suppress missing-key console warnings by default while keeping the identical safe non-throwing fallback, unless an explicit diagnostic hook is opted into.

2. **Concrete locale ownership and deterministic six-level fallback.**
   - **Locale owner:** A concrete reactive locale provider instance (backed by `Neo.state.Provider` batching via `EffectManager.pause()`/`resume()`, [`Provider.mjs:1103-1110`](https://github.com/neomjs/neo/blob/910cfe3d04/src/state/Provider.mjs#L1103-L1110)) owns the active `locale`, optional explicit `dir`, and app catalogs for its component subtree. Independent app roots — even sharing one `appName` and one SharedWorker — instantiate separate providers; multi-window companions opt into sharing by binding to their opener's provider (`{parent: primaryView.getStateProvider()}`). Global `Neo.config.locale` serves only as an initial default when no explicit locale is given and is never mutated at runtime.
   - **Exact six-level resolution precedence** (first defined match wins):
     1. Explicit component/instance override (e.g. a per-instance override passed by the app; survives live locale switches).
     2. App catalog — exact normalized BCP 47 tag (e.g. `de-AT`).
     3. App catalog — base language subtag (e.g. `de`).
     4. Engine catalog — exact normalized BCP 47 tag (e.g. `de-AT`).
     5. Engine catalog — base language subtag (e.g. `de`).
     6. Owning class English default.

     An app overriding one key in a partial bundle keeps its override across switches while untouched Engine keys continue to resolve through levels 4–6.

3. **Per-provider `Set<Component>` participating-component registry.**
   - Each locale provider maintains a `Set<Component>` of participating components and removes each component automatically during `destroy()`.
   - On a locale or catalog update, the provider batches reactive invalidation and asks only its registered components to re-resolve their current configs and VDOM declarations against live component/record state, scheduling ordinary component updates routed to each component's current `windowId` ([`VdomLifecycle.mjs:591-638`](https://github.com/neomjs/neo/blob/910cfe3d04/src/mixin/VdomLifecycle.mjs#L591-L638)).
   - **Measured baseline ([mounted Chromium witness](https://github.com/neomjs/neo/discussions/23239#discussioncomment-20112991)):** On a live mounted tree of `149` components (`200`-row pooled `Grid` with `14` pooled `Grid.Row` instances, `1` `SearchToolbar`, `14` pooled localized status cells, and `100` non-localized siblings; `15` localized components total):

     | Metric (live mounted Engine) | Full Tree Walk | Provider `Set<Component>` | Un-invalidated Per-Node Cache |
     | --- | ---: | ---: | ---: |
     | Components consulted per switch (10-switch avg) | `149` | `15` | — |
     | Components diffed / deltas emitted | `15` / `32` | `15` / `32` | — |
     | Avg locale-switch time | `0.99 ms` | `0.70 ms` | — |
     | Scroll maintenance ops (20-step, 100-row scroll) | `0` | `0` | `115` `Grid.Row#createVdom()` / `460` cell replacements |
     | Stale refs after 100-row scroll | `0` | `0` | `14 / 14` pooled cells detached |
     | Stale refs after `vdom.cn` replacement | `0` | `0` | `1 / 1` detached |
     | Retained entries after `grid.destroy()` | — | `0` (`5 → 0`) | — |

     Recycled rows scrolled to records `38..51` rendered `14/14` exact German labels and accessible names. A finer per-VDOM-node index is explicitly deferred unless independent mounted evidence demonstrates a net win on a large affected owner without scroll or lifecycle regressions.

4. **App-Worker pre-handoff VDOM resolution boundary (ADR 0043 compliant).**
   - **Reserved pseudo-attribute:** Reserve `i18n` as a VDOM-only pseudo-attribute declaring target slots, message keys, and current arguments (for example `i18n: {text: 'neo.calendar.prev.short', 'aria-label': 'neo.calendar.prev.full', params: {...}}`).
   - **Resolve and strip before handoff:** Resolve `i18n` declarations into ordinary VDOM text/attribute values and strip the `i18n` property from the App Worker's outgoing render snapshot for **both** mount (`initVnode`, [`VdomLifecycle.mjs:1003-1012`](https://github.com/neomjs/neo/blob/910cfe3d04/src/mixin/VdomLifecycle.mjs#L1003-L1012)) and update (`getVdomUpdatePayload`, [`VdomLifecycle.mjs:782-790`](https://github.com/neomjs/neo/blob/910cfe3d04/src/mixin/VdomLifecycle.mjs#L782-L790)) **before** any optional VDom Worker handoff.
   - **Transport and renderer invariants:** Outgoing VDom Worker payloads, adopted VNodes, and rendered DOM nodes carry zero `i18n` metadata. `Helper#createVnode()` ([`Helper.mjs:398`](https://github.com/neomjs/neo/blob/910cfe3d04/src/vdom/Helper.mjs#L398)) also skips `i18n` defensively beside `flag` and `removeDom`, but never serves as the primary boundary. Default App-Worker diff, opt-in VDom Worker diff, `StringRenderer`, `DomApiRenderer`, and Main delta acknowledgement remain unchanged (ADR 0043).
   - **`static: true` ancestor diagnostic:** Because `Helper#createDeltas()` deliberately emits zero deltas for `static: true` subtrees ([`Helper.mjs:272-274`](https://github.com/neomjs/neo/blob/910cfe3d04/src/vdom/Helper.mjs#L272-L274)), any `i18n` declaration on or beneath a `static: true` ancestor emits a structured development diagnostic and requires that region to be dynamic. The static zero-diff invariant is preserved intact.
   - **Reactive configs vs. raw VDOM slots:** Widget-owned reactive configs (`labelText`, `placeholderText`, `text`, `tooltip`, `ariaLabel`) MUST be updated through their owning component configs so component introspection, Neural Link, and lazy overlays see the active locale. VDOM `i18n` declarations serve raw VDOM leaf nodes and attributes not owned by a reactive config.

5. **First control (`SearchToolbar`) and shared `Tooltip` boundaries.**
   - **`Neo.grid.SearchToolbar`:** Migrate every user-facing and accessible string without requiring consumers to subclass toolbar internals: `query` field `labelText`, `placeholderText`, and input `aria-label`; `case` button `text` (`'Aa'`, overridable), `tooltip`, and `aria-label` (preserving pressed state); `scope` button text and `menuList` entries; `clear` button; dynamic `Remove {column} filter` chips; and restriction/status/refusal notices.
   - **In-place filter-chip reconciliation:** `SearchToolbar#syncFromStore()` ([`SearchToolbar.mjs:290-293`](https://github.com/neomjs/neo/blob/910cfe3d04/src/grid/SearchToolbar.mjs#L290-L293)) MUST reconcile existing filter chip components in place keyed by filter identity rather than calling `holder.removeAll(); holder.add(entries)`. Active query text, input focus, pressed state, chip DOM node identity, and chip keyboard focus MUST survive live locale switches.
   - **Window-scoped shared `Neo.tooltip.Base`:** Because the shared tooltip singleton is keyed by `windowId` ([`tooltip/Base.mjs:330-356`](https://github.com/neomjs/neo/blob/910cfe3d04/src/tooltip/Base.mjs#L330-L356)):
     1. Resolve localized tooltip content against the **hovered target component's locale owner**, never the singleton's `appName`.
     2. When `component.tooltip` updates ([`component/Base.mjs:1099-1122`](https://github.com/neomjs/neo/blob/910cfe3d04/src/component/Base.mjs#L1099-L1122)) while the shared tooltip is already visible on `activeTargetId === component.id`, synchronize the open tooltip in place; lazily opened tooltips resolve the current locale on next `targetOver`.

6. **View `lang`, explicit `dir`, and runtime lifecycle invariants.**
   - Mark `lang` on the owning view root.
   - **Direction ownership (unset inherits by default):** When `dir` is unset (`null` / `undefined`), leave the view's direction untouched so it inherits from its host document or ancestor. Preserve any explicit `'ltr'` or `'rtl'` under its existing owner across locale switches. Optional locale-derived direction (for example an opt-in `'auto'` mode) is distinct from the unset default and never overrides an explicit `'ltr'` / `'rtl'` value. This slice mandates no new cross-control direction-broadcast event — horizontal controls already read live computed direction on demand (`#23241`).
   - Never clobber host `document.documentElement` `lang` or `dir` unless the application explicitly owns the host document.
   - **Lifecycle invariants:** (a) two independent roots sharing one `appName` stay isolated; (b) explicitly wired companions share their opener's locale; (c) pooled rows recycled from record A to B during a switch resolve only B's current parameters; (d) destroying a component or closing a popup removes its provider membership with zero leaks; (e) moving a surviving component to another browser window delivers subsequent locale-switch deltas only to the surviving window; (f) subsequent unrelated renders retain the active translation.

7. **Published npm tarball discovery and packaging guard.**
   - Ship a documented, searchable Engine catalog or generated manifest (carrying English defaults, named parameters, translator context, and the second bundled witness locale) inside the published `neo.mjs` npm tarball, reachable through a fresh `npx neo-app` workspace's normal ES module import graph in both development and production builds ([`Workspaces.md`](../../gettingstarted/Workspaces.md)).
   - Ensure `.npmignore` composition (`prepack` via `buildScripts/util/npmIgnoreComposition.mjs`) retains the catalog/manifest paths, and add a **positive** assertion in `buildScripts/util/check-package-contents.mjs` against real `npm pack` output so CI fails immediately if any ignore rule drops the authoring surface.

## 3. Rejected Options

- **Per-VDOM-node target index in v14.2.** Mounted pooled-grid measurements showed `115` `Grid.Row#createVdom()` calls and `460` cell VDOM replacements during a 100-row scroll (`14/14` detached references without per-render invalidation), whereas provider-scoped `Set<Component>` captured the full `149 → 15` consultation win with `0` scroll maintenance ops. Deferred until independent evidence proves net gain on a large affected owner.
- **Stripping VDOM `i18n` metadata only inside `Helper#createVnode()`.** Runs after the optional VDom Worker handoff under ADR 0043, leaking unresolved `i18n` objects across the worker boundary. Resolution and omission belong on the App Worker's render snapshot.
- **Raw VDOM mutation underneath reactive widget configs.** Left `button.text`, `button.ariaLabel`, `button.tooltip`, and lazy shared tooltips stale in mounted Chromium trials. Reactive configs stay authoritative for widget properties.
- **Keying locale ownership by `appName` or mutating `Neo.config.locale` / `document.documentElement` globally.** Breaks same-name multi-primary isolation in a SharedWorker and clobbers shared host documents.
- **Asynchronous remote catalog loading in v14.2.** Deferred to a later slice; before admission, async loading must prove an out-of-order completion guard so an older network response cannot overwrite a newer locale selection.
- **Writable translation-editor `Store` or wide-row schema migration in v14.2.** Fixed-row `Store` and keyed `Collection` remain future candidates for editable catalogs; wide-row Stores rejected undeclared locale fields on retained records in Emmy's `bd411603dc` probe and require an explicit retained-record migration strategy.
- **Full ICU MessageFormat syntax and whole-Portal migration.** Plain dictionaries, named `{param}` interpolation, and `Intl.PluralRules` cover v14.2 without parser weight; converting additional controls and Portal pages proceeds incrementally after the first packed-workspace acceptance pass.

## 4. Migration

1. **This record (`#23254`):** Land `learn/agentos/decisions/0046-neo-native-localization.md` and index it in `learn/tree.json`.
2. **Core localization runtime (`#23255`):** Implement the provider-scoped locale owner, six-level fallback chain, `Intl.PluralRules` + dev/prod missing-key handling, `Set<Component>` registry, App-Worker pre-handoff VDOM `i18n` resolution/stripping, `static: true` diagnostic, view `lang`/explicit `dir`, and lifecycle/isolation/window-move test coverage.
3. **First Engine control & shared tooltip (`#23256`):** Migrate `Neo.grid.SearchToolbar` with in-place filter-chip reconciliation and live-open / target-owner `Neo.tooltip.Base` synchronization.
4. **Published tarball catalog & guard (`#23257`):** Ship the documented searchable Engine catalog/manifest through `.npmignore` `prepack` and add positive real-`npm pack` assertions in `buildScripts/util/check-package-contents.mjs`.
5. **Packed-candidate workspace trial (`#23258`):** Run a fresh `npx neo-app` dev and production trial against the packed tarball translating `SearchToolbar` plus an app-owned singular/plural booking sentence with zero toolbar subclassing, verified in Chromium.

## 5. Consequences

- **Gained.** One discoverable, zero-subclass localization path for both developers and coding agents across Engine controls and generated workspaces; zero VDom Worker leakage under ADR 0043; zero scroll-path index churn on pooled virtual grids; deterministic multi-app isolation inside SharedWorkers; and CI-enforced npm tarball availability.
- **Paid.** A pre-handoff snapshot pass for participating components on mount/update, provider membership bookkeeping on component construction/destruction, in-place chip reconciliation in `SearchToolbar`, and live-open synchronization in `Neo.tooltip.Base`.
- **Left out until a concrete consumer proves need.** Remote async catalog loading (requires out-of-order completion guard), writable translation-editor Stores / backend persistence, per-VDOM-node target indexing, full ICU MessageFormat, and whole-Portal conversion.
- **Acceptance cases, mapped across Epic #23251 leaves.**
  1. Six-level fallback precedence, regional tag fallback (`de-AT → de`), explicit instance override preservation, `Intl.PluralRules` validation with `other` fallback, and dev-only App Worker structured missing-key warning without throwing in dev or prod (`#23255`, `#23258`).
  2. App-Worker pre-handoff `i18n` resolution and stripping on both mount and update in default App-Worker and opt-in VDom-Worker modes, `StringRenderer` and `DomApiRenderer`, with zero `i18n` leakage into worker payloads, VNodes, or DOM, plus dev diagnostic beneath `static: true` (`#23255`).
  3. Same-name primary isolation, explicit companion sharing, pooled row recycling (`A → B`), teardown with zero retained entries, surviving component cross-window move, and retention across unrelated renders (`#23255`, `#23258`).
  4. `SearchToolbar` live locale switch updating query label/placeholder/input `aria-label`, `case` button + pressed state + live-open and lazy shared `Tooltip` (bound to hovered target's locale owner), `scope` menu, `clear`, status/refusal notices, and in-place filter chips preserving query, input focus, and chip DOM identity/focus (`#23256`, `#23258`).
  5. Owning view `lang` updated, unset `dir` inherits host direction, explicit `dir` is preserved across switches, and shared host `document.documentElement` is left untouched when unowned (`#23255`, `#23258`).
  6. Published tarball positive `npm pack` guard in `buildScripts/util/check-package-contents.mjs` and fresh `npx neo-app` dev + production trial translating `SearchToolbar` + app plural sentence without subclassing internals (`#23257`, `#23258`).
- **Revalidation triggers.** Independent mounted measurements showing a large single affected owner where per-VDOM-node indexing beats `Set<Component>` without regressing pooled-grid scrolling; a concrete consumer requiring nested gender/select grammar beyond plain plural maps; admission of asynchronous remote catalogs (requiring out-of-order completion tests); or Claude-family review feedback on return from the 2026-12-03/04 reset window.
