import Neo                                                                       from '../Neo.mjs';
import Base                                                                      from './Base.mjs';
import CanvasGroups                                                              from './CanvasGroups.mjs';
import HiddenTick                                                                from './HiddenTick.mjs';
import Message                                                                   from './Message.mjs';
import Application                                                               from '../controller/Application.mjs';
import InstanceManager                                                           from '../manager/Instance.mjs';
import DomEventManager                                                           from '../manager/DomEvent.mjs';
import FocusManager                                                              from '../manager/Focus.mjs';
import HashHistory                                                               from '../util/HashHistory.mjs';
import {expandThemeCatalog, getStartTheme, getThemeNamespace, resolveStartTheme} from '../util/Theme.mjs';
import {generateUUID}                                                            from '../util/UUID.mjs';

// A terminated worker or closed channel need not deliver either leg or an error event.
const vdomReplyTimeout = 30_000;

/**
 * @summary The App worker contains most parts of the engine as well as all apps which get created.
 * @class Neo.worker.App
 * @extends Neo.worker.Base
 * @singleton
 */
class App extends Base {
    static config = {
        /**
         * @member {String} className='Neo.worker.App'
         * @protected
         */
        className: 'Neo.worker.App',
        /**
         * @member {Number} countLoadingThemeFiles_=0
         * @reactive
         */
        countLoadingThemeFiles_: 0,
        /**
         * Using the shared UUID helper to keep worker identifiers available on insecure HTTP origins.
         * This is especially important for the neural link, where multiple App workers can connect.
         * @member {String} id=generateUUID()
         * @protected
         * @reactive
         */
        id: generateUUID(),
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            main: [
                'createNeoInstance',
                'destroyNeoInstance',
                'fireEvent',
                'getConfigs',
                'getWorkerId',
                'loadModule',
                'moveComponent',
                'setConfigs',
                'setGlobalConfig' // points to worker.Base: setGlobalConfig()
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @member {Object} rpcStreamCallbacks={}
     * @protected
     */
    rpcStreamCallbacks = {}
    /**
     * The themes each window loaded at runtime beside its listed `themes`, pending or loaded
     * (`windowId → Set<theme>`). A class that mounts requests these too, see {@link #getWindowThemes}.
     * @member {Map.<String, Set.<String>>} runtimeThemes
     * @protected
     */
    runtimeThemes = new Map()
    /**
     * The theme each window's body last received (`windowId → theme`), written by
     * `container.Viewport#syncBodyTheme`. It is the window's, not an app's: any of the window's apps may publish,
     * and a component whose chain ends under the body paints the latest (`component.Base#getTheme`).
     * @member {Map.<String, String|null>} bodyThemes
     * @protected
     */
    bodyThemes = new Map()
    /**
     * We are storing the params of insertThemeFiles() calls here, in case the method does get triggered
     * before the json theme structure got loaded.
     * @member {Array[]} themeFilesCache=[]
     * @protected
     */
    themeFilesCache = []
    /**
     * The worker's one fetch of the theme map: it settles once {@link #createThemeMap} ran, or rejects with the fetch.
     * A theme load started before the map arrived awaits it.
     * @member {Promise<void>|null} themeMapRequest=null
     * @protected
     */
    themeMapRequest = null
    /**
     * Resolved URL of the worker's `resources/theme-map.json` fetch, kept for load-failure diagnostics.
     * @member {String|null} themeMapUrl=null
     * @protected
     */
    themeMapUrl = null
    /**
     * The theme sheets each window holds: `windowId → mapClassName → folder → entry`. `mapClassName` is a registered
     * class's theme-map key, `appThemeFolder` included, and an entry is `{state: 'pending', holdsMounts, promise}` (one
     * request, which concurrent loads join, and whether what needs the class waits for it) or `{state: 'loaded'}`. A
     * rejected request leaves no entry, so the next load of its theme requests it again.
     * @member {Map.<String, Map.<String, Map.<String, Object>>>} themeRegistry
     * @protected
     */
    themeRegistry = new Map()
    /**
     * @member {Promise|null} vdomHelperPromise=null
     * @protected
     */
    vdomHelperPromise = null
    /**
     * @member {WeakMap} webMcpOpenings Pending browser openings by document config, canceled on a cold page exit.
     * @protected
     */
    webMcpOpenings = new WeakMap()
    /**
     * @member {String} workerId='app'
     * @protected
     */
    workerId = 'app'

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Neo.apps       ??= {};
        Neo.appsByName ??= {};

        // convenience shortcuts
        Neo.applyDeltas    = me.applyDeltas   .bind(me);
        Neo.setCssVariable = me.setCssVariable.bind(me);

        me.canvasGroups = Neo.create(CanvasGroups, {isDeparted: windowId => me.isWindowDeparted(windowId)});
        me.hiddenTick   = Neo.create(HiddenTick,   {worker: me})
    }

    /**
     * Triggered after the countLoadingThemeFiles config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetCountLoadingThemeFiles(value, oldValue) {
        value < oldValue && this.fire('themeFilesArrived');
        value === 0 && oldValue !== undefined && this.fire('themeFilesLoaded')
    }

    /**
     * @summary Sends DOM deltas and optional component update metadata to a target window's Main thread.
     * @param {Number|String} windowId
     * @param {Object|Object[]} deltas
     * @param {Object} [meta]
     * @returns {Promise<*>}
     */
    applyDeltas(windowId, deltas, meta) {
        if (!Array.isArray(deltas)) {
            deltas = [deltas]
        }

        let message = {action: 'updateVdom', deltas};

        if (meta) {
            message.meta = meta
        }

        return this.promiseMessage(windowId, message)
    }

    /**
     * @summary Addresses a reply like the base, and to the canvas group whose channel carried the request: a canvas
     * worker's own requests name no window, so only their channel tells the groups apart.
     * @param {Object} source The request
     * @param {Object} target The reply options
     */
    assignPort(source, target) {
        super.assignPort(source, target);

        if (source?.canvasGroup) {
            target.canvasGroup = source.canvasGroup
        }
    }

    /**
     * @summary Whether theme sheets which one of these components needs are still on their way to a window: those of its
     * class, its parents and `additionalThemeFiles`, and the same for each part it holds
     * ({@link Neo.component.Abstract#getThemedParts}). Nothing appears before the sheets of `Neo.Global`.
     * @param {String}                    windowId
     * @param {Neo.component.Abstract[]} components
     * @returns {Boolean}
     */
    awaitsThemeFiles(windowId, components) {
        let me        = this,
            checked   = new Set(),
            pending   = new Set(),
            isPending = className => pending.has(me.getThemeMapKey(className)),
            needs     = proto => {
                // What is above the Neo classes, or is none, has no name to look up
                if (!proto?.className || checked.has(proto)) {
                    return false
                }

                checked.add(proto);

                return isPending(proto.className) || Boolean(proto.additionalThemeFiles?.some(isPending)) || needs(proto.__proto__)
            };

        me.themeRegistry.get(windowId)?.forEach((entries, mapClassName) => {
            [...entries.values()].some(entry => entry.holdsMounts) && pending.add(mapClassName)
        });

        return pending.size > 0 && (pending.has('Neo.Global') ||
            components.some(component => component.getThemedParts().some(needs)))
    }

    /**
     * @summary Whether a window can paint a theme now: it admits the theme, and every class it holds has the theme's
     * sheets loaded or requested for its mount. A `theme` config naming a theme that fails this waits for its load
     * (`Neo.component.Base#beforeSetTheme`).
     *
     * A class requests its sheets before its first instance mounts, and no update shows that instance before they are
     * in ({@link #awaitsThemeFiles}). A runtime load holds no paint ({@link #loadThemeFiles}): its theme fails this until
     * its sheets are in. No window paints anything: a component without one holds its theme for the window it gets,
     * whatever the app lists.
     * @param {String|null} windowId
     * @param {String}      theme
     * @returns {Boolean}
     */
    canPaintTheme(windowId, theme) {
        let me = this;

        return windowId != null && me.getWindowThemes(windowId).includes(theme) &&
            [...me.themeRegistry.get(windowId) || []].every(([mapClassName, entries]) =>
                me.getThemeFolders(mapClassName, [theme]).every(folder => {
                    let entry = entries.get(folder);

                    return entry?.state === 'loaded' || entry?.holdsMounts === true
                }))
    }

    /**
     * @summary Closes an orphaned popout window from its own main thread, or shows a plain-text notice if the browser refuses.
     * @param {String} windowId                                 Popout window id
     * @param {String} [text='Main window closed or reloaded.'] Plain-text notice shown when the browser refuses
     * @returns {Promise<void>}
     * @protected
     */
    async closeOrphanedPopout(windowId, text='Main window closed or reloaded.') {
        let closed;

        try {
            closed = await Neo.Main.windowCloseSelf({windowId})
        } catch (error) {
            closed = this.isDeparture(error, windowId)
        }

        if (!closed) {
            let {default: module} = await import('../component/EmptyState.mjs'),
                mainView          = !this.isWindowDeparted(windowId) && Neo.apps[windowId]?.mainView;

            mainView && !mainView.isDestroyed && mainView.add({
                module,
                cls         : ['neo-popout-opener-closed'],
                contentAlign: 'center',
                role        : 'status',
                text,
                ui          : 'plain'
            })
        }
    }

    /**
     * Remote method to use inside main threads for creating neo based class instances.
     * Be aware that you can only pass configs which can get converted into pure JSON.
     *
     * @warning This provides legacy testing support for environments where Neural Link
     * is not available (e.g. React wrappers). For native Neo.mjs E2E testing,
     * use the Neural Link Bridge instead.
     *
     * @example <caption>Mounting a component into the document.body</caption>
     *     Neo.worker.App.createNeoInstance({
     *         ntype        : 'button',
     *         autoInitVnode: true,
     *         autoMount    : true,
     *         text         : 'Hi Nige!'
     *     }).then(result => console.log(result.id))
     *
     * @example <caption>Inserting a component into a container</caption>
     *     Neo.worker.App.createNeoInstance({
     *         ntype      : 'button',
     *         parentId   : 'neo-container-3',
     *         parentIndex: 0,
     *         text       : 'Hi Nige!'
     *     }).then(result => console.log(result.id))
     *
     * @param {Object} config
     * @param {String} [config.importPath] you can lazy load missing classes via this config. dev mode only.
     * @param {String} [config.parentId] passing a parentId will put your instance into a container
     * @param {Number} [config.parentIndex] if a parentId is passed, but no index, neo will use add()
     * @returns {Object}
     */
    async createNeoInstance(config) {
        try {
            if (config.importPath) {
                await import(/* webpackIgnore: true */ config.importPath);
                delete config.importPath
            }

            let appName = Object.values(Neo.apps)[0]?.name, // fallback in case no appName was provided
                Container = Neo.container?.Base,
                index, instance, parent;

            config = {appName, ...config};

            if (config.parentId) {
                parent = Neo.getComponent(config.parentId);

                if (Container && parent && parent instanceof Container) {
                    index = config.parentIndex;

                    delete config.parentId;
                    delete config.parentIndex;

                    if (Neo.isNumber(index)) {
                        instance = parent.insert(index, config)
                    } else {
                        instance = parent.add(config)
                    }
                }
            } else {
                // default parentId='document.body' => we want it to get shown
                config.autoInitVnode = true;
                config.autoMount     = true;

                instance = Neo[config.ntype ? 'ntype' : 'create'](config)
            }

            return {success: true, id: instance.id}
        } catch (error) {
            console.error('Error in createNeoInstance:', error);
            return {success: false, error: {className: error.name, message: error.message, stack: error.stack}}
        }
    }

    /**
     * @summary Stores the theme map, themes the windows that waited for it, and fires `themeMapLoaded`: components
     * built before it arrived re-resolve a theme they map by its declared scheme (`Neo.util.Theme#reapplyOnThemeMap`).
     * @param {Object} data `resources/theme-map.json`: `themes` (class → folders) and `schemes` (class → scheme)
     */
    createThemeMap(data) {
        Neo.ns('Neo.cssMap.fileInfo', true);
        Neo.cssMap.fileInfo = data;

        let me        = this,
            {config}  = Neo,
            themesMap = data.themes || {};

        if (config.useSSR && config.cssMap) {
            Object.assign(Neo.cssMap, config.cssMap);
            delete config.cssMap
        }

        Object.values(Neo.windowConfigs || {}).forEach(windowConfig => {
            windowConfig.themeCatalog && me.resolveWindowThemes(windowConfig, themesMap)
        });

        me.themedWindows.forEach(windowId => {
            me.initWindowThemes(windowId)
        });

        me.resolveThemeFilesCache();
        me.fire('themeMapLoaded', {schemes: data.schemes || {}})
    }

    /**
     * Destroys the instances construct() created
     */
    destroy() {
        let me = this;

        me.canvasGroups?.destroy();
        me.hiddenTick?.destroy();

        super.destroy()
    }

    /**
     * Remote method to use inside main threads for destroying neo based class instances.
     *
     * @warning This provides legacy testing support for environments where Neural Link
     * is not available (e.g. React wrappers). For native Neo.mjs E2E testing,
     * use the Neural Link Bridge instead.
     *
     * @example
     *     Neo.worker.App.destroyNeoInstance('neo-button-3').then(result => console.log(result.success))
     *
     * @param {String} id
     * @returns {Object} returns true, in case the instance was found
     */
    destroyNeoInstance(id) {
        try {
            let instance = Neo.get(id),
                parent;

            if (instance) {
                if (instance.parentId) {
                    parent = Neo.getComponent(instance.parentId);

                    if (parent) {
                        parent.remove(instance);
                        return {success: true}
                    }
                }

                instance.destroy(true, true);
                return {success: true}
            }

            return {success: false, error: {message: `Instance with id ${id} not found`}};
        } catch (error) {
            console.error(`Error in destroyNeoInstance for id: ${id}`, error);
            return {success: false, error: {className: error.name, message: error.message, stack: error.stack}}
        }
    }

    /**
     * Fires a custom event based on core.Observable on any app realm based Neo instance from main
     * @param {Object} data
     * @param {String} data.id
     * @param {String} data.name
     */
    fireEvent(data) {
        let instance = Neo.get(data.id),
            name;

        if (instance) {
            name = data.name;

            delete data.id;
            delete data.name;

            instance.fire(name, data);

            return true
        }

        return false
    }

    /**
     * Only needed for the SharedWorkers context
     * @param {String} eventName
     * @param {Object} data
     */
    fireMainViewsEvent(eventName, data) {
        this.ports.forEach(port => {
            if (port.windowId && Neo.apps[port.windowId]) {
                Neo.apps[port.windowId].mainView.fire(eventName, data)
            }
        })
    }

    /**
     * The import of each main thread addon by window: `{[windowId]: {[name]: Promise<Boolean>}}`
     * @member {Object} windowAddons={}
     * @protected
     */
    windowAddons = {}
    /**
     * Windows whose `Stylesheet` theme map and `Neo.Global` sheets have already been dispatched.
     * @member {Set<String>} initializedThemeWindows
     * @protected
     */
    initializedThemeWindows = new Set()
    /**
     * Windows that have reached `onLoadApplication` and participate in theme loading once `Neo.cssMap` arrives.
     * @member {Set<String>} themedWindows
     * @protected
     */
    themedWindows = new Set()

    /**
     * Created in construct(); synced by onConnect() and onVisibilityChange()
     * @member {Neo.worker.HiddenTick|null} hiddenTick=null
     */
    hiddenTick = null
    /**
     * Created in construct(); routes canvas-bound traffic per window group and gates it on the group's readiness
     * @member {Neo.worker.CanvasGroups|null} canvasGroups=null
     */
    canvasGroups = null

    /**
     * Convenience shortcut to lazy-load main thread addons, in case they are not imported yet. Requests that arrive while
     * an addon loads wait for the same import, so their callers go on in the order they asked.
     * @param {String} name
     * @param {String} windowId
     * @returns {Promise<Neo.main.addon.Base>} The namespace of the addon to use via remote method access
     */
    async getAddon(name, windowId) {
        let addons = this.windowAddons[windowId] ??= {};

        // We must forcefully import the addon on the target window thread if it's the first time
        // this specific window is requesting it via RMA, because the newly spawned windows
        // might not have it loaded in their main.js bundle native configuration.
        addons[name] ??= Neo.Main.importAddon({name, windowId});

        try {
            await addons[name]
        } catch (e) {
            // The next request tries again
            delete addons[name];
            throw e
        }

        return Neo.main?.addon?.[name]
    }

    /**
     * Get configs of any app realm based Neo instance from main
     *
     * @warning This provides legacy testing support for environments where Neural Link
     * is not available (e.g. React wrappers). For native Neo.mjs E2E testing,
     * use the Neural Link Bridge instead.
     *
     * @param {Object} data
     * @param {String} data.id
     * @param {String|String[]} data.keys
     * Returns an array of configs if a keys array was passed.
     * Returns the value of a given config directly, in case no array was passed
     * Returns false, in case no instance got found.
     * @returns {*}
     */
    getConfigs(data) {
        let instance    = Neo.get(data.id),
            {keys}      = data,
            returnArray = [];

        if (instance) {
            if (!Array.isArray(keys)) {
                return instance[keys]
            }

            keys.forEach(key => {
                returnArray.push(instance[key])
            });

            return returnArray
        }

        return false
    }

    /**
     * @summary The folders a class needs for `themes`, in the order Main appends them: `src`, `theme-base`, then each
     * theme's folders, each only where the theme map lists a sheet for the class.
     *
     * No themes need no folders. A blank theme (`themes: ['']`) maps to no folder, so it needs `src` and `theme-base`.
     * @param {String}   mapClassName The class's theme-map key
     * @param {String[]} themes       The themes to load
     * @returns {String[]}
     * @protected
     */
    getThemeFolders(mapClassName, themes) {
        let {fileInfo} = Neo.cssMap,
            available  = Neo.ns(mapClassName, false, fileInfo) || [],
            themeMap   = fileInfo.themes || {};

        if (themes.length < 1) {
            return []
        }

        return [...new Set(['src', 'theme-base', ...themes.flatMap(theme => themeMap[theme] || [])])]
            .filter(folder => available.includes(folder))
    }

    /**
     * @summary The key of a class in the theme map. An app's classes stand below its `appThemeFolder`.
     * @param {String} className
     * @returns {String}
     * @protected
     */
    getThemeMapKey(className) {
        return getThemeNamespace(className, Neo.appsByName[className.split('.')[0]]?.[0]?.appThemeFolder)
    }

    /**
     * @summary Returns a window's theme sheets (`mapClassName → folder → entry`, see {@link #themeRegistry}), creating
     * the map on first use.
     * @param {String} windowId
     * @returns {Map.<String, Map.<String, Object>>}
     * @protected
     */
    getThemeRegistry(windowId) {
        let registry = this.themeRegistry;

        if (!registry.has(windowId)) {
            registry.set(windowId, new Map())
        }

        return registry.get(windowId)
    }

    /**
     * @summary The themes a window admits: the theme it paints first (`Neo.util.Theme#getStartTheme`), those it loaded
     * at runtime, and every listed theme whose folders those already load, such as the other scheme of a pair. A class
     * that mounts requests the sheets of every one of them, so boot loads only the painted theme's folders, and every
     * other listed theme loads on its first use ({@link #loadThemeFiles}). A server-rendered window admits every listed
     * theme: its server delivered their sheets.
     * @param {String} windowId
     * @returns {String[]}
     * @protected
     */
    getWindowThemes(windowId) {
        let config   = Neo.windowConfigs?.[windowId] || Neo.config,
            folders  = Neo.cssMap?.fileInfo?.themes,
            themes   = config.themes || [],
            admitted = new Set([
                ...config.useSSR || !themes.length ? themes : [getStartTheme(config)],
                ...this.runtimeThemes.get(windowId) || []
            ]),
            loaded   = new Set([...admitted].flatMap(theme => folders?.[theme] || []));

        // A theme whose sheets are in already paints at once: admitting it requests nothing new
        folders && themes.forEach(theme => {
            folders[theme]?.length && folders[theme].every(folder => loaded.has(folder)) && admitted.add(theme)
        });

        return [...admitted]
    }

    /**
     * Remote method for main threads: returns this App Worker's unique id — the same value the
     * Neural Link bridge keys its sessions by (`appWorkerId`). Lets a page (e.g. the Playwright
     * `neuralLink` fixture) identity-bind to its OWN worker session instead of resolving by
     * appName, which mis-binds whenever another same-named app is connected to the bridge.
     * @returns {String}
     */
    getWorkerId() {
        return this.id
    }

    /**
     * @summary Lazy-loads an app entry through one webpack context that spans every shipped `app.mjs`.
     *
     * webpack tests the `webpackExclude` against each walked entry's absolute, resolved path. It keeps test,
     * build and foreign `node_modules` trees out of the context, but admits the `neo.mjs` package wherever an
     * install placed it: `node_modules/neo.mjs/` and a pnpm store's real path
     * `node_modules/.pnpm/neo.mjs@<version>/node_modules/neo.mjs/` alike. A foreign dependency's apps
     * stay excluded in both layouts.
     * @param {String} path
     * @returns {Promise}
     */
    importApp(path) {
        if (path.endsWith('.mjs')) {
            path = path.slice(0, -4)
        }

        return import(
            /* webpackInclude: /(?:(?:apps|docs\/app|examples|src)\/.*|docs\/)app\.mjs$/ */
            /* webpackExclude: /(?:\/|\\)(buildScripts|dist|node_modules(?:\/|\\)(?!neo\.mjs|\.pnpm(?:\/|\\)neo\.mjs@[^\/\\]+(?:\/|\\)node_modules(?:\/|\\)neo\.mjs)|ai(?:\/|\\)|\.claude(?:\/|\\)|server\.mjs|test(?:\/|\\)|System Volume Information|\$RECYCLE\.BIN)/ */
            /* webpackMode: "lazy" */
            `../../${path}.mjs`
        )
    }

    /**
     * @summary Syncs the `class → folders` map to a window's `Stylesheet` addon and registers `Neo.Global` ahead of
     * component stylesheets.
     *
     * A window without themes gets the map too, so it can load a theme at runtime. An SSR window's server delivered the
     * global sheets, and a window whose start theme is blank leaves them out at boot, as its body's theme class does
     * (`Neo.main.addon.Stylesheet`); both register `Neo.Global` without a request, so a theme loaded later fetches
     * what it lacks.
     * @param {String} windowId
     * @protected
     */
    initWindowThemes(windowId) {
        let me        = this,
            appConfig = Neo.windowConfigs?.[windowId] || Neo.config,
            cssMap    = Neo.cssMap,
            startTheme;

        if (
            !cssMap ||
            me.initializedThemeWindows.has(windowId) ||
            (appConfig.mainThreadAddons && !appConfig.mainThreadAddons.includes('Stylesheet')) ||
            !Neo.main?.addon?.Stylesheet
        ) {
            return
        }

        me.initializedThemeWindows.add(windowId);

        startTheme = getStartTheme(appConfig);

        Neo.main.addon.Stylesheet.setThemeMap({
            fonts     : cssMap.fileInfo?.fonts  || {},
            startTheme: startTheme || null,
            themes    : cssMap.fileInfo?.themes || {},
            windowId
        });

        if (appConfig.useSSR || startTheme === '') {
            Neo.ns('Neo.Global', false, cssMap.fileInfo) && me.registerThemeClass({delivered: appConfig.useSSR, mapClassName: 'Neo.Global', windowId})
        } else {
            me.insertThemeFiles(windowId, null, 'Neo.Global')
        }
    }

    /**
     * @summary Registers a class, its parents and its `additionalThemeFiles` in a window's {@link #themeRegistry}, and
     * requests the sheets of every theme the window admits for each one the theme map lists.
     *
     * In case you don't want to include prototype based CSS files, use the className param instead. A registered class
     * returns at once: a theme its window admits later loads for it through {@link #loadThemeFiles}.
     * @param {String}        windowId
     * @param {Neo.core.Base} [proto]
     * @param {String}        [className]
     */
    insertThemeFiles(windowId, proto, className) {
        let me     = this,
            cssMap = Neo.cssMap,
            parent = proto?.__proto__,
            mapClassName, registry;

        className = className || proto.className;

        if (!cssMap) {
            me.themeFilesCache.push([windowId, proto, className]);
            return
        }

        mapClassName = me.getThemeMapKey(className);
        registry     = me.getThemeRegistry(windowId);

        // A registered class registered its parents first
        if (registry.has(mapClassName)) {
            return
        }

        proto?.additionalThemeFiles?.forEach(ns => {
            me.insertThemeFiles(windowId, null, ns)
        });

        if (parent && parent !== Neo.core.Base.prototype) {
            me.insertThemeFiles(windowId, parent)
        }

        if (Neo.ns(mapClassName, false, cssMap.fileInfo)) {
            // A class an SSR server rendered (`config.cssMap`) arrived with its listed themes' sheets
            me.registerThemeClass({delivered: !!Neo.ns(`${windowId}.${getThemeNamespace(className)}`, false, cssMap), mapClassName, windowId});
            me.requestThemeSheets({holdMounts: true, mapClassName, themes: me.getWindowThemes(windowId), windowId})
        }
    }

    /**
     * @summary Remotely loads an ES module into the App Worker.
     * @warning For component testing via Playwright ONLY. Do NOT use this in application code.
     * This method relies on dynamic imports that are ignored by webpack and will fail in production builds.
     * @param {Object} data
     * @param {String} data.path The path to the module to load (e.g., '../../src/button/Base.mjs').
     * @returns {Promise<Object>} A promise which resolves to an object like {success: true, path}
     */
    async loadModule({path}) {
        try {
            await import(/* webpackIgnore: true */ path);
            return {success: true, path};
        } catch (error) {
            console.error(`Failed to load module via RMA: ${path}`, error);
            return {success: false, path, error};
        }
    }

    /**
     * @summary Loads a theme's sheets for every class a window holds: the entry a runtime theme switch builds on.
     *
     * The window admits the theme as the load starts, so a class that mounts meanwhile requests it too. Before the theme
     * map arrives, the load waits for it: the window's classes register as it lands, with the admitted theme among
     * their requests. A load whose sheets are all loaded resolves without asking Main, and one in flight is joined.
     * No mount or update waits for the load, so a painted view keeps updating meanwhile.
     * A failed load rejects: its sheets keep no entry, so loading the theme again requests them again, and a theme the
     * window did not admit before leaves the admitted ones.
     * @param {String} windowId
     * @param {String} theme
     * @returns {Promise<void>}
     */
    async loadThemeFiles(windowId, theme) {
        let me       = this,
            admitted = me.getWindowThemes(windowId).includes(theme),
            themes   = me.runtimeThemes.get(windowId) || new Set();

        if (!admitted) {
            me.runtimeThemes.set(windowId, themes.add(theme))
        }

        try {
            Neo.cssMap || await (me.themeMapRequest || new Promise(resolve => me.on('themeMapLoaded', resolve, me, {once: true})));

            await Promise.all([...(me.themeRegistry.get(windowId)?.keys() || [])].map(mapClassName =>
                me.requestThemeSheets({mapClassName, themes: [theme], windowId})
            ))
        } catch (error) {
            admitted || themes.delete(theme);
            throw error
        }
    }

    /**
     * Moves a component to a new parent container via remote method access.
     * This operation is **atomic** and state-preserving when moving within the same browser window.
     * It relies on `Neo.container.Base.insert` to handle the silent removal from the old parent,
     * ensuring that the DOM node is physically moved rather than destroyed and recreated.
     *
     * @warning This provides legacy testing support for environments where Neural Link
     * is not available (e.g. React wrappers). For native Neo.mjs E2E testing,
     * use the Neural Link Bridge instead.
     *
     * @param {Object} data
     * @param {String} data.id The id of the component to move.
     * @param {String} data.parentId The id of the new parent container.
     * @param {Number} [data.index] The index to insert the component at.
     * @returns {Object} {success: true} or {success: false, error: ...}
     */
    moveComponent(data) {
        try {
            let component = Neo.getComponent(data.id),
                parent    = Neo.getComponent(data.parentId),
                index     = data.index;

            if (!component) {
                throw new Error(`Component with id ${data.id} not found`);
            }
            if (!parent) {
                throw new Error(`Parent container with id ${data.parentId} not found`);
            }
            if (!parent.isContainer) {
                throw new Error(`Parent with id ${data.parentId} is not a Container`);
            }

            if (Neo.isNumber(index)) {
                parent.insert(index, component);
            } else {
                parent.add(component);
            }

            return {success: true};
        } catch (error) {
            console.error('Error in moveComponent:', error);
            return {success: false, error: {className: error.name, message: error.message, stack: error.stack}};
        }
    }

    /**
     * @summary Confirms a direct `OffscreenCanvas` transfer when its owning `Canvas` component still awaits that exact
     * transfer, or evicts that specific transfer in `Neo.worker.Canvas` if superseded, unmounted, moved, or destroyed.
     *
     * @param {Object} msg
     * @param {String} msg.componentId
     * @param {String} msg.nodeId
     * @param {String} [msg.transferId]
     * @param {String} [msg.windowId]
     * @protected
     */
    onCanvasRegistered({componentId, nodeId, transferId, windowId}) {
        let instance        = Neo.get(componentId),
            callback        = instance?.registerCanvasCallbacks?.[nodeId],
            matchesWindow   = !windowId || !instance?.windowId || instance.windowId === windowId,
            matchesTransfer = callback?.transferId === undefined || callback.transferId === transferId,
            targetWindowId  = windowId || instance?.windowId;

        if (callback && !instance.isDestroyed && instance.mounted && matchesWindow && matchesTransfer) {
            delete instance.registerCanvasCallbacks[nodeId];
            callback();
            return
        }

        let activeSameBinding = Boolean(
            instance &&
            !instance.isDestroyed &&
            instance.mounted &&
            instance.offscreenRegistered &&
            instance.getCanvasId?.() === nodeId &&
            matchesWindow &&
            (!transferId || !instance.activeTransferId || instance.activeTransferId === transferId)
        );

        if (!activeSameBinding && nodeId) {
            Neo.worker.Canvas?.unregisterCanvas?.({
                nodeId,
                ...(transferId     ? {transferId}             : {}),
                ...(targetWindowId ? {windowId: targetWindowId} : {})
            })?.catch?.(() => {})
        }
    }

    /**
     * @summary Handles one message from a canvas group's own channel, stamped with that group so its reply takes the
     * same channel back, then marks the group ready once its `Neo.worker.Canvas` remotes have registered over this
     * channel: a registered port alone is not readiness, since the worker's `registerRemote` follows its `registerPort`.
     * @param {MessageEvent} event
     * @param {String}       group
     * @param {MessagePort}  channel The channel that delivered the message
     * @protected
     */
    onCanvasChannelMessage(event, group, channel) {
        let {data} = event;

        if (data) {
            data.canvasGroup = group
        }

        this.onMessage(event);

        data?.action === 'registerRemote' && data.className === 'Neo.worker.Canvas' && this.canvasGroups.markReady(group, channel)
    }

    /**
     * @summary A window's main thread saw its canvas worker fail to load or parse: that group's waits reject now
     * instead of running into the silent-start bound.
     * @param {Object} msg
     * @param {String} msg.group
     * @protected
     */
    onCanvasStartFailed({group}) {
        this.canvasGroups.fail(group, 'load')
    }

    /**
     * @param {Object} data
     * @param {String} data.appName
     * @param {Object} [data.sourcePort]
     * @param {String} data.windowId
     */
    async onConnect(data) {
        let me = this;

        if (this.aiClientPromise) {
            await this.aiClientPromise
        }

        // short delay to ensure app VCs are in place
        await this.timeout(10);

        let {appName, sourcePort, windowId} = data,
            windowData;

        if (!me.isCurrentPort(sourcePort, {appName, windowId})) {
            return
        }

        try {
            windowData = await Neo.Main.getWindowData({windowId})
        } catch (e) {
            e?.name === 'PortDisconnectedError' || console.error('onConnect: getWindowData failed', e)
        }

        if (!me.isCurrentPort(sourcePort, {appName, windowId})) {
            return
        }

        windowData && me.hiddenTick.sync({hidden: windowData.hidden, windowId});

        let connectEvent = {appName, windowData, windowId};

        me.fire('connect', connectEvent);

        if (!connectEvent.claimed && new URLSearchParams(Neo.windowConfigs?.[windowId]?.url?.search).has('popoutToken')) {
            me.closeOrphanedPopout(windowId)
        }
    }

    /**
     * @summary Disconnects as the base does, then reaps what the departed window leaves behind (see
     * {@link #reapWindow}) once every `disconnect` listener had its turn.
     *
     * A window is a render target, never a state owner. An owner keeps a component by moving it out of the departed
     * tree inside its `disconnect` listener, synchronously or in microtasks; the reap runs in the next task, after
     * every listener and its microtask chain. Only a SharedWorker outlives a window, so only it reaps.
     * @param {Object} data
     * @param {String} [data.appName]
     * @param {String} data.windowId
     * @param {Object} [sourcePort]
     */
    onDisconnect(data, sourcePort) {
        super.onDisconnect(data, sourcePort);

        this.isSharedWorker && this.timeout(0).then(() => this.reapWindow(data.windowId))
    }

    /**
     * Every dom event will get forwarded as a worker message from main and ends up here first
     * @param {Object} data useful event properties, differs for different event types. See Neo.main.DomEvents.
     */
    onDomEvent(data) {
        DomEventManager.fire(data)
    }

    /**
     * @summary Synchronizes the active window route's `#fragment` and notifies same-route listeners without re-running routing.
     * @param {Object} data
     */
    onFragmentChange(data) {
        let payload = data?.data;

        if (payload) {
            let {fragment, hashString, windowId} = payload;

            HashHistory.updateFragment(payload);

            for (let cfg of [Neo.windowConfigs?.[windowId], Neo.config]) {
                if (cfg?.hash && cfg.hash.windowId === windowId && cfg.hash.hashString === hashString) {
                    fragment ? (cfg.hash.fragment = fragment) : delete cfg.hash.fragment
                }
            }
        }

        this.fire('fragmentChange', payload)
    }

    /**
     * Every URL hash-change will create a post message in main and end up here first.
     * @param {Object} data parsed key-value pairs for each hash value
     */
    onHashChange(data) {
        HashHistory.push(data.data)
    }

    /**
     * @summary Boots an application in `windowId` and seeds its initial per-window route unless a live route arrived first.
     * @param {Object} data
     */
    onLoadApplication(data) {
        let me              = this,
            {config}        = Neo,
            windowId        = data?.windowId ?? config.windowId,
            hasWindowConfig = Boolean(windowId != null && Neo.windowConfigs?.[windowId]),
            appConfig       = hasWindowConfig ? Neo.windowConfigs[windowId] : config,
            appPath         = appConfig.appPath;

        me.themedWindows.add(windowId);
        me.initWindowThemes(windowId);

        if (appConfig.environment !== 'development') {
            appPath = appPath.startsWith('/') ? appPath.substring(1) : appPath
        }

        let promises = [me.importApp(appPath), me.vdomHelperPromise];

        if (appConfig.themeCatalog && me.themeMapRequest) {
            promises.push(me.themeMapRequest.catch(error => {
                console.warn(`Could not load the theme catalog from ${me.themeMapUrl}: ${error.message}`);
                appConfig.themes?.length && me.resolveWindowThemes(appConfig, {})
            }))
        }

        return Promise.all(promises).then(([module]) => {
            Neo.bootingWindowId = windowId;
            module.onStart();
            delete Neo.bootingWindowId;

            let initialHash = appConfig.hash;

            // short delay to ensure Component Controllers are ready
            if (initialHash) {
                return me.timeout(5).then(() => {
                    let windowStillLive = (!hasWindowConfig || Boolean(Neo.windowConfigs?.[windowId])) && !me.isWindowDeparted?.(windowId);

                    if (windowStillLive && !HashHistory.getCount(windowId)) {
                        HashHistory.push(initialHash)
                    }

                    delete appConfig.hash;

                    if (!hasWindowConfig || config.windowId === windowId) {
                        delete config.hash
                    }
                })
            }
        })
    }

    /**
     * @param {Object}  msg
     * @param {Object}  msg.data
     * @param {Boolean} msg.data.angle
     * @param {Boolean} msg.data.layout landscape|portrait
     * @param {String}  msg.data.type landscape-primary|landscape-secondary|portrait-primary|portrait-secondary
     * @param {String}  msg.windowId
     */
    onOrientationChange(msg) {
        Neo.apps[msg.windowId]?.fire('orientationchange', msg.data)
    }

    /**
     * @param {Object} msg
     * @param {Object} msg.data
     * @param {String} msg.id The origin pipeline ID
     */
    onPipelinePush(msg) {
        Neo.manager.Instance.get(msg.id)?.fire('push', msg.data, msg.id)
    }

    /**
     * @summary Delivers Data-worker progressive rows, progress and push failures to the App Pipeline.
     * @param {Object} msg
     * @param {String} msg.id The origin Pipeline ID.
     * @param {String} msg.event 'data', 'progress' or 'error'.
     * @param {*} msg.data
     */
    onPipelineEvent(msg) {
        if (['data', 'progress', 'error'].includes(msg.event)) {
            Neo.manager.Instance.get(msg.id)?.fire(msg.event, msg.data)
        }
    }

    /**
     * @summary Delivers a separate Pipeline observation without changing its data or push payloads.
     * @param {Object} msg
     * @param {String} msg.id The App-side Pipeline ID.
     * @param {Object} msg.data Metric-only stage observation.
     */
    onPipelineTelemetry(msg) {
        Neo.manager.Instance.get(msg.id)?.publishTelemetry(msg.data)
    }

    /**
     * @summary A window has another pixel ratio now: its config follows, and its app fires `pixelratiochange`.
     * @param {Object} msg
     * @param {Object} msg.data
     * @param {Number} msg.data.devicePixelRatio
     * @param {String} msg.windowId
     */
    onPixelRatioChange({data, windowId}) {
        let {config, windowConfigs} = Neo, {devicePixelRatio} = data;

        // a window that is leaving has no config any more
        if (windowConfigs[windowId]) {
            windowConfigs[windowId].devicePixelRatio = devicePixelRatio
        }

        // the window that started this worker gave it its config
        if (config.windowId === windowId) {
            config.devicePixelRatio = devicePixelRatio
        }

        Neo.apps[windowId]?.fire('pixelratiochange', data)
    }

    /**
     * @param {Object} msg
     * @param {Boolean} [msg.devRefresh] This Main document received the opt-in development client.
     * @param {Object} [sourcePort]
     */
    onRegisterNeoConfig(msg, sourcePort) {
        super.onRegisterNeoConfig(msg, sourcePort);

        if (Neo.config.useSharedWorkers) {
            import('../manager/Window.mjs')
        }

        let me       = this,
            {config} = Neo,
            {data}   = msg,
            url      = 'resources/theme-map.json';

        Neo.windowConfigs = Neo.windowConfigs || {};

        let windowConfig = Neo.clone(data, true);

        windowConfig.devRefresh = msg.devRefresh === true &&
            (data.environment === 'development' || data.environment === 'dist/development');
        Neo.windowConfigs[data.windowId] = windowConfig;
        me.resolveWindowThemes(windowConfig);

        // A running SharedWorker can admit windows with different server settings. Register only
        // on the opted-in port, outside the remotes the worker replays to every future document.
        if (windowConfig.devRefresh) {
            me.sendMessage('main', {
                action   : 'registerRemote',
                className: me.className,
                methods  : ['requestDevReload'],
                port     : sourcePort?.id,
                windowId : data.windowId
            })
        }

        if (!me.themeMapRequest) {
            if (config.environment === 'development' || config.environment === 'dist/esm') {
                url = `../../${url}`
            }

            if (config.workerBasePath?.includes('node_modules')) {
                url = `../../${url}`
            }

            if (url[0] !== '.') {
                url = `./${url}`
            }

            try {
                me.themeMapUrl = new URL(url, globalThis.location?.href).href
            } catch {
                me.themeMapUrl = url
            }

            me.themeMapRequest = fetch(url)
                .then(response => {
                    if (response.ok === false) {
                        throw new Error(`HTTP ${response.status}`)
                    }

                    return response.json()
                })
                .then(data => {me.createThemeMap(data)});
        }

        config.remotesApiUrl && import('../remotes/Api.mjs');

        let aiClientBoot = me.resolveAiClientBoot(config);

        if (aiClientBoot) {
            me.aiClientPromise = import('../ai/Client.mjs').then(({default: client}) => {
                aiClientBoot === 'transport' && client.connect()
            })
        }

        if (!config.useVdomWorker && !me.vdomHelperPromise) {
            me.vdomHelperPromise = import('../vdom/Helper.mjs').then(({default: helper}) => helper.ready())
        }
    }

    /**
     * @summary A window's main thread announces which canvas group its canvas worker belongs to, before that worker
     * exists, so canvas-bound traffic from this window can be routed to its own group.
     * @param {Object} msg
     * @param {String} msg.group
     * @param {String} msg.windowId
     * @protected
     */
    onRegisterCanvasGroup({group, windowId}) {
        this.canvasGroups.addWindow({group, windowId})
    }

    /**
     * @summary Keeps a worker's direct channel. A canvas worker's channel is kept per group — one canvas worker per
     * window group — and every message on it is attributed to that group; other workers keep one channel each.
     * @param {Object}      msg
     * @param {String}      [msg.canvasGroup] Set when the registration arrived over that canvas group's own channel
     * @param {String}      [msg.group]       The canvas group, for a canvas worker named per group
     * @param {String}      msg.origin
     * @param {MessagePort} msg.transfer
     */
    onRegisterPort(msg) {
        let me              = this,
            {group, origin} = msg,
            port            = msg.transfer;

        if (origin === 'canvas' && group) {
            port.onmessage = event => me.onCanvasChannelMessage(event, group, port);
            me.canvasGroups.setPort({group, handover: msg.canvasGroup === group, port});
            return
        }

        if (origin === 'vdom') {
            port.onmessageerror = () => me.rejectVdomReplies(port);
            port.onmessage = event => {
                if (event.data.action === 'vdomChannelActive') {
                    // A departing window can deliver its provisional port after a sibling delivered the replacement.
                    // Only the port still owned by VDom can answer this handshake.
                    let previous = me.channelPorts.vdom;
                    if (previous && previous !== port) {
                        me.rejectVdomReplies(previous);
                        previous.close()
                    }
                    me.channelPorts.vdom = port;
                    port.postMessage({action: 'vdomChannelRegistered'})
                } else if (me.channelPorts.vdom === port) {
                    me.onMessage(event)
                }
            };
            port.addEventListener('close', () => {
                me.rejectVdomReplies(port);
                if (me.channelPorts.vdom === port) delete me.channelPorts.vdom
            });
            port.postMessage({action: 'vdomChannelReady'});
            return
        }

        port.onmessage = me.onMessage.bind(me);
        me.channelPorts[origin] = port
    }

    /**
     * @summary Joins Main's DOM-write acknowledgement with the direct VDom result. An ordinary reply, including
     * a rejection, retains the base settlement path.
     * @param {Object} msg
     * @protected
     */
    onReply(msg) {
        let pending = this.promises[msg.replyId];

        if (pending?.vdomPort && !msg.reject && msg.success === true) {
            pending.mainAckReceived = true;
            if (!pending.vdomPayload) return;
            msg = {...msg, data: pending.vdomPayload}
        }
        super.onReply(msg)
    }

    /**
     * @summary Accepts the tree for one update. No-delta/no-meta updates have no Main leg.
     * @param {Object} msg
     * @protected
     */
    onVdomTreeReply({replyId, domAckRequired, data}) {
        let pending = this.promises[replyId];

        if (!pending?.vdomPort) return;

        if (domAckRequired && !pending.mainAckReceived) {
            pending.vdomPayload = data
        } else {
            super.onReply({replyId, data})
        }
    }

    /**
     * @summary A window observing its VDom worker fail releases its own outstanding update flights.
     * @param {Object} msg
     * @protected
     */
    onVdomWorkerFailed({windowId}) {
        this.rejectVdomReplies(this.channelPorts.vdom, windowId)
    }

    /**
     * @summary Releases update flights owned by a failed VDom channel generation.
     * @param {MessagePort} port
     * @param {String} [windowId]
     * @protected
     */
    rejectVdomReplies(port, windowId) {
        for (let [replyId, pending] of Object.entries(this.promises)) {
            if (port && pending.vdomPort === port && (!windowId || !this.isSharedWorker || pending.windowId === windowId)) {
                this.onReply({replyId, reject: true, data: new Error('VDom channel failed before update completed')})
            }
        }
    }

    /**
     * @summary Marks only remote VDom helper updates for split settlement; create and other RPCs keep one reply.
     * @param {String} dest
     * @param {Object} opts
     * @param {Array} [transfer]
     * @returns {Promise<*>}
     */
    promiseMessage(dest, opts, transfer) {
        if (dest !== 'vdom' || !Message.isVdomUpdate(opts)) {
            return super.promiseMessage(dest, opts, transfer)
        }
        let port = this.channelPorts.vdom;
        if (!port) return Promise.reject(new Error('VDom update channel is unavailable'));

        let result    = super.promiseMessage(dest, opts, transfer),
              id      = opts.id,
              pending = this.promises[id];

        if (!pending) return result;

        pending.vdomPort = port;
        let timer = setTimeout(() => {
            if (this.promises[id] === pending) {
                this.onReply({replyId: id, reject: true, data: new Error('VDom update timed out waiting for its tree and DOM acknowledgement')})
            }
        }, vdomReplyTimeout);
        return result.finally(() => clearTimeout(timer))
    }

    /**
     * @param {Object} msg
     * @param {String} msg.callbackId
     * @param {Object} msg.data
     */
    onRpcStreamData(msg) {
        let callback = this.rpcStreamCallbacks?.[msg.callbackId];

        if (typeof callback === 'function') {
            callback(msg.data)
        }
    }

    /**
     * Reported twice: the window's app fires `visibilitychange`, and this worker fires `visibilityChange` for listeners
     * that serve every window, like {@link Neo.ai.Client}.
     * @param {Object}  msg
     * @param {Object}  msg.data
     * @param {Boolean} msg.data.hidden
     * @param {String}  msg.data.visibilityState
     * @param {Number}  msg.data.windowId
     */
    onVisibilityChange(msg) {
        let me = this;

        me.hiddenTick.sync(msg.data);
        Neo.apps[msg.data.windowId]?.fire('visibilitychange', msg.data);
        me.fire('visibilityChange', msg.data)
    }

    /**
     * @summary Reports completed document font loads to window-scoped measurement consumers.
     * @param {Object} msg
     * @param {Object} msg.data
     * @param {String} msg.data.windowId
     */
    onFontChange(msg) {
        this.fire('fontChange', msg.data)
    }

    /**
     * @summary Route an opted-in document through its own App worker connection.
     * The receiving port owns the window. An out-of-date visit cannot carry a response into its replacement.
     * @param {Object} msg Browser activation, retirement or tool call
     * @param {Object} [sourcePort] Connection selected by the worker
     * @protected
     */
    async onWebMcp(msg, sourcePort) {
        let me       = this,
            windowId = me.isSharedWorker ? sourcePort?.windowId : Neo.config.windowId,
            config   = Neo.windowConfigs?.[windowId],
            current  = () => windowId && (!me.isSharedWorker || sourcePort && me.isCurrentPort(sourcePort, {windowId})),
            result   = {error: 'Unavailable'};

        if (!current()) return;

        try {
            if (msg.windowId === windowId && (msg.phase === 'close' || ['read', 'write'].includes(config?.webMcp))) {
                let client = Neo.ai?.Client, openings = me.webMcpOpenings;

                if (msg.phase === 'open') {
                    openings.set(config, msg);
                    let modules = [import('../ai/Client.mjs'), import('../ai/client/BrowserTools.mjs')];
                    if (config.webMcp === 'write') modules.push(import('../ai/client/BrowserWriter.mjs'));
                    await Promise.all(modules);
                    client = Neo.ai.Client;
                    if (openings.get(config) !== msg) return;
                    openings.delete(config)
                } else if (msg.phase === 'close' && !msg.visitId) {
                    openings.delete(config)
                }

                if (current() && config === Neo.windowConfigs?.[windowId]) {
                    result = await client?.handleWebMcp(msg, sourcePort) ?? result
                }
            }
        } catch {
            // The caller receives a bounded error without implementation details.
        }

        if (msg.phase === 'execute' && current()) {
            me.resolve({id: msg.id, origin: 'main', port: sourcePort?.id, windowId}, result)
        }
    }

    /**
     * A window of this worker regained focus, reported as the `windowFocus` event
     * @param {Object} msg
     * @param {Object} msg.data
     * @param {String} msg.data.windowId
     */
    onWindowFocus(msg) {
        this.fire('windowFocus', msg.data)
    }

    /**
     * @param {Object} data
     * @param {Object} data.data
     * @param {Object} [sourcePort]
     */
    onWindowPositionChange({data}, sourcePort) {
        if (!this.isCurrentPort(sourcePort, {windowId: data.windowId})) {
            return
        }

        // Only available in shared workers
        Neo.manager.Window?.onWindowPositionChange(data);
        Neo.manager.DragCoordinator?.onWindowPositionChange(data);

        this.fireMainViewsEvent('windowPositionChange', data)
    }

    /**
     * @summary Destroys the apps a window no longer hosts and, once the window left, its own state.
     *
     * An app stays hosted while a port of its window still lists its name, so a disconnect the base refused — a stale
     * port, a window without one — reaps nothing.
     * @param {String} windowId
     * @protected
     */
    reapWindow(windowId) {
        let me    = this,
            ports = me.ports.filter(port => port.windowId === windowId);

        Object.values(Neo.appsByName).flat().forEach(app => {
            if (app.windowId === windowId && !app.isDestroyed && !ports.some(port => me.hasPortApp(port, app.name))) {
                app.destroy()
            }
        });

        if (ports.length === 0) {
            delete Neo.cssMap?.[windowId];
            delete Neo.windowConfigs?.[windowId];
            delete me.windowAddons[windowId];
            me.bodyThemes.delete(windowId);
            me.initializedThemeWindows.delete(windowId);
            me.runtimeThemes.delete(windowId);
            me.themedWindows.delete(windowId);
            me.themeRegistry.delete(windowId);
            me.hiddenTick.stop(windowId)
        }
    }

    /**
     * An Application instance announces itself for its window. The port bookkeeping matters only for
     * SharedWorkers; the topology admission runs for both worker types — this is the first moment the
     * window has a live app, and the window's config carries the identity its carrier presented. The
     * manager is loaded by the first multi-window participant, never here: an app that loaded none is
     * admitted by the manager's own sweep the moment one does. The app module imports asynchronously, so a
     * SharedWorker can see the registration after the window's port retired: that window is gone, and its app
     * registers nothing — a binding admitted for it would hold its slot with no disconnect left to release it.
     * The `appRegistered` event closes the registration: only a SharedWorker port fires `connect`, so it is the
     * one moment a non-SharedWorker app announces its window.
     * @param {String} appName
     * @param {String} windowId
     * @fires appRegistered
     */
    registerApp(appName, windowId) {
        let me   = this,
            port = me.getPort({windowId});

        if (me.isSharedWorker && !port) {
            return
        }

        // register the name as fast as possible
        me.onRegisterApp({appName}, port);
        Neo.manager.Transaction?.admit({topologyIdentity: Neo.windowConfigs?.[windowId]?.topologyIdentity, windowId});
        me.sendMessage(windowId, {action: 'registerAppName', appName});
        me.fire('appRegistered', {appName, windowId})
    }

    /**
     * @summary Registers a class in a window's {@link #themeRegistry} without requesting its sheets, so a theme the
     * window loads later fetches what the class lacks.
     *
     * A server that rendered the window delivered the class's sheets for the themes the window lists (`delivered`);
     * otherwise the window left them out at boot, as a blank first theme leaves out `Neo.Global`'s.
     * @param {Object}  data
     * @param {Boolean} [data.delivered=false] The listed themes' sheets are in the window already
     * @param {String}  data.mapClassName      The class's theme-map key
     * @param {String}  data.windowId
     * @returns {Map.<String, Object>} The class's entries, `folder → entry`
     * @protected
     */
    registerThemeClass({delivered=false, mapClassName, windowId}={}) {
        let me       = this,
            {themes} = Neo.windowConfigs?.[windowId] || Neo.config,
            registry = me.getThemeRegistry(windowId),
            entries  = registry.get(mapClassName);

        if (!entries) {
            registry.set(mapClassName, entries = new Map());

            // Not getWindowThemes(): a theme the window loads at runtime is no part of what the server delivered
            delivered && me.getThemeFolders(mapClassName, themes || []).forEach(folder => {
                entries.set(folder, {state: 'loaded'})
            })
        }

        return entries
    }

    /**
     * @summary Retires a port as the base does, and with it the canvas waits that exact port admitted. When it was the
     * window's last port, that window leaves its canvas group too, so only its own canvas waits reject — as its
     * departure — and a sibling keeps waiting. Its focus history and active gestures retire at this boundary,
     * before disconnect listeners can rescue a component into a different window.
     * @param {Object} portEntry
     * @returns {Boolean} True when the entry was live and removed
     */
    removePort(portEntry) {
        let me         = this,
            removed    = super.removePort(portEntry),
            {windowId} = portEntry;

        if (removed) {
            me.canvasGroups.retirePort(portEntry);

            if (windowId && !me.ports.some(entry => entry.windowId === windowId)) {
                let group = me.canvasGroups.windows.get(windowId);

                me.canvasGroups.removeWindow(windowId);
                group && me.canvasGroups.has(group) && me.sendMessage('canvas', {
                    action     : 'releaseWindowCanvases',
                    canvasGroup: group,
                    windowId
                });
                FocusManager.removeWindow(windowId);
                DomEventManager.releaseWindowGestures(windowId)
            }
        }

        return removed
    }

    /**
     * @summary Dispatches an opted-in source reload only to a settled, single-document app worker.
     * The remote call is sent in the same worker turn as the admission check so a later native-open request cannot
     * overtake it on that Main port. Main also checks its live handles before navigating.
     * @param {Object} options
     * @param {String} options.windowId The Main document that received the source-change event.
     * @returns {Boolean|Promise<Boolean>} False to hold the document and show the source-change notice.
     */
    requestDevReload({windowId}) {
        let me = this;

        if (!Neo.apps?.[windowId] || Neo.windowConfigs?.[windowId]?.devRefresh !== true) {
            return false
        }

        if (me.isSharedWorker) {
            let [onlyPort] = me.ports;

            if (me.ports.length !== 1 || onlyPort?.windowId !== windowId ||
                [...me.departedWindowIds].some(id => Neo.windowConfigs?.[id]) ||
                Neo.manager.Transaction?.hasPendingWindowReservation()) {
                return false
            }
        }

        return Neo.Main.reloadWindow({devRefresh: true, windowId})
    }

    /**
     * @summary Requests a registered class's sheets for `themes`: one `addThemeFiles` call for the folders no request
     * holds yet, joined with the requests in flight for the rest.
     *
     * Each folder's entry is `pending` from the call until its reply, then `loaded`, and a rejected reply deletes the
     * entries of its call.
     * @param {Object}   data
     * @param {Boolean}  [data.holdMounts=false] Count the call in `countLoadingThemeFiles` until its reply settles,
     *                                           resolved or rejected, and hold what needs the class in this window
     *                                           meanwhile: a mounting class's sheets do, a runtime switch's do not
     * @param {String}   data.mapClassName       The class's theme-map key
     * @param {String[]} data.themes             The themes to load
     * @param {String}   data.windowId
     * @returns {Promise<void>} Rejects with the first failed request
     * @protected
     */
    async requestThemeSheets({holdMounts=false, mapClassName, themes, windowId}={}) {
        let me       = this,
            entries  = me.getThemeRegistry(windowId).get(mapClassName),
            folders  = [],
            requests = [],
            request;

        me.getThemeFolders(mapClassName, themes).forEach(folder => {
            let entry = entries.get(folder);

            if (!entry) {
                folders.push(folder)
            } else if (entry.state === 'pending') {
                requests.push(entry.promise)
            }
        });

        if (folders.length > 0) {
            request = Neo.main.addon.Stylesheet.addThemeFiles({className: mapClassName, folders, themes, windowId}).then(
                () => {
                    folders.forEach(folder => entries.set(folder, {state: 'loaded'}))
                },
                error => {
                    folders.forEach(folder => entries.delete(folder));
                    throw error
                }
            ).finally(() => {
                holdMounts && me.countLoadingThemeFiles--
            });

            holdMounts && me.countLoadingThemeFiles++;

            folders.forEach(folder => entries.set(folder, {holdsMounts: holdMounts, promise: request, state: 'pending'}));
            requests.push(request)
        }

        await Promise.all(requests)
    }

    /**
     * @summary How a boot hosts the Neural Link client. `allowAiClientInTests` boots the registry without transport;
     * otherwise `useAiClient` keeps its three forms (`true`, an environment array, an environment name). Never on
     * GitHub Pages.
     * @param {Object} config The realm's `Neo.config`
     * @returns {'registry'|'transport'|null} `null` when the boot loads no client
     */
    resolveAiClientBoot({allowAiClientInTests, environment, isGitHubPages, useAiClient}) {
        if (isGitHubPages) {
            return null
        }

        if (allowAiClientInTests) {
            return 'registry'
        }

        if (useAiClient === true ||
            Array.isArray(useAiClient) && useAiClient.includes(environment) ||
            typeof useAiClient === 'string' && useAiClient === environment) {
            return 'transport'
        }

        return null
    }

    /**
     * @private
     */
    resolveThemeFilesCache() {
        let me = this;

        me.themeFilesCache.forEach(item => {
            me.insertThemeFiles(...item)
        });

        me.themeFilesCache = []
    }

    /**
     * @summary Resolves a window's offered themes (expanding `themeCatalog` once `theme-map.json` is loaded) and
     * settles its initial `startTheme` inside the App worker.
     *
     * Keeps the app's configured theme order in `configuredThemes` so system preference and default selection read
     * only the app's own order even after a catalog widens `themes` for explicit `?theme=` or stored choices. Mirrors
     * resolved values onto `Neo.config` when `windowConfig` is the realm's primary window.
     * @param {Object}                  windowConfig
     * @param {Object<String,String[]>} [themesMap=Neo.cssMap?.fileInfo?.themes]
     * @protected
     */
    resolveWindowThemes(windowConfig, themesMap=Neo.cssMap?.fileInfo?.themes) {
        let {config}   = Neo,
            configured = windowConfig.configuredThemes ?? (Array.isArray(windowConfig.themes) ? [...windowConfig.themes] : null),
            requested;

        if (configured) {
            windowConfig.configuredThemes = configured
        }

        if (windowConfig.themeCatalog) {
            if (!themesMap) {
                return
            }

            requested = new URLSearchParams(windowConfig.url?.search).get('theme');
            windowConfig.themes = expandThemeCatalog({
                catalog  : Object.keys(themesMap),
                preferred: configured || [],
                requested
            })
        }

        if (windowConfig.themes?.length) {
            windowConfig.startTheme = resolveStartTheme(windowConfig)
        }

        if (windowConfig !== config && windowConfig.windowId === config.windowId) {
            if (configured) {
                config.configuredThemes = [...configured]
            }

            if (windowConfig.themeCatalog && windowConfig.themes) {
                config.themes = [...windowConfig.themes]
            }

            if (windowConfig.startTheme !== undefined) {
                config.startTheme = windowConfig.startTheme
            }
        }
    }

    /**
     * @summary Sends like the base, except that canvas-bound traffic resolves `windowId` → group → that group's own
     * channel, and a reply takes the channel its request arrived on. It never falls back to another group's canvas
     * worker, which would paint into a canvas owned by a different renderer process; an unroutable message is not
     * sent, and `promiseMessage()` reports it. A canvas worker that registered without a group keeps the base routing.
     * @param {String} dest
     * @param {Object} opts
     * @param {String} [opts.canvasGroup] The group of the channel a request arrived on, set for its reply
     * @param {Array}  [transfer]
     * @returns {Neo.worker.Message|undefined}
     */
    sendMessage(dest, opts, transfer) {
        let me     = this,
            groups = me.canvasGroups,
            message, port;

        if (dest !== 'canvas' || me.channelPorts.canvas) {
            return super.sendMessage(dest, opts, transfer)
        }

        opts.destination = dest;
        port             = opts.canvasGroup ? groups.groupPort(opts.canvasGroup) : groups.portFor(opts.windowId ?? opts.data?.windowId);

        if (port) {
            message = new Message(opts);
            port.postMessage(message, transfer)
        }

        return message
    }

    /**
     * Set configs of any app realm based Neo instance from main
     *
     * @warning This provides legacy testing support for environments where Neural Link
     * is not available (e.g. React wrappers). For native Neo.mjs E2E testing,
     * use the Neural Link Bridge instead.
     *
     * @param {Object} data
     * @param {String} data.id
     * @returns {Object}
     */
    setConfigs(data) {
        try {
            let instance = Neo.get(data.id);

            if (instance) {
                delete data.id;
                instance.set(data);
                return {success: true}
            }

            return {success: false, error: {message: `Instance with id ${data.id} not found`}}
        } catch (error) {
            console.error(`Error in setConfigs for id: ${data.id}`, error);
            return {success: false, error: {className: error.name, message: error.message, stack: error.stack}}
        }
    }

    /**
     * @summary Resolves `data.theme` to its mapped CSS folders and updates the custom property via `main.addon.Stylesheet`.
     *
     * The theme loads into the window first ({@link #loadThemeFiles}), joining a load in flight: Main answers `false`
     * for a sheet that is not in, as it does for an undeclared variable. A failed load leaves Main to answer for the
     * sheets that are in. A call without `windowId` has no window to load into.
     * @param {Object} data
     * @param {String} data.key
     * @param {String} [data.priority] optionally pass 'important'
     * @param {String} [data.theme] Defaults to the theme the window paints first
     * @param {String} data.value
     * @param {String} [data.windowId]
     * @returns {Promise<Boolean>}
     */
    async setCssVariable(data) {
        let me         = this,
            {windowId} = data,
            appConfig  = Neo.windowConfigs?.[windowId] || Neo.config,
            Stylesheet = await me.getAddon('Stylesheet', windowId),
            theme      = data.theme || getStartTheme(appConfig),
            folders;

        if (theme && windowId != null) {
            try {
                await me.loadThemeFiles(windowId, theme)
            } catch {
                // Another class's sheet may have failed while the variable's own is in
            }
        }

        folders = theme ? Neo.cssMap?.fileInfo?.themes?.[theme] : undefined;

        return Stylesheet.setCssVariable({
            ...data,
            ...(folders ? {folders} : {}),
            theme
        })
    }

    /**
     * @summary Resolves once the canvas worker of this window's group can take calls — the readiness entry that
     * replaces polling for its remotes.
     * @param {String} [windowId] The calling window; may be omitted only while one canvas group is known
     * @returns {Promise<void>} Rejects with `NEO_UNROUTABLE`, `NEO_WORKER_START_FAILED`, or the window's departure
     *     (`NEO_DEAD_PORT` naming it, see {@link Neo.worker.Base#isDeparture})
     */
    whenCanvasReady(windowId) {
        return this.canvasGroups.whenReady(windowId)
    }
}

/**
 * Fires after an Application registers for its window and the app-name announcement is sent. Unlike `connect`, this
 * also fires for a Dedicated Worker.
 * @event appRegistered
 * @param {Object} data
 * @param {String} data.appName
 * @param {String} data.windowId
 */

/**
 * Fires in a SharedWorker after a window's app connects, its port is revalidated and its window data is requested.
 * @event connect
 * @param {Object} data
 * @param {String} data.appName
 * @param {Object} [data.windowData] The window's geometry, screen, native route and visibility data, when available
 * @param {String} data.windowId
 */

/**
 * Fires when a window's document reports a completed or failed font load.
 * @event fontChange
 * @param {Object} data
 * @param {String} data.windowId The window whose fonts changed
 */

/**
 * Fires when only the in-page fragment changes on the active pathname route, after the matching route state is updated.
 * @event fragmentChange
 * @param {Object} [data] The fragment route report, when supplied
 * @param {String[]} [data.appNames] The app names associated with the route report
 * @param {String} [data.fragment] The new fragment, absent when it was removed
 * @param {String} data.hashString The unchanged pathname route
 * @param {String} data.windowId
 */

/**
 * Fires when theme sheets which hold mounts have arrived in a window. Others can still be on their way there, so a
 * listener asks for its own ({@link Neo.worker.App#awaitsThemeFiles}). Carries no data.
 * @event themeFilesArrived
 */

/**
 * Fires when the pending theme-file counter reaches zero after a loading cycle. Carries no data.
 * @event themeFilesLoaded
 */

/**
 * Fires after the theme map is stored and windows waiting for it have initialized their themes.
 * @event themeMapLoaded
 * @param {Object} data
 * @param {Object} data.schemes The theme-map class-to-scheme entries, or an empty object
 */

/**
 * Fires when a window's document visibility changes, after its hidden-state scheduler is synchronized.
 * @event visibilityChange
 * @param {Object} data
 * @param {Boolean} data.hidden
 * @param {String} data.visibilityState The document visibility state
 * @param {String} data.windowId
 */

/**
 * Fires when a window served by this worker regains focus.
 * @event windowFocus
 * @param {Object} data
 * @param {String} data.windowId The focused window id
 */

export default Neo.setupClass(App);
