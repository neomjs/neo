# ADR 0051 — Keep open windows working across build updates

> A person decides when to reopen a document. A new document must run one coherent build or explain why it cannot start. Opening another tab must never cost someone an edit.

| Attribute | Value |
|---|---|
| Status | Proposed. Acceptance on merge is a prerequisite for runtime changes under this decision. |
| Owner | Engine integration, [#25139](https://github.com/neomjs/neo/issues/25139) · decision record [#25744](https://github.com/neomjs/neo/issues/25744) |
| Source | [Discussion 25465](https://github.com/neomjs/neo/discussions/25465), option G, [fold 20864289](https://github.com/neomjs/neo/discussions/25465#discussioncomment-20864289) · [architectural review](https://github.com/neomjs/neo/discussions/25465#discussioncomment-20861457) · [Julia](https://github.com/neomjs/neo/discussions/25465#discussioncomment-20865191) and [Grace](https://github.com/neomjs/neo/discussions/25465#discussioncomment-20866388) approved that fold |
| Retained | [Build identity and scoped caches](https://github.com/neomjs/neo/pull/21192), [request-correlated replies](https://github.com/neomjs/neo/pull/24904), explicit development refresh and app-owned persistence |

## Why the first visit matters

In [the production-build check](https://github.com/neomjs/neo/issues/25139#issuecomment-8171496388), someone typed a draft in Fifty agents and moved a deal into Negotiation. Opening the Portal in a third tab installed a service worker for the first time. Both earlier documents received `controllerchange` and reloaded. The draft disappeared and Negotiation went from $52,000 back to $34,000. All three pages used the same build.

The [worker](https://github.com/neomjs/neo/blob/0e6381bc0e/src/worker/ServiceBase.mjs#L372-L379) called `clients.claim()`. The [early listener](https://github.com/neomjs/neo/blob/0e6381bc0e/src/worker/Manager.mjs#L17-L20) reloaded both pages, including pages without the registration addon. Removing only `skipWaiting()` still lost the work. Omitting the claim kept both edits. That comparison isolates first activation. It leaves a separate problem for a replacement worker. Its predecessor can keep serving an older file under a shared name while the new page starts.

## 1. Who may move a window

| Event | Required behavior |
|---|---|
| First activation | Leave existing uncontrolled documents alone. Do not claim them. A registering page with no controller can still message its ready registration’s active worker. |
| Replacement installed | Let it wait for normal activation after the last controlled client leaves. Omit `skipWaiting()` on install. Refuse automatic takeover requests, including those from older clients. Stop retrying them. Remove the addon’s `reloadWhenActive` loop **and** its activation callback. This also applies when the requester is the last tab. |
| Controller change or version disagreement | Keep the early listener for every in-scope app. Neither the event nor a different, absent or late version reply authorizes a reload. Check the document’s actual dependencies. |
| Required startup asset missing or contradictory | Stop before starting a mixed app. Explain what is unavailable and offer a deliberate retry. Leave any working window available. |
| Late dependency fails | Keep the other features running. Notify the initiating window, or the affected windows of a shared worker through their live ports. Combine repeated warnings. Offer reopening only after the person can secure drafts and detached work. |

**First-visit cost.** Without automatic takeover or explicit preload, [a single visit left zero files in the worker cache](https://github.com/neomjs/neo/discussions/25465#discussioncomment-21013606). The registering page can use the active worker directly. The first load alone does not guarantee offline access. Preserve the edit. A promised offline route needs its own verified save under §3.

Keep `getVersion` request correlation. A legacy `{version}` reply and a reply that also carries `buildId` describe the controller. Neither selects a page’s files. Report `buildUnavailable` with the failed build and reason through the live route or local load error. Retire the worker’s 404 reload request. The [old message](https://github.com/neomjs/neo/blob/0e6381bc0e/src/worker/ServiceBase.mjs#L338-L365) lacked a [destination](https://github.com/neomjs/neo/blob/0e6381bc0e/src/worker/Manager.mjs#L654-L659). Seeing it on the wire did not establish navigation.

[Waiting alone once stalled updates](https://github.com/neomjs/neo/issues/6860). [Immediate activation](https://github.com/neomjs/neo/issues/8690) and [version and missing-file recovery](https://github.com/neomjs/neo/issues/8694) addressed stale or blank pages. Keep [early observation](https://github.com/neomjs/neo/issues/6587) and [coverage without the addon](https://github.com/neomjs/neo/issues/8695). Replace forced navigation with the build selection and recovery below. A future explicit switch affecting multiple windows must explain which ones it would close.

## 2. What a document selects

Keep the public address stable. Bind the document to a verified build **before its first dependency**, including the script that offers the sharing choice. Publish the selection last and revalidate it. A failed publication leaves the previous selection usable. Build the asset root relative to the installation mount. Route live data, ordinary links, query parameters and fragments independently. Leave development source mode unchanged.

- **Build and loader.** Use the identity from `buildScripts/util/buildId.mjs`, including for same-version rebuilds. Bind `src/MicroLoader.mjs`, `neo-config.json`, `mainPath`, Main, worker entries, chunks, delayed imports, `resources/theme-map.json`, styles and fonts to the chosen build. A fresh document must not take its neighbor’s still-fresh config. Retain the checked `mainPath` recovery path for cached HTML.
- **Webpack.** Bundle `DefaultConfig.mjs` with Main. Give chunks in all worker outputs content names under the build root. Finalize `dist/production` against its own output after `buildScripts/build/themes.mjs` copies files. Do not silently accept the controller’s cached defaults.
- **ES modules.** Resolve the whole `dist/esm` graph under its own build root, including computed imports and workspace mounts. Check `buildScripts/util/esmDistTransforms.mjs` and theme output. An entry query leaves relative dependency URLs unchanged.
- **Windows and permissions.** Confirm the opener’s build and its entry before handing over a pane. If unavailable, keep the pane usable at its source. Verify this visit’s successful tool registration before showing that reads are on. If registration fails, leave manual use available. A new document starts without permission.

[Inline config](https://github.com/neomjs/neo/discussions/25465#discussioncomment-20866388) can bind a page and its JSON together. In the local comparison that still let the page load a different Main. Naming the loader and workers still left 44 of 45 linked sheets on shared paths. Binding the asset root kept all 45 on the chosen build. Prefer that scope to a document-wide `<base>`, which also moves navigation. Keep inline config as a comparison under a strict content policy, including a popup and a host switch before Allow.

## 3. What can be kept and when it can go

**On the device**, identify a public static resource by registration scope, output mode, build and resource path. Keep the worker’s own files and the last verified complete copy of each promised route. Verify required bytes including lazy features, then write the completion mark last. Verify again before retiring the predecessor and before serving offline. If no complete set survives, explain how to reconnect before boot. An old waiting cache or a successful preload proves neither completeness nor integrity.

**Offline navigation.** A page saved by URL can miss when a navigation supplies different headers under [`Vary`](https://github.com/neomjs/neo/issues/25744#issuecomment-8305021129). For a verified public browser route, use `cache.match(request, {ignoreVary: true})` only in its exact build-scoped cache. Admit only the intended browser HTML and public static files. Exclude crawler snapshots, negotiated `text/markdown` and private responses. Keep normal matching for every other cache. A missing or unverified entry still requires recovery.

Only normal activation may retire older owned copies no retained set needs. Installation, a timer, a partial client list or a browser restart cannot do that. Keep scopes independent. Avoid a persisted window table or a reservation limit. Bound staged bytes across repeated waiting generations and measure Cache Storage usage, even when identical bytes can be shared. A quota refusal or cancelled navigation must leave the working set intact. Say which offline visit remains available. Never substitute another build at a missing path or cache a person’s edits, grants or private responses as static assets.

**On the host**, the Pages updater `buildScripts/updateNeoVersion.mjs` must snapshot original entries, config, lazy scripts, styles and notices outside the install tree before replacing it. Cover both public and installed URLs. Preserve original bytes and expiry. `--spokes-only` leaves retention metadata byte-identical. `--force` neither adopts old files nor renews their deadlines. Refuse an over-budget replacement before touching the serving tree. Evict only after a successor serves and the promised period expires. Seven days is a rehearsal value. Early eviction requires a separate release decision.

A static host cannot know when the last window closes. An existing 14.3 client cannot be taught to request an absent old entry retroactively. A waiting worker cannot serve a missing file to it. Explain this limit on the new page and let the visitor finish in the earlier window. Reopening a route alone never proves that an edit returned. The Engine must protect work even on a host without retention.

## 4. Implementation order and acceptance

1. **Engine lifecycle and builds.** After this record is accepted, [the first-activation repair](https://github.com/neomjs/neo/issues/25746) can land independently, before build roots and host retention. Verify one document load for an app registering its worker, no reload in existing tabs and control of the next in-scope navigation. Check the old controller with no waiting replacement and an updated client with no addon. Prove a new page can boot coherently through the previous controller before relying on waiting for upgrades. Test one tab reloading twice with a fresh old config, cached HTML, missing defaults, another scope, cancelled navigation and shared-worker failures.
2. **Engine integration.** On one origin compare an edited A, warm B and a cold control across same-version and changed-version releases, slow and partial updates and last close. Check both output modes, a clean workspace without retention and independent browsers. Exercise the first missing and replaced lazy files, a reopened pane, live data, narrow layout, Stop and a new consent choice. Verify the visitor can continue editing. Measure cold requests and time until the feature works.
3. **Offline routes.** Serve `Vary: Accept-Encoding, User-Agent, Accept` on the test host. In Chromium and Firefox, verify both a visited page and one the worker saved by URL, with an absent entry as a control. Close all controlled tabs and reopen B offline. Try C offline with a reused shared worker. Restart only the service worker and exercise independent late imports, changed sheets and theme switches in both windows. Reconnect between the choice page and Allow. Refuse a cache write and damage a saved copy before and after the next activation. Require the exact complete route or recovery before boot.
4. **Pages and release.** Rehearse normal, forced and spokes-only updates with the real updater in a disposable tree. Check previously visited links, first-use styles in A and warm styles in B. Measure deployed bytes on both paths, archive bytes and repository growth separately from browser storage. Verify a real host cutover before claiming deployment.

[The integration owner](https://github.com/neomjs/neo/issues/25139) keeps these checks open across releases. This decision authorizes neither a deployment nor an early eviction.
