const Neo = globalThis.Neo || {};

Neo.config = Neo.config || {};

/**
 * Config object of the Engine, which gets passed to all workers
 * You can change the configs, e.g. inside the index.html of your app
 * @memberOf module:Neo
 * @name config
 * @type Object
 */
const DefaultConfig = {
    /**
     * Shows the person at the screen who acts on the app through the Neural Link: a light in the agent's own color on what
     * it changes, with its name ({@link Neo.ai.AgentLight}). `true` takes both from the agent's id. An object does the same
     * and sets a name or a color for the ids it lists:
     * `{'neo-opus-ada': {color: '#efb146', name: 'Ada'}}`.
     * @default false
     * @memberOf! module:Neo
     * @name config.agentLights
     * @type Boolean|Object
     */
    agentLights: false,
    /**
     * true will apply 'neo-body' to the document.body classList
     * @default true
     * @memberOf! module:Neo
     * @name config.applyBodyCls
     * @type Boolean
     */
    applyBodyCls: true,
    /**
     * true will apply 'position: fixed' to the html tag itself
     * See: https://github.com/neomjs/neo/issues/6429
     * @default true
     * @memberOf! module:Neo
     * @name config.applyFixedPositionToHtmlTag
     * @type Boolean
     */
    applyFixedPositionToHtmlTag: true,
    /**
     * Path to your app.mjs file. You can create multiple apps there if needed.
     * @default null
     * @memberOf! module:Neo
     * @name config.appPath
     * @type String|null
     */
    appPath: null,
    /**
     * Path to the neo.mjs directory
     * @default './'
     * @memberOf! module:Neo
     * @name config.basePath
     * @type String
     */
    basePath: './',
    /**
     * The build run the app's files come from. The build writes it into each app's `neo-config.json`, which loads
     * network-first. Development mode builds nothing and keeps `null`. `Neo.main.addon.ServiceWorker` registers the
     * service worker under it, so a redeploy that keeps its version still replaces the previous build's cache.
     * @default null
     * @memberOf! module:Neo
     * @name config.buildId
     * @type String|null
     */
    buildId: null,
    /**
     * Pass a token in case you are using the CesiumJS main thread addon
     * See: https://github.com/neomjs/neo/blob/dev/src/main/addon/CesiumJS.mjs
     * @default undefined
     * @memberOf! module:Neo
     * @name config.cesiumJsToken
     * @type String|null
     */

    /**
     * The app's own configured theme order captured by the App worker (`Neo.worker.App#resolveWindowThemes`) before
     * any `themeCatalog` expansion widens `themes`, so OS preference and defaults still read only the app's own list.
     * @default null
     * @memberOf! module:Neo
     * @name config.configuredThemes
     * @type String[]|null
     */
    configuredThemes: null,
    /**
     * Set this config to false to disable the component logging using Ctrl-Right-Click
     * @default true
     * @memberOf! module:Neo
     * @name config.enableComponentLogger
     * @type Boolean
     */
    enableComponentLogger: true,
    /**
     * Set this config to true to enable util.Logger (Neo.log()) based logs in production
     * @default false
     * @memberOf! module:Neo
     * @name config.enableLogsInProduction
     * @type Boolean
     */
    enableLogsInProduction: false,
    /**
     * The current environment. Valid values: 'development', 'dist/development', 'dist/production'
     * This config will get auto-generated
     * @default 'dist/production'
     * @memberOf! module:Neo
     * @name config.environment
     * @type String
     */
    environment: 'dist/production',
    /**
     * In case you are using the GoogleMaps main thread addon, you can pass the API key here.
     * @default undefined
     * @memberOf! module:Neo
     * @name config.googleMapsApiKey
     * @type String
     */

    /**
     * In case you are using the GoogleAnalytics main thread addon or useGoogleAnalytics: true,
     * you can change the gtag id here. Required for the online examples (gh pages)
     * @default undefined
     * @memberOf! module:Neo
     * @name config.gtagId
     * @type String
     */

    /**
     * Flag for running on https://neomjs.github.io/pages/
     * => to use local images paths instead of raw.githubusercontent.com
     * @default false
     * @memberOf! module:Neo
     * @name config.isGitHubPages
     * @type Boolean
     */
    isGitHubPages: false,
    /**
     * Flag for running Neo.mjs inside the middleware Node.js process.
     * @default false
     * @memberOf! module:Neo
     * @name config.isMiddleware
     * @type Boolean
     */
    isMiddleware: false,
    /**
     * delay in ms for the worker.Manager:loadApplication() call
     * @default 20
     * @memberOf! module:Neo
     * @name config.loadApplicationDelay
     * @type Number
     */
    loadApplicationDelay: 20,
    /**
     * Used by Intl.DateTimeFormat, for details take a look at:
     * https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DateTimeFormat
     * @default 'default'
     * @memberOf! module:Neo
     * @name config.locale
     * @type String
     */
    locale: 'default',
    /**
     * true will log the delta updates inside the main thread(s) as well as the requestAnimation frames
     * @default false
     * @memberOf! module:Neo
     * @name config.logDeltaUpdates
     * @type Boolean
     */
    logDeltaUpdates: false,
    /**
     * true will track VDom delta batches in a per-window cross-batch live-id ledger
     * (the coherence registry) in the main thread, logging cross-batch coherence findings
     * (insert-on-live-id, retired-id targets, rename collisions) for measurement.
     * Observe-mode only: findings never reject a batch.
     * @default false
     * @memberOf! module:Neo
     * @name config.useDeltaCoherenceRegistry
     * @type Boolean
     */
    useDeltaCoherenceRegistry: false,
    /**
     * true will validate VDom delta batches in the main thread before applying them.
     * Guard-grade findings reject the whole batch before the first DOM mutation; candidate
     * structural findings are logged for measurement only.
     * @default false
     * @memberOf! module:Neo
     * @name config.useDeltaGrammarGuards
     * @type Boolean
     */
    useDeltaGrammarGuards: false,
    /**
     * true will log console warnings, in case a component tries to update() while a parent update is running.
     * A parent update results in a short delay, so you might want to resolve these collisions.
     * @default false
     * @memberOf! module:Neo
     * @name config.logVdomUpdateCollisions
     * @type Boolean
     */
    logVdomUpdateCollisions: false,
    /**
     * Add addons for the main thread
     * ./src/main/addon/ contains the addons that come with the Engine.
     * You can also create your own addons within your workspace scope. Make sure to put them inside 'src/main/addon/'
     * and prefix them with 'WS/' inside your neo-config.json file.
     * Example: ['DragDrop', 'Stylesheet', 'WS/MyAddon']
     * @default ['DragDrop', 'Navigator', 'Stylesheet']
     * @memberOf! module:Neo
     * @name config.mainThreadAddons
     * @type String[]
     */
    mainThreadAddons: ['DragDrop', 'Navigator', 'Stylesheet'],
    /**
     * The URL for the Neural Link WebSocket connection.
     * @default 'ws://127.0.0.1:8081'
     * @memberOf! module:Neo
     * @name config.neuralLinkUrl
     * @type String
     */

    /**
     * This config is auto-detected inside `Neo.Main.mjs` based on the user's system preference
     * using `window.matchMedia('(prefers-color-scheme: dark)')`. It defaults to `false` and
     * is updated before the App Worker is initialized, allowing apps to default to the
     * correct theme mode on startup.
     * @default false
     * @memberOf! module:Neo
     * @name config.prefersDarkTheme
     * @type Boolean
     */
    prefersDarkTheme: false,
    /**
     * The user's `prefers-reduced-motion: reduce`, detected by the main thread and kept current: a change of the
     * system preference reaches every worker. A worker that steps a motion itself reads it before and during the move.
     * @default false
     * @memberOf! module:Neo
     * @name config.prefersReducedMotion
     * @type Boolean
     */
    prefersReducedMotion: false,
    /**
     * Pass the URL of a JSON-file, which contains the services and methods from your backend,
     * which you want to expose to the client.
     * See: https://github.com/neomjs/neo/projects/32
     * @default null
     * @memberOf! module:Neo
     * @name config.remotesApiUrl
     * @type String|null
     */
    remotesApiUrl: null,
    /**
     * You can visually show the amount of delta updates per second using this config.
     * It expects a dom node with the id "neo-delta-updates" as the rendering target.
     * @default false
     * @memberOf! module:Neo
     * @name config.renderCountDeltas
     * @type Boolean
     */
    renderCountDeltas: false,
    /**
     * The path in front of every `'pathname'` route, without a trailing slash: with `'/docs'`, the route
     * `/learn/Intro` is the URL `/docs/learn/Intro`. When omitted in `'pathname'` mode, `DomEvents` adopts the
     * document `<base href>` path if `location.pathname` is mounted under it; explicit `''` forces root mounting.
     * Ignored in `'hash'` mode.
     * @default ''
     * @memberOf! module:Neo
     * @name config.routerBasePath
     * @type String
     */
    routerBasePath: '',
    /**
     * Path prefixes or regular-expression strings (starting with `'^'`) excluded from client-side link interception
     * when `Neo.config.routerMode === 'pathname'`. Matched against the path after `Neo.config.routerBasePath` so
     * standalone apps, static asset trees, or server-rendered endpoints under the same origin keep native browser
     * navigation. An entry starting with `'!'` names routes instead: a path which matches the rest of it belongs to the
     * router, whatever the other entries or a file extension say (`'!^/docs/Neo\\.'` inside an ignored `/docs/`).
     * Ignored in `'hash'` mode.
     * @default []
     * @memberOf! module:Neo
     * @name config.routerIgnorePaths
     * @type String[]
     */
    routerIgnorePaths: [],
    /**
     * Where a window keeps its route. `'hash'` uses `location.hash`. `'pathname'` uses the path after `routerBasePath`
     * and moves it with the History API, so a route is a clean URL. The server then has to answer every route path
     * with the app, and routes have to be paths (`/learn/Intro`). The App worker receives the same `hashChange`
     * message in both modes.
     * @default 'hash'
     * @memberOf! module:Neo
     * @name config.routerMode
     * @type String
     */
    routerMode: 'hash',
    /**
     * The theme the window paints first. An app may configure an explicit value; otherwise the App worker resolves it
     * (`Neo.worker.App#resolveWindowThemes`) in precedence order: `?theme=`, `storedTheme` (read under
     * `themeStorageKey`), configured `startTheme`, OS color scheme, and the first of `themes`
     * (`Neo.util.Theme#resolveStartTheme`).
     * @default null
     * @memberOf! module:Neo
     * @name config.startTheme
     * @type String|null
     */
    startTheme: null,
    /**
     * Raw theme class value read synchronously on Main by `Neo.worker.Manager#detectFeatures()` from `localStorage`
     * under `themeStorageKey`, forwarded so the App worker resolves `startTheme` without theme logic on Main.
     * @default null
     * @memberOf! module:Neo
     * @name config.storedTheme
     * @type String|null
     */
    storedTheme: null,
    /**
     * When true, the App worker (`Neo.worker.App#resolveWindowThemes`) widens `themes` with every registered theme
     * from `resources/theme-map.json` while keeping the app's original order in `configuredThemes`.
     * @default false
     * @memberOf! module:Neo
     * @name config.themeCatalog
     * @type Boolean
     */
    themeCatalog: false,
    /**
     * The themes an app offers, in order. The first paints first unless `startTheme` names another.
     * @default ['neo-theme-light','neo-theme-dark','neo-theme-neo-light']
     * @memberOf! module:Neo
     * @name config.themes
     * @type String[]
     */
    themes: ['neo-theme-light', 'neo-theme-dark', 'neo-theme-neo-light'],
    /**
     * The `localStorage` key under which an app keeps its user's theme choice. `Neo.worker.Manager#detectFeatures()`
     * forwards its raw value as `storedTheme`, and the App worker resolves `startTheme` from it. Unset, no stored
     * choice applies.
     * @default null
     * @memberOf! module:Neo
     * @name config.themeStorageKey
     * @type String|null
     */
    themeStorageKey: null,
    /**
     * Flag for standalone Siesta module tests => prevent registerRemote worker messages
     * @default false
     * @memberOf! module:Neo
     * @name config.unitTestMode
     * @type Boolean
     */
    unitTestMode: false,
    /**
     * When unitTestMode is true, this flag can be enabled to allow VDOM-related
     * operations like initVnode() and update() to proceed. This is useful for integration-style
     * tests that need to verify component lifecycle and DOM output.
     * @default false
     * @memberOf! module:Neo
     * @name config.allowVdomUpdatesInTests
     * @type Boolean
     */
    allowVdomUpdatesInTests: false,
    /**
     * Test-only, like `allowVdomUpdatesInTests`: loads the Neural Link client's registry without its transport, so a
     * test harness drives the API through `Neo.ai.Client#handleTestRequest`. `useAiClient` is not consulted.
     * @default false
     * @memberOf! module:Neo
     * @name config.allowAiClientInTests
     * @type Boolean
     */
    allowAiClientInTests: false,
    /**
     * Set this to true to establish a WebSocket connection to the Neural Link MCP Server.
     * This enables bidirectional communication between the App Worker and external AI Agents.
     *
     * You can also use a string or array of strings to specify the target environment(s).
     * Example: 'development' or ['development', 'dist/production']
     * @default false
     * @memberOf! module:Neo
     * @name config.useAiClient
     * @type Boolean|String|String[]
     */
    useAiClient: false,
    /**
     * Experimental flag if an offscreen canvas worker should get created.
     * @default false
     * @memberOf! module:Neo
     * @name config.useCanvasWorker
     * @type Boolean
     */
    useCanvasWorker: false,
    /**
     * Set this to true in case your app has a canvas.mjs entry point.
     * Only relevant if useCanvasWorker is set to true.
     * @default false
     * @memberOf! module:Neo
     * @name config.useCanvasWorkerStartingPoint
     * @type Boolean
     */
    useCanvasWorkerStartingPoint: false,
    /**
     * `true` will enable the advanced, secure, and performant direct DOM API rendering strategy (recommended).
     * In this mode, `Neo.vdom.Helper` will create and send structured VNode object graphs to the Main Thread.
     * `Neo.main.DeltaUpdates` will then use `Neo.main.render.DomApiRenderer` to directly manipulate the DOM.
     * Crucially, `Neo.main.render.DomApiRenderer` builds new **DOM subtrees** (from the received VNode object graphs)
     * as detached DocumentFragments or elements, entirely outside the live DOM tree.
     * These fully constructed fragments are then inserted into the live document in a **single, atomic operation**.
     * This approach inherently minimizes costly browser reflows/repaints, drastically reduces Cross-Site Scripting (XSS) risks,
     * and optimizes for surgical, atomic DOM updates for unparalleled performance.
     *
     * `false` will enable the legacy string-based rendering strategy.
     * In this mode, `Neo.vdom.Helper` will generate complete HTML strings (`outerHTML`) for VNode subtrees.
     * `Neo.main.DeltaUpdates` will then use `Neo.main.render.StringBasedRenderer` to insert these
     * strings into the DOM using methods like `parentNode.insertAdjacentHTML()`.
     * While performant for large insertions, this mode is generally less secure due to potential XSS vectors
     * and relies on browser HTML parsing, which can be less efficient for granular updates.
     *
     * This configuration affects both the initial painting of your applications and the creation
     * of new component trees at runtime.
     * @default true
     * @memberOf! module:Neo
     * @name config.useDomApiRenderer
     * @type Boolean
     */
    useDomApiRenderer: true,
    /**
     * Flag if vdom ids should get mapped into DOM element ids.
     * false will convert them into a "data-neo-id" attribute.
     * @default true
     * @memberOf! module:Neo
     * @name config.useDomIds
     * @type Boolean
     */
    useDomIds: true,
    /**
     * True will automatically include the stylesheet
     * @default true
     * @memberOf! module:Neo
     * @name config.useFontAwesome
     * @type Boolean
     */
    useFontAwesome: true,
    /**
     * Intended for the online examples where we need an easy way to add GA to every generated app
     * @default false
     * @memberOf! module:Neo
     * @name config.useGoogleAnalytics
     * @type Boolean
     */
    useGoogleAnalytics: false,
    /**
     * True will add the ServiceWorker main thread addon to support caching of assets (PWA)
     * See: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
     *
     * You can also use a string to specify the target environment => 'dist/production'.
     * Using 'dist/production' will also use the service worker for 'dist/esm'
     * @default false
     * @memberOf! module:Neo
     * @name config.useServiceWorker
     * @type Boolean|String
     */
    useServiceWorker: false,
    /**
     * Creates App, Data & VDom as SharedWorkers.
     * Set this one to true in case you want to connect multiple main threads.
     * @default false
     * @memberOf! module:Neo
     * @name config.useSharedWorkers
     * @type Boolean
     */
    useSharedWorkers: false,
    /**
     * True will generate a new task worker, which can get filled with own expensive remote methods
     * @default false
     * @memberOf! module:Neo
     * @name config.useTaskWorker
     * @type Boolean
     */
    useTaskWorker: false,
    /**
     * Per ADR 0043 [not-ticket-ref: accepted decision record required by config contract]
     * (`learn/agentos/decisions/0043-vdom-diff-placement.md`), `false` runs `Neo.vdom.Helper` inside the
     * App worker and starts no VDom worker. Set `useVdomWorker: true` in `neo-config.json` to opt back into the
     * separate VDom worker, a supported option for workloads that benefit from offloading the diff.
     * @default false
     * @memberOf! module:Neo
     * @name config.useVdomWorker
     * @type Boolean
     */
    useVdomWorker: false,
    /**
     * buildScripts/injectPackageVersion.mjs will update this value
     * @default '14.3.0'
     * @memberOf! module:Neo
     * @name config.version
     * @type String
     */
    version: '14.3.0',
    /**
     * Opt this document into scoped browser tools on `document.modelContext` with `'read'` or `'write'`.
     * Writes also require the application's webMcp declaration and actionGrants.
     * Other values and unsupported browsers load no addon.
     * The browser entry does not require the independent Neural Link socket (`useAiClient`).
     * @default false
     * @memberOf! module:Neo
     * @name config.webMcp
     * @type {Boolean|String}
     */
    webMcp: false
};

Object.assign(DefaultConfig, {
    /**
     * Path to the top level neo.mjs resources folder
     * @default Neo.config.basePath + 'resources/'
     * @memberOf! module:Neo
     * @name config.resourcesPath
     * @type String
     */
    resourcesPath: `${Neo.config.basePath || DefaultConfig.basePath}resources/`,
    /**
     * The default base URL for web worker entry points (App, Data, Vdom)
     * @default Neo.config.basePath + 'src/worker/'
     * @memberOf! module:Neo
     * @name config.workerBasePath
     * @type String
     */
    workerBasePath: `${Neo.config.basePath || DefaultConfig.basePath}src/worker/`,
    /**
     * Development-only worker generation token. A browser keys a SharedWorker by its script URL, and a built mode
     * separates worker generations through its `buildId`, which the dev (source) mode has none of: an edited module is
     * served by the dev server while a shared worker another tab keeps alive still runs the earlier code.
     * Rotate this value in the app's `neo-config.json` and reload one window to start a fresh worker generation for
     * that window; a built mode ignores it, because its worker URL stays keyed by `buildId`.
     * @default null
     * @memberOf! module:Neo
     * @name config.workerGeneration
     * @type String|null
     */
    workerGeneration: null,
});

export default DefaultConfig;
