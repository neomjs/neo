globalThis.Neo ??= {};

// Engine singletons (`vdom/Helper`, `main/DeltaUpdates`, `worker/Manager`) cache `const NeoConfig = Neo.config`
// at module evaluation time. Lock `Neo.config` to one object identity across the worker lifetime so specs
// mutate in place (`setup({neoConfig})` / `Object.assign`) rather than detaching cached references;
// self-assignment (`Neo.config = Neo.config || {}` in `src/DefaultConfig.mjs`) remains a no-op.
const canonicalNeoConfig = Object.assign(globalThis.Neo.config || {}, {
    environment : 'development',
    unitTestMode: true
});

/**
 * Installs a reference-locking accessor for `Neo.config` on the active `Neo` namespace (`src/Neo.mjs`
 * re-creates `globalThis.Neo` via `Object.assign`, so `setup()` re-applies the accessor after import).
 * @param {Object} [neoNamespace=globalThis.Neo]
 */
function lockNeoConfigIdentity(neoNamespace = globalThis.Neo) {
    if (!neoNamespace || Object.getOwnPropertyDescriptor(neoNamespace, 'config')?.set) {
        return
    }

    if (neoNamespace.config && neoNamespace.config !== canonicalNeoConfig) {
        Object.assign(canonicalNeoConfig, neoNamespace.config)
    }

    Object.defineProperty(neoNamespace, 'config', {
        configurable: true,
        enumerable  : true,
        get() {
            return canonicalNeoConfig
        },
        set(value) {
            if (value !== canonicalNeoConfig) {
                throw new TypeError(
                    'test/playwright/setup.mjs: mutate Neo.config in place or via setup({neoConfig}); ' +
                    'reassigning Neo.config detaches cached engine references (e.g. VdomHelper).'
                )
            }
        }
    })
}

lockNeoConfigIdentity();

// Node has no media queries. Main-thread classes that only listen to one get a silent one; a spec that needs more brings its own.
globalThis.matchMedia ??= () => new EventTarget();

globalThis.DOMRect = class DOMRect {
    constructor(x, y, width, height) {
        this.x = x || 0;
        this.y = y || 0;
        this.width = width || 0;
        this.height = height || 0;
    }
    get left() {
        return this.x;
    }
    get top() {
        return this.y;
    }
    get right() {
        return this.x + this.width;
    }
    get bottom() {
        return this.y + this.height;
    }
    static fromRect(other) {
        return new DOMRect(other.x, other.y, other.width, other.height);
    }
};

// This file sets up the Node.js global scope to run Neo.mjs
// VDOM unit tests without a browser or jsdom.

/**
 * The pre-override values of the LAST `setup()` call's `neoConfig` keys — restored on the next
 * call so one spec file's overrides never leak into a later file in the same worker process.
 * `undefined` records a key that did not exist (restored via delete).
 * @type {Object|null}
 */
let priorNeoConfigOverrides = null;

/**
 * Configures the single-threaded Playwright unit-test runtime with the minimal
 * Neo globals required by App Worker and VDom Worker classes.
 * @param {Object} options={}
 * @param {Object} options.appConfig={} App facade overrides.
 * @param {Boolean} options.mockLocalStorage=true True installs minimal `Neo.main.addon.LocalStorage` methods.
 * @param {Boolean} options.mockMain=true True installs a minimal `Neo.Main.setRoute()` method.
 * @param {Object} options.neoConfig={} Neo.config overrides.
 */
// The worker mock lives at module top level, not inside `setup()`: a spec's static imports are hoisted
// and evaluate before its `setup()` call runs, and an engine module that constructs a singleton at
// import — `manager/Window` registers `Neo.currentWorker.on(...)` in its constructor — needs the
// worker to exist by then. This file is every spec's first import, so its top level is the one place
// that runs before any engine module. `??=` keeps a spec's own later assignment authoritative.
Neo.currentWorker ??= {
    getAddon: async () => ({
        register  : () => {},
        setConfigs: async () => {},
        show      : async () => true,
        unregister: () => {}
    }),
    // Every window is visible until a spec says otherwise
    hiddenTick      : {isHidden: () => false},
    // What each window's body last received from a viewport (`worker.App#bodyThemes`)
    bodyThemes      : new Map(),
    // Every window paints every theme until a spec holds its loads (`util/heldThemeLoads.mjs`)
    canPaintTheme   : () => true,
    // A window admits its listed themes: nothing loads one at runtime
    getWindowThemes : windowId => (Neo.windowConfigs?.[windowId] || Neo.config).themes || [],
    insertThemeFiles: () => {},
    isDeparture     : () => false,
    isSharedWorker  : false,
    loadThemeFiles  : async () => {},
    on              : () => {},
    // An Application announces itself to its worker; a spec may create a real one
    registerApp   : () => {},
    un            : () => {},
    promiseMessage: async (dest, msg) => {
        if (msg?.action === 'readDom') {
            if (msg.attributes?.includes('offsetHeight')) {
                 return { attributes: { offsetHeight: 600, offsetWidth: 800 } };
            }
            if (msg.functions?.[0]?.returnFnName === 'transform') {
                 return { functions: { transform: 'matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)' } };
            }
            // Fallback for general bounding client rect reads
            return {
                attributes: {},
                functions : {},
                rects     : [{width: 1000, height: 1000, x: 0, y: 0}]
            };
        }
        return {};
    },
    sendMessage     : () => {},
    // One healthy canvas group: the canvas worker is ready at once
    whenCanvasReady : async () => {}
};

export function setup(options = {}) {
    lockNeoConfigIdentity();

    const {
        appConfig        = {},
        mockLocalStorage = true,
        mockMain         = true,
        neoConfig        = {}
    } = options;

    const defaultNeoConfig = {
        environment : 'development',
        unitTestMode: true,
        windowId    : 1
    };

    // Cross-file isolation in the single shared worker: restore whatever the PREVIOUS spec file's
    // `neoConfig` overrides replaced BEFORE applying this file's. Without this, a non-default key
    // (e.g. `useDomApiRenderer: true`) set by one file leaks into every later file in the process —
    // order-dependent bleed the victims cannot defend against, since `Object.assign` below only
    // re-asserts the three default keys.
    if (priorNeoConfigOverrides) {
        Object.entries(priorNeoConfigOverrides).forEach(([key, value]) => {
            if (value === undefined) {
                delete Neo.config[key]
            } else {
                Neo.config[key] = value
            }
        })
    }

    // A window's last body publication outlives the viewport that made it, as the body's class does
    // (`worker.App#bodyThemes`): each file starts on a body nothing has published to
    Neo.currentWorker.bodyThemes?.clear();

    priorNeoConfigOverrides = {};
    Object.keys(neoConfig).forEach(key => {
        priorNeoConfigOverrides[key] = Neo.config[key]
    });

    Object.assign(Neo.config, defaultNeoConfig);
    Object.assign(Neo.config, neoConfig);

    // An app is observable: components subscribe to its events, like `visibilitychange`
    const defaultAppConfig = {
        fire             : () => {},
        isMounted        : () => true,
        on               : () => {},
        un               : () => {},
        vnodeInitialising: false
    };

    // The facade names the window it is registered under, as `Application#construct` does
    const windowId       = appConfig.windowId || 1,
          finalAppConfig = {...defaultAppConfig, windowId, ...appConfig};

    Neo.apps ??= {};
    Neo.apps[windowId] = finalAppConfig;
    Neo.appsByName = {[finalAppConfig.name]: [finalAppConfig]};

    // Standardized Global Mocks to prevent cross-contamination in Playwright worker reuse
    Neo.applyDeltas ??= async () => {};

    if (mockMain) {
        Neo.ns('Neo.Main', true).setRoute ??= () => {};
    }

    // Filled in per LEAF rather than as one `Neo.main ??= {...}`. A spec which imports anything from
    // `src/main/` registers `Neo.main` at class-setup time, before this runs — a whole-namespace
    // `??=` then finds it non-null and skips, leaving `Neo.main.addon` undefined and crashing the
    // Stylesheet default below.
    //
    // The same reasoning applies one level down, and guarding only the outer branch would rebuild
    // the bug where it is harder to see: an import that registers a single addon makes
    // `Neo.main.addon` non-null, and a container-level `??=` would then suppress every sibling
    // default. Each leaf carries its own guard, so partial occupancy fills the gaps instead of
    // vetoing them — while the "never clobber what a spec already installed" intent survives.
    Neo.main       ??= {};
    Neo.main.addon ??= {};

    Neo.main.addon.DragDrop  ??= {};
    Neo.main.addon.Navigator ??= {
        subscribe  : () => {},
        unsubscribe: () => {},
        navigateTo : () => {}
    };
    Neo.main.addon.ResizeObserver ??= {
        register  : () => {},
        unregister: () => {}
    };

    const domAccess = Neo.main.DomAccess ??= {};

    domAccess.focus                 ??= async () => {};
    domAccess.getBoundingClientRect ??= async ({id}) => {
        const rect = {width: 1000, height: 1000, x: 0, y: 0};
        if (Array.isArray(id)) {
            return id.map(() => rect);
        }
        return rect;
    };
    // The single-thread simulation has no transforms, so the layout box equals the
    // visual box: the transform-immune variant mirrors getBoundingClientRect here.
    domAccess.getLayoutRect ??= async ({id}) => {
        const rect = {width: 1000, height: 1000, x: 0, y: 0};
        if (Array.isArray(id)) {
            return id.map(() => rect);
        }
        return rect;
    };
    // Blink's measured cap. A spec that pages a grid's rows sets a lower one on the grid's view.
    domAccess.getMaxScrollHeight ??= async () => 33554428;
    domAccess.scrollBy           ??= async () => {};
    domAccess.scrollIntoView     ??= async () => {};
    domAccess.scrollTo           ??= async () => {};
    domAccess.setStyle           ??= async ({id}) => ({id});
    domAccess.waitForNextFrame   ??= async () => true;

    // Production's App Worker always exposes the remote methods of `Neo.main.DomEvents`
    // (`src/main/DomEvents.mjs#remote.app`). Filled per method so a pre-installed spy keeps
    // its recorders while every sibling remote still exists across worker reuse.
    const domEvents = Neo.main.DomEvents ??= {};

    domEvents.addDomListener                ??= async () => {};
    domEvents.registerDisabledInputChars    ??= async () => {};
    domEvents.registerPreventDefaultKeys    ??= async () => {};
    domEvents.registerPreventDefaultTargets ??= async () => {};
    domEvents.unregisterDisabledInputChars  ??= async () => {};
    domEvents.unregisterPreventDefaultKeys  ??= async () => {};

    // Production's App Worker always exposes the Stylesheet addon. Component-composition unit
    // specs need only its side-effect boundary (animated lists insert/delete owner-scoped rules),
    // while plugin-specific suites replace these no-ops with recording witnesses.
    Neo.main.addon.Stylesheet ??= {
        deleteCssRules: () => {},
        insertCssRules: () => {}
    };

    if (mockLocalStorage) {
        const localStorage = Neo.ns('Neo.main.addon.LocalStorage', true);

        localStorage.createLocalStorageItem  ??= async () => {};
        localStorage.destroyLocalStorageItem ??= async () => {};
        localStorage.readLocalStorageItem    ??= async ({key} = {}) => ({
            key,
            value: Array.isArray(key) ? Object.fromEntries(key.map(item => [item, null])) : null
        });
        localStorage.updateLocalStorageItem  ??= async () => {};
    }

    // Per member: a `Neo.worker.*` class a spec imports statically registers the namespace before this runs
    Neo.worker         ??= {};
    Neo.worker.App     ??= {promiseMessage: async () => {}};
    Neo.worker.Manager ??= {startWorker: async () => {}};
}
