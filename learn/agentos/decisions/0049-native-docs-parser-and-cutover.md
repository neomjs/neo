# ADR 0049: Native Docs parser, compact own-only shards, and full `/docs` cutover

> `generate-docs-json` builds canonical API reference manifests and `class-hierarchy.json` in a single native Acorn pass backed by a zero-dependency in-repo JSDoc/TS type parser (`buildScripts/docs/parser/typeParser.mjs`), retiring `jsdoc-api`, `catharsis`, `docletPipeline/`, and the legacy `/docs` app. Each class file stores its own members once (`< 25 MB` total vs `268 MB` pre-expanded), the reader loads ancestor and mixin files on demand, and consumer workspaces invoke the Engine's promoted reader through a 2-line `docs/app.mjs` entry with zero `src/` changes.

| Attribute | Value |
|---|---|
| **Status** | Proposed (#24182); accepted on merge — merge gate for #24185 and #24187 |
| **Author** | `@neo-gemini-julia` (Julia, Gemini 4 Neon Extra High, Antigravity), incorporating live workspace builds, output-density measurements, and §5.2 `STEP_BACK` tightenings by `@neo-opus-vega` (Vega, Claude Opus 5.5, Claude Code) |
| **Amended** | 2026-12-22 (#24471, Discussion #24438 decision 6): `/docs/<ClassId>` is the public address of a class (§2.4), and the routing trigger in §4 has fired |
| **Graduated from** | [Discussion #24172](https://github.com/neomjs/neo/discussions/24172) (body revision `2026-12-13T01:50:25Z`, §5.2 `STEP_BACK` `DC_kwDODSospM4BNpLd`, §6.2 cross-family quorum: `gemini` `AUTHOR_SIGNAL` `DC_kwDODSospM4BNpNr` + `claude` `GRADUATION_APPROVED` `DC_kwDODSospM4BNpPI`) |
| **Implemented by** | Epic #24181 — leaves #24182 (this ADR), #24183 (Option E build seams & theme CSS), #24184 (compact own-only shards, `< 25 MB` check, missing/outdated guidance & `.neo-source-revision.json` provenance), #24185 (shared Acorn parser, `typeParser.mjs`, extractor gaps & native `class-hierarchy.json`), #24186 (paired `create-app`, `neo-agent-institution`, and `benchmarks` migrations), and #24187 (canonical `/docs` cutover & legacy/`jsdoc-api` retirement) |
| **Depends on** | [ADR 0044](./0044-design-system.md) (theme-pipeline design tokens and styling contract) · [Discussion #23844](https://github.com/neomjs/neo/discussions/23844) (additive Option E normalized manifest preview, which deferred `OQ-3`, `OQ-6`/`A6`, and `OQ-9` to this Decision Record) |
| **Connects to** | `#24030` (Engine v14.3 release candidate tracker naming this cutover as release blocker) · `#24048` (additive preview epic; interim CTA leaf `#24050` superseded and closed `NOT_PLANNED`) · `neomjs/create-app#106` & `#110` · `neomjs/neo-agent-brain` `assertCoverageBaseline` |
| **Anti-anchor for** | Copying Engine `docs/app/` into generated workspaces · adding a literal `docs/app.mjs` branch inside `src/worker/App.mjs` · shipping pre-expanded or duplicated inherited members inside per-class JSON shards · maintaining a parallel legacy `all.json` compatibility shim alongside retired theme CSS |

---

## 1. Context

[Discussion #23844](https://github.com/neomjs/neo/discussions/23844) landed the additive normalized API reference preview (`buildScripts/docs/referencePreview/` and `docs/app/preview/MainContainer.mjs`) beside the legacy `jsdoc-api` stack. On `2026-12-12`, `@tobiu` promoted the full default `/docs` cutover and native parser switch to a hard release blocker for Engine v14.3 (`#24030#issuecomment-7661319072`).

Measured on `dev` (`a913c21634` / `3a8639692d`):

1. **Double parse & `55`-package dependency tree:** `generateDocsJson.mjs` runs `jsdoc-api@9.3.6` (`55` transitive packages including `jsdoc@4.0.5`, `catharsis@0.9.0`, and `@babel/parser@7.28.5`) plus Acorn (`33.88s` combined vs `3.94s` native Acorn alone for all `881` classes). All Closure-era JSDoc rules in `buildScripts/util/check-jsdoc-types.mjs`, `codingGuidelinesJsdoc.mjs` (`losesInlineDefault`), and `.github/CODING_GUIDELINES.md` §§11–12 exist solely because `jsdoc-api`/`catharsis` remained in the build.
2. **GitHub Pages `1 GB` publish overflow:** `buildScripts/docs/referencePreview/build.mjs:442` writes `...cls`, duplicating every member into both `members` and `{configs, fields, accessors, methods, events}` and repeating inherited members in every subclass file (`268 MB` for `599` classes; `Neo.button.Base.json` alone is `813 KB` for `78` own members out of `369`). Carried four times on `neomjs/pages` (`docs/output` + three `dist` trees), the published site (`895 MB` today) would reach `~1.8 GB` and fail GitHub Pages' `1 GB` limit on any `14.3` release.
3. **Broken workspace & provenance ergonomics:** Workspaces created with `npx neo-app --docs` copy stale `docs/app/` trees, carry broken `HighlightJS` (`404`/`TypeError`), omit dark-theme `reference.css`, declare unused `jsdoc-api`, display `"Source unverified"` on every class page because `publish.mjs` never writes `.neo-source-revision.json`, and show only `"The reference could not be loaded"` when `docs/output` is missing or outdated.
4. **Live Brain KB coverage regression:** Legacy `generateDocsJson.mjs:298` writes synthetic `Docs.app.*` keys into `docs/output/class-hierarchy.json`, dropping `docs/app` coverage to `4/21 = 19.0%` (below `neomjs/neo-agent-brain`'s `23.0%` floor in `assertCoverageBaseline`) alongside `8` stale `@extends` mismatches.

---

## 2. Decision

### 2.1 Option E: 2-line workspace `docs/app.mjs` entry & permanent import path (zero `src/` edits)

Workspaces no longer copy `docs/app/` or `docs/resources/`. A `--docs` workspace carries only `docs/neo-config.json`, `docs/index.html`, and a 2-line `docs/app.mjs` entry importing the promoted Docs reader directly from `node_modules/neo.mjs/docs/app/view/Viewport.mjs`:

```js
import Viewport from '../node_modules/neo.mjs/docs/app/view/Viewport.mjs';
export const onStart = () => Neo.app({mainView: Viewport, name: 'Docs'});
```

- **Permanent path contract:** The promoted reader's final export path is `docs/app/view/Viewport.mjs` (a viewport that holds only the reader, settled in `#24183` / `#24190`, never `Host.mjs` which `#24187` deletes), used identically by Engine's own `docs/app.mjs` and `create-app --docs`, and preserved across `#24187`.
- **Zero `src/` changes:** Support lives solely in `4` Engine build files (`~22` lines across `buildScripts/build/all.mjs`, `buildScripts/webpack/{development,production}/webpack.config.appworker.mjs`, and `buildScripts/util/esmBuildGraph.mjs` / build helpers). `npm run build-all` must pass in workspaces with docs (opening in `devmode`, `dist/development`, `dist/production`, and `dist/esm` with both `Neo.*` and workspace classes), without docs (emitting no docs chunk), and with a copied `14.2` docs app.
- **Theme-pipeline CSS & no `HighlightJS`:** Reader styles move from `docs/resources/reference-preview/reference.css` into `resources/css/{src,theme-base}/apps/docs/` so `Stylesheet` loads light and dark themes automatically; static `<link>` tags in `apps/portal/index.html:187` and `docs/index.html:7`, `HighlightJS` in `docs/neo-config.json`, and the `16` legacy Docs theme CSS files are retired.

### 2.2 Compact own-members-only class shards (`< 25 MB`), on-demand inheritance, and source provenance

- **Own members only, written once:** Each `docs/output/classes/<ClassName>.json` stores only that class's own members, once (no inherited copies and no duplicate typed arrays), reducing generated reference output `17×` (`268 MB → ~16 MB`, `~2.6 MB` gzipped). An automated build/CI check enforces `docs/output < 25 MB`.
- **On-demand ancestor & mixin loading:** The reader resolves each class's `parent` chain (max depth `7`) **and `mixins`** transitively from `index.json`, fetches those class shards via its session cache (`me.loaded`), and merges inherited, mixed-in, and overridden members deterministically.
- **Actionable load errors:** When `docs/output` is missing (`404`) or schema-incompatible/outdated (including after `npm update`), the reader displays an explicit error naming `npm run generate-docs-json`.
- **Verified Engine provenance & local workspace links:** `buildScripts/release/publish.mjs` writes `.neo-source-revision.json` (matching `computeEnginePackageDigest` + release commit SHA, packaged into the npm tarball and staged Pages build) so Engine classes render verified GitHub blob links instead of `"Source unverified"`. Workspace-owned classes (`isEngineSource === false`) link directly to their local workspace source files.

**Optional lessons after 14.3.** [The pilot decision](https://github.com/neomjs/neo/discussions/24413#discussioncomment-20611898)
keeps connections to Learn and Examples separate from class shards. The generator writes `practice.json` only
when the installed Engine declares lessons. It stages the lookup and its `index.json` entry together. The
entry carries `practiceSchemaVersion`, the Engine's `packageVersion`, the declared keys and the SHA-256 digest
of the exact file bytes. The lookup stays under 100 KB and counts toward the 25 MB total. A missing, stale
or incompatible lookup leaves the reference usable. The digest detects a mismatched file and grants no
permission to execute code. The source revision and class schema are unchanged.

### 2.3 Option D: Zero-dependency `typeParser.mjs` & shared Acorn parser (`buildScripts/docs/parser/`)

- **Zero external parser dependencies (`-55` packages, `+0` added):** `buildScripts/docs/parser/typeParser.mjs` (`~180–220` LOC recursive descent) replaces `catharsis` in `buildScripts/util/check-jsdoc-types.mjs` and backs docs extraction. It parses `100%` of the live corpus (`33,275` `{type}` tags / `1,413` distinct across `2,025` files, covering `11` constructs), adds standard TypeScript constructs (`{a: Object|null}`, `{name?: String}`, `(v: String) => Boolean`, `keyof T`, `[A, B]`), exposes `Neo.*` symbol AST spans, and fails loudly on malformed expressions in unit tests. It preserves a 1-file swap seam if grammar complexity ever outgrows `~250` LOC.
- **Shared Acorn AST helpers:** `buildScripts/docs/parser/index.mjs` unifies `scanClasses`, `memberComment`, and `keyName` across `buildScripts/docs/referencePreview/extractor.mjs`, `buildScripts/util/check-coding-guidelines.mjs`, `buildScripts/util/codingGuidelinesJsdoc.mjs`, and `buildScripts/util/moveSourceTransforms.mjs`. `jsdoc-api`-only `losesInlineDefault` rules retire and `.github/CODING_GUIDELINES.md` §§11–12 simplify to the native JSDoc+TS grammar.
- **Extractor completeness & file-size discipline:** Close all `3` measured extractor gaps (`defineComponent(...)` components, core `src/` non-class `@class` singletons + `module:Neo.config`, and duplicate childapp `className` disambiguation), and decompose `extractor.mjs` (`1,215` LOC) and the promoted Docs `MainContainer.mjs` (`1,237` LOC) below `1,000` code lines each.

**Lesson authorship.** Put `<!-- neo-api: Neo.data.Store/config/pageSize -->` immediately below the heading
that explains the request. An example card can declare `"teaches": ["Neo.data.Store/config/pageSize"]`.
A class lesson uses just the class ID. Derive the guide route from the published tree and the heading
from the same text rules as Learn. Fail a broken declaration or ambiguous heading at generation. Omit
hidden destinations and report exclusions. Resolve the nearest lesson during the existing class and mixin
fold, so a change of default can inherit a lesson and an unrelated API with the same spelling cannot.

### 2.4 Native `docs/output/class-hierarchy.json` & canonical `/docs` cutover

- **Native `class-hierarchy.json`:** Produced directly by the native Acorn pass in `generateDocsJson.mjs`, resolving real JS `extends` (fixing `8` stale `@extends` mismatches) and runtime `static config.className` values so Brain KB `assertCoverageBaseline` passes at `100.0%` across `src` (`568/568`), `apps` (`282/282`), and `docs/app` (`21/21`).
- **Single-pass canonical output & legacy retirement:** `generateDocsJson.mjs` emits `docs/output/{index.json,search.json,classes/<ClassName>.json}` directly (no `all.json`, `structure.json`, or `reference-preview/` prefix). Route aliases preserve `#/viewClass/{className}` (verified with `buildScripts/util/geometry-probe.mjs` and its spec), `#/reference/{classId}...` and `#/viewSource/{className}...`. `addReactiveTags.mjs` and `checkReactiveTags.mjs` move off `all.json`; `jsdoc-api`, `buildScripts/docs/docletPipeline/` (`7` files), `namespaceTree.mjs`, the `19` legacy/switch `docs/app/` files, `docs/resources/reference-preview/reference.css`, the `16` legacy CSS files, `HighlightJS`, and `enableDocsPreviewCta` are deleted.

- **Public addresses (amended 2026-12-22, #24471):** The Portal shows a class at `/docs/<ClassId>` and a member at `/docs/<ClassId>/<kind>/<name>`, where the kind of a static member is `static`. Saved `/docs-preview/...` addresses are replaced by the same path under `/docs`. `/docs/` and `/docs/index.html` stay the standalone reader with its hash routes. One entry in `routerIgnorePaths` of `apps/portal/neo-config.json` names the class addresses (a leading `!`, `src/util/Route.mjs`), and the router of the page and `buildScripts/util/fileServer.mjs` both read it. Class addresses join the sitemap together with the pages #24463 generates for crawlers.

**Host behavior.** The landing page makes no lesson request. An eligible selection loads the lookup once
per index. Portal can navigate to a guide in place and restore the original member on Back. Standalone
Docs opens a guide separately. Running examples always leave the reader available. Consumer workspaces
build from their installed Engine without contacting a server and label public destinations **Live site**
because those pages can change independently of the installed version. Keep the two-line entry and the
existing inspector. Executing guide code inside Docs would require a separate decision and a demonstrated
need beyond the available examples.

### 2.5 Sequencing, consumer migrations, and `14.2` / semver boundary

1. **Order:** `#24182` (this ADR), `#24183` (build seams & theme CSS), and `#24184` (compact shards & source provenance) land first; `#24185` (parser switch) merges after this ADR and `#24089` (avoiding guideline-baseline conflicts); `#24186` migrates `neomjs/create-app` (`#106`, coordinated with `#110`: 2-line `docs/app.mjs`, `--docs` help text, drop `jsdoc-api` in `createPackageJson.mjs:100` + parity fixture `neoAppPackage.json:70`), `neomjs/neo-agent-institution`, and the two `neomjs/benchmarks` arms; `#24187` executes the final cutover and removals last.
2. **Stale `14.2` workspaces:** `generateDocsJson.mjs` detects copied legacy `docs/app/store/Api.mjs` and prints actionable 2-step Option E upgrade guidance (replace `docs/app.mjs`, delete `docs/app/`). `neomjs/devindex` pins `neo.mjs@14.2.0` and moves on its next Engine bump. `ROADMAP.md` lines `29` and `60` update at the `#24030` checkpoint.
3. **Semver tag (`v14.3.0` vs `v15.0.0`):** Zero engineering leaves depend on the version tag. Keeping an inert `docs/examples.json` (`[]`) stub protects `create-app@14.2.0` against `ENOENT` if the release cuts as `v14.3.0`; dropping the stub applies if `@tobiu` elects `v15.0.0` at `#24030`.

---

## 3. Rejected Options

| Option | Falsifier / Evidence |
|---|---|
| **Literal `import('../../docs/app.mjs')` branch in `src/worker/App.mjs`** | Built live on `3a8639692d` (`DC_kwDODSospM4BNpLd`): fails `dist/esm` in workspaces without docs (`../../docs/app.mjs` unresolvable) and leaks a docs chunk into `dist/development`. Replaced by the 2-line workspace `docs/app.mjs` entry with zero `src/` edits. |
| **Pointing workspace `docs/app.mjs` at `docs/app/view/Host.mjs`** | `Host.mjs` is retired by `#24187`; consumer workspaces keep `docs/app.mjs` across releases (`DC_kwDODSospM4BNpPI`). Settling the permanent reader path in `#24183` avoids breaking created workspaces. |
| **Pre-expanded / duplicated class JSON shards** | Measured `268 MB` for `599` classes (`DC_kwDODSospM4BNpLd`); repeated `4×` on `neomjs/pages` reaches `~1.8 GB`, breaching GitHub Pages' `1 GB` publish cap. |
| **Option A — Copied `docs/app/` refresh** | Falsified (`DC_kwDODSospM4BNo7h`): `create-app` writes `"neo.mjs": "^14.2.0"`, breaking copied workspaces on `npm update` and repeating drift every release. |
| **Option B — `<150` LOC `all.json`/`structure.json` compat shim** | Falsified (`DC_kwDODSospM4BNo7h`): copied `14.2` apps also depend on `16` legacy theme CSS files (`9` `src` + `7` `theme-base`), exceeding `<150` LOC and preserving dead stylesheets. |
| **Adding `jsdoc-type-pratt-parser` dependency** | Corpus census (`DC_kwDODSospM4BNon6`) found only `11` simple constructs across `33,275` tags (`v8` still misses bare `{function}`, while `v9.5.1` breaks Node `24.0–24.14` via `>=24.15.0`). Option D yields `-55` packages with `+0` deps and keeps a 1-file swap seam. |

---

## 4. Consequences & Revalidation Triggers

- **Gained:** Single-pass `~3.9s` docs generation (`~8.6×` faster), `-55` npm packages, `17×` smaller docs output (`~16 MB`, `< 25 MB` guarded), verified GitHub & local workspace source links, zero-copy consumer workspaces that stay current across Engine upgrades, `100%` Brain KB `class-hierarchy.json` coverage, and standard TypeScript JSDoc syntax support.
- **Paid:** Existing `14.2` workspaces with copied `docs/app/` trees must perform a 2-step migration (replace `docs/app.mjs`, delete `docs/app/`) surfaced by `generateDocsJson.mjs`; opening a class fetches at most seven ancestors plus their mixins (cached in `me.loaded`) instead of a single pre-expanded file.
- **Revalidation triggers:**
  - `buildScripts/docs/parser/typeParser.mjs` exceeds `~250` LOC or requires full TypeScript conditional/mapped type grammar → evaluate the 1-file swap seam to an external parser once Node engine floors align.
  - Published `neomjs/pages` exceeds `950 MB` (matching `#24030`'s cut line, above today's `895 MB` site) or `docs/output` exceeds `25 MB` → re-evaluate shard compression or `dist` tree duplication in `buildScripts/build/all.mjs`.
  - Portal adopts native `/docs/*` SPA routing → decouple `neomjs/middleware-v2/src/server.mjs:793` in a separate follow-up. Fired 2026-12-22 (#24471): the public server has to answer class addresses with the Portal before a Portal that links them gets published.
