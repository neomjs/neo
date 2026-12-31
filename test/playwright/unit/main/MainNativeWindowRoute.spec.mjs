import {test, expect}    from '@playwright/test';
import {execFile}        from 'child_process';
import {readFile}        from 'fs/promises';
import {parse}           from 'parse5';
import path              from 'path';
import {promisify}       from 'util';
import {runInNewContext} from 'vm';
import {fileURLToPath}   from 'url';

const
    __dirname               = path.dirname(fileURLToPath(import.meta.url)),
    REPO_ROOT               = path.resolve(__dirname, '../../../..'),
    WORKSTATION_CONFIG_PATH = path.join(REPO_ROOT, 'apps/workstation/neo-config.json'),
    WORKSTATION_HTML_PATH   = path.join(REPO_ROOT, 'apps/workstation/index.html'),
    WORKSTATION_BOOTSTRAP   = './resources/theme-bootstrap.js',
    WORKSTATION_SCRIPT_PATH = path.resolve(path.dirname(WORKSTATION_HTML_PATH), WORKSTATION_BOOTSTRAP),
    DARK_SCHEME_MAPPING     = "'neo-theme-blue-slate-dark': 'dark'",
    MICRO_LOADER_SCRIPT     = '<script src="../../src/MicroLoader.mjs" type="module"></script>',
    execFileAsync           = promisify(execFile);

/**
 * @summary Returns every parsed HTML element in document order.
 * @param {Object} node
 * @param {Object[]} [elements=[]]
 * @returns {Object[]}
 */
function collectElements(node, elements=[]) {
    if (node.tagName) {
        elements.push(node)
    }

    node.childNodes?.forEach(child => collectElements(child, elements));

    return elements
}

/**
 * @summary Reads one normalized parse5 attribute value.
 * @param {Object} node
 * @param {String} name
 * @returns {String|null}
 */
function getAttribute(node, name) {
    return node.attrs?.find(attribute => attribute.name === name)?.value ?? null
}

/**
 * @summary Reports whether a parsed element explicitly carries one attribute.
 * @param {Object} node
 * @param {String} name
 * @returns {Boolean}
 */
function hasAttribute(node, name) {
    return node.attrs?.some(attribute => attribute.name === name) ?? false
}

/**
 * @summary Inspects the Workstation HTML bootstrap ordering without executing application code.
 * @param {String} source
 * @returns {Object}
 */
function inspectWorkstationBootstrap(source) {
    const
        document = parse(source, {sourceCodeLocationInfo: true}),
        elements = collectElements(document),
        head     = elements.find(node => node.tagName === 'head'),
        metas    = elements.filter(node => node.tagName === 'meta'
            && getAttribute(node, 'name')?.toLowerCase() === 'color-scheme'),
        loaders         = elements.filter(node => node.tagName === 'script'
            && getAttribute(node, 'src')?.split(/[?#]/)[0].endsWith('/src/MicroLoader.mjs')),
        bootstrapScripts = elements.filter(node => node.tagName === 'script' && (
            getAttribute(node, 'src') === WORKSTATION_BOOTSTRAP ||
            node.childNodes?.some(child => child.value?.includes('WorkstationBootstrap'))
        )),
        bootstrapScript = bootstrapScripts[0],
        loader          = loaders[0],
        directHead      = bootstrapScripts.length === 1 && bootstrapScript.parentNode === head,
        parserBlocking  = bootstrapScripts.length === 1
            && getAttribute(bootstrapScript, 'src') === WORKSTATION_BOOTSTRAP
            && !hasAttribute(bootstrapScript, 'async')
            && !hasAttribute(bootstrapScript, 'defer')
            && [null, '', 'text/javascript'].includes(getAttribute(bootstrapScript, 'type')),
        ordered         = bootstrapScripts.length === 1
            && loaders.length === 1
            && bootstrapScript.sourceCodeLocation.startOffset < loader.sourceCodeLocation.startOffset;

    return {
        bootstrapCount: bootstrapScripts.length,
        directHead,
        loaderCount   : loaders.length,
        loaderOffset  : loader?.sourceCodeLocation.startOffset ?? null,
        metaCount     : metas.length,
        ordered,
        parserBlocking,
        scriptEnd     : bootstrapScript?.sourceCodeLocation.endOffset ?? null,
        scriptStart   : bootstrapScript?.sourceCodeLocation.startOffset ?? null,
        valid         : metas.length === 0
            && directHead
            && parserBlocking
            && loaders.length === 1
            && ordered
    }
}

/**
 * @summary Executes the parser-blocking Workstation prepaint contract against a minimal document.
 * @param {String} scriptText Workstation bootstrap JavaScript.
 * @param {String} search URL search to expose to the bootstrap.
 * @returns {Object} Inserted meta, frozen carried authority, and the URL the bootstrap replaced the entry with, if any.
 */
function runWorkstationBootstrap(scriptText, search) {
    const
        inserted     = [],
        replaced     = [],
        context      = {
            document: {
                createElement(tagName) {
                    if (tagName !== 'meta') throw new Error(`unexpected bootstrap element: ${tagName}`);

                    return {tagName}
                },
                currentScript: {
                    before(node) {
                        inserted.push(node)
                    }
                }
            },
            history : {
                state: null,
                replaceState(state, unused, url) {
                    replaced.push(url)
                }
            },
            location: {hash: '#/home', pathname: '/apps/workstation/index.html', search},
            URLSearchParams
        };

    context.globalThis = context;
    runInNewContext(scriptText, context);

    return {
        bootstrap: {
            colorScheme : context.WorkstationBootstrap?.colorScheme,
            defaultTheme: context.WorkstationBootstrap?.defaultTheme,
            schemes     : {...context.WorkstationBootstrap?.schemes},
            theme       : context.WorkstationBootstrap?.theme
        },
        frozen       : Object.isFrozen(context.WorkstationBootstrap),
        metas        : inserted.map(({content, name, tagName}) => ({content, name, tagName})),
        replacedUrl  : replaced.at(-1),
        schemesFrozen: Object.isFrozen(context.WorkstationBootstrap?.schemes)
    }
}

/**
 * @summary Validates structural ordering plus the opposing-theme runtime matrix.
 * @param {String} source Workstation HTML source.
 * @param {String} bootstrapSource Workstation bootstrap JavaScript.
 * @returns {Boolean}
 */
function validatesWorkstationBootstrap(source, bootstrapSource) {
    const contract = inspectWorkstationBootstrap(source);

    if (!contract.valid) return false;

    try {
        const
            dark  = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-blue-slate-dark'),
            light = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-blue-slate-light');

        return JSON.stringify(dark) === JSON.stringify({
            bootstrap: {
                colorScheme : 'dark',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-dark'
            },
            frozen       : true,
            metas        : [{content: 'dark', name: 'color-scheme', tagName: 'meta'}],
            schemesFrozen: true
        }) && JSON.stringify(light) === JSON.stringify({
            bootstrap: {
                colorScheme : 'light',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-light'
            },
            frozen       : true,
            metas        : [{content: 'light', name: 'color-scheme', tagName: 'meta'}],
            schemesFrozen: true
        })
    } catch {
        return false
    }
}

/**
 * @summary Resolves the start theme the App worker gives a Workstation window for a carried query, against the themes
 * its neo-config.json offers. The App Worker starts the window's viewport in that theme.
 * @returns {Promise<Object>} Resolution matrix for carried, absent, and invalid values.
 */
async function runWorkstationStartThemeProbe() {
    const
        {themes}            = JSON.parse(await readFile(WORKSTATION_CONFIG_PATH, 'utf8')),
        {resolveStartTheme} = await import('../../../../src/util/Theme.mjs'),
        resolve             = search => resolveStartTheme({themes, url: {search}});

    return {
        dark      : resolve('?theme=neo-theme-blue-slate-dark'),
        invalid   : resolve('?theme=neo-theme-candidate'),
        light     : resolve('?theme=neo-theme-blue-slate-light'),
        missing   : resolve(''),
        schemeList: resolve('?theme=dark%20light')
    }
}

/**
 * @summary Runs one native-window authority scenario against the real Main singleton in an isolated process.
 * @param {String} scenario
 * @returns {Promise<Object>}
 */
async function runNativeWindowRouteProbe(scenario) {
    const script = `
        import Neo from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup} from './test/playwright/setup.mjs';

        setup({mockMain: false, neoConfig: {unitTestMode: true}});

        const windowListeners = new Map(), nativeTimeout = globalThis.setTimeout;

        globalThis.document = {
            baseURI            : 'https://owner.example.test/apps/demo/index.html',
            readyState         : 'loading',
            hidden             : false,
            visibilityState    : 'visible',
            addEventListener   : () => {},
            removeEventListener: () => {},
            getElementById     : () => null,
            querySelector      : () => null,
            createElement      : () => ({
                addEventListener: () => {},
                classList       : {add: () => {}, remove: () => {}}
            }),
            body: {
                addEventListener: () => {},
                classList       : {add: () => {}, remove: () => {}}
            },
            documentElement: {classList: {add: () => {}, remove: () => {}}}
        };
        globalThis.window              = globalThis;
        globalThis.addEventListener    = (name, listener) => windowListeners.set(name, listener);
        globalThis.removeEventListener = () => {};
        globalThis.location            = {
            hash  : '',
            href  : 'https://owner.example.test/apps/demo/index.html',
            origin: 'https://owner.example.test',
            reload: () => {}
        };
        globalThis.screen = {
            availHeight: 900,
            availLeft  : 0,
            availTop   : 0,
            availWidth : 1440,
            colorDepth : 24,
            height     : 900,
            orientation: {},
            pixelDepth : 24,
            width      : 1440
        };
        globalThis.innerHeight = 700;
        globalThis.innerWidth  = 1000;
        globalThis.outerHeight = 760;
        globalThis.outerWidth  = 1080;
        globalThis.screenLeft  = 10;
        globalThis.screenTop   = 20;
        globalThis.matchMedia  = () => ({
            matches            : false,
            addEventListener   : () => {},
            removeEventListener: () => {}
        });
        globalThis.Worker       = class {};
        globalThis.SharedWorker = class {};

        Neo.insideWorker = true;
        delete Neo.main.DomAccess;
        delete Neo.main.DomEvents;
        delete Neo.worker.Manager;

        const {default: Main} = await import('./src/Main.mjs');
        const scenario        = ${JSON.stringify(scenario)};

        if (scenario === 'persisted-pagehide') {
            const
                consumed = [],
                released = [],
                storage  = new Map([['neo-native-window-route', 'token-a']]);

            globalThis.sessionStorage = {
                getItem   : key => storage.get(key) ?? null,
                removeItem: key => storage.delete(key),
                setItem   : (key, value) => storage.set(key, value)
            };
            globalThis.opener = {
                closed: false,
                Neo   : {
                    Main: {
                        nativeRouteStorageKey: 'neo-native-window-route',
                        consumeNativeWindowRoute({targetWindowId, token}) {
                            consumed.push({targetWindowId, token});

                            return {
                                capabilities  : {close: false, focus: true, position: true, resize: true},
                                nativeHandleKey: 'handle-' + token,
                                ownerWindowId  : 'owner-window',
                                targetWindowId
                            }
                        },
                        releaseNativeWindowRoute(route) {
                            released.push(route.nativeHandleKey);
                            return true
                        }
                    }
                }
            };

            const first = Main.getWindowData().nativeRoute;

            windowListeners.get('pagehide')?.({persisted: true});
            storage.set('neo-native-window-route', 'token-b');

            const second = Main.getWindowData().nativeRoute;

            console.log(JSON.stringify({
                consumed,
                firstHandle : first?.nativeHandleKey ?? null,
                remainingToken: storage.get('neo-native-window-route') ?? null,
                released,
                secondHandle: second?.nativeHandleKey ?? null
            }))
        } else if (scenario === 'topology-identity') {
            // The boot-time reader lives on the worker manager; Main only writes and hands off.
            const {default: WorkerManager} = await import('./src/worker/Manager.mjs');
            const
                storage      = new Map(),
                childStorage = new Map(),
                inherited    = () => childStorage.set('neo-topology-identity', JSON.stringify({generationToken: 't1', groupId: 'g1', workspaceKey: 'main'}));
            globalThis.sessionStorage = {
                getItem   : key => storage.get(key) ?? null,
                removeItem: key => storage.delete(key),
                setItem   : (key, value) => storage.set(key, value)
            };
            const empty    = WorkerManager.readTopologyIdentity();
            const accepted = Main.setTopologyIdentity({generationToken: 't1', groupId: 'g1', workspaceKey: 'main'});
            const carried  = WorkerManager.readTopologyIdentity();
            const foreignClear = Main.clearTopologyIdentity({groupId: 'unrelated'});
            const protectedCarrier = WorkerManager.readTopologyIdentity();
            const ownClear = Main.clearTopologyIdentity({groupId: 'g1'});
            const restored = Main.setTopologyIdentity({...carried, onlyIfEmpty: true});
            // A same-Group successor binds before a deferred clear of the earlier lineage lands.
            Main.setTopologyIdentity({generationToken: 't1-successor', groupId: 'g1', workspaceKey: 'main'});
            const staleLineageClear = Main.clearTopologyIdentity({generationToken: 't1', groupId: 'g1'});
            const successorCarrier  = WorkerManager.readTopologyIdentity();
            const lineageClear      = Main.clearTopologyIdentity({generationToken: 't1-successor', groupId: 'g1'});
            Main.setTopologyIdentity({generationToken: 't2', groupId: 'g2', workspaceKey: 'main'});
            const staleRestore = Main.setTopologyIdentity({...carried, onlyIfEmpty: true});
            const newerCarrier = WorkerManager.readTopologyIdentity();
            const closeWithCarrier = Main.closeTopologyWindow();
            Main.clearTopologyIdentity({groupId: 'g2'});
            let closeEffect;
            const closeEvents = [];
            globalThis.setTimeout = fn => {closeEffect = fn; return 1};
            globalThis.close = () => closeEvents.push('close');
            globalThis.closed = false;
            globalThis.location.replace = url => closeEvents.push(url);
            const closeScheduled = Main.closeTopologyWindow();
            const beforeCloseEffect = closeEvents.length;
            closeEffect();
            storage.set('neo-topology-identity', '{not json');
            const malformed = WorkerManager.readTopologyIdentity();
            storage.set('neo-topology-identity', JSON.stringify({groupId: 'g1'}));
            const partial = WorkerManager.readTopologyIdentity();
            const popup = {
                closed        : false,
                innerHeight   : 500,
                outerWidth    : 600,
                document      : {createElement: () => ({}), head: {append() {}}},
                location      : {replace() {}},
                resizeTo() {},
                sessionStorage: {
                    getItem   : key => childStorage.get(key) ?? null,
                    removeItem: key => childStorage.delete(key),
                    setItem   : (key, value) => childStorage.set(key, value)
                }
            };
            globalThis.open       = () => popup;
            globalThis.setTimeout = () => 1;
            Main.openWindows      = {};
            inherited();
            Main.windowOpen({topologyIdentity: {generationToken: 't2', groupId: 'g1', workspaceKey: 'popup:documents'}, url: './popup.html', windowName: 'reserved'});
            const reserved = JSON.parse(childStorage.get('neo-topology-identity'));
            inherited();
            Main.windowOpen({url: './popup.html', windowName: 'plain'});
            const cleared = !childStorage.has('neo-topology-identity');
            console.log(JSON.stringify({accepted, carried, cleared, empty, malformed, partial, reserved,
                foreignClear, protectedCarrier, ownClear, restored, staleRestore, newerCarrier,
                closeWithCarrier, closeScheduled, beforeCloseEffect, closeEvents,
                staleLineageClear, successorCarrier, lineageClear}))
        } else {
            const
                events   = [],
                openArgs = [],
                state    = {
                    closed   : false,
                    height   : 600,
                    effects  : [],
                    published: 0,
                    token    : null,
                    width    : 900,
                    x        : 1355,
                    y        : 215
                };

            const popup = {
                get closed() {
                    if (state.throwClosed) throw new Error('unreachable handle');
                    return state.closed
                },
                get outerHeight() {
                    return state.height
                },
                get outerWidth() {
                    return state.width
                },
                get screenX() {
                    return state.x
                },
                get screenY() {
                    return state.y
                },
                close() {
                    events.push('close');
                    state.closed = true
                },
                focus() {},
                moveTo() {},
                innerHeight: 600,
                Neo: {
                    main: {
                        addon: {
                            WindowPosition: {
                                publishGeometry() {
                                    events.push('publish');
                                    state.published++;
                                    state.effects.push(popup.neoNativeGeometryEffects?.at(-1) ?? null)
                                }
                            }
                        }
                    }
                },
                document: {
                    createElement(tagName) {
                        return {tagName}
                    },
                    head: {
                        append(node) {
                            events.push('scheme');
                            state.stagedMeta = {
                                content: node.content,
                                name   : node.name,
                                tagName: node.tagName
                            }
                        }
                    }
                },
                resizeTo(width, height) {
                    events.push('resize');
                    state.height = height;
                    state.width  = width
                },
                sessionStorage: {
                    setItem(key, value) {
                        events.push('storage');

                        if (scenario === 'cross-origin') {
                            throw new Error('cross-origin storage denied')
                        }

                        state.token = value
                    }
                },
                location: {
                    get href() {return state.replacedUrl},
                    replace(url) {
                        events.push('replace');

                        if (scenario === 'navigation-failure') {
                            throw new Error('navigation rejected')
                        }

                        state.replacedUrl = url
                    }
                }
            };

            globalThis.open = (url, targetName, features) => {
                openArgs.push({features, targetName, url});
                return popup
            };
            globalThis.setTimeout = () => 1;
            Main.openWindows      = {};

            const url = scenario === 'cross-origin'
                ? 'https://other.example.test/popup'
                : './popup.html?mode=tear-out';
            const closesBeforeRoute        = scenario.startsWith('named-close-before-route'),
                  renewNativeRouteOnReload = scenario.startsWith('native-release-closed') ||
                      scenario.startsWith('native-route-reload') || scenario === 'named-close-before-route-renewable';
            const success = Main.windowOpen({
                nativeCapabilities: scenario === 'native-resize-default-denied'
                    ? {close: true}
                    : {close: true, resize: scenario !== 'native-resize-denied'},
                renewNativeRouteOnReload,
                stagedColorScheme: scenario === 'invalid-scheme'
                    ? 'dark light'
                    : scenario === 'missing-scheme'
                        ? undefined
                    : ['navigation-failure', 'same-origin'].includes(scenario) ? 'dark' : null,
                url,
                useTotalHeight: false,
                windowFeatures: 'popup,width=900,height=600',
                windowName    : 'tear-out'
            });
            const route = !closesBeforeRoute && state.token
                ? Main.consumeNativeWindowRoute({targetWindowId: 'child-window', token: state.token, win: popup})
                : null;
            let
                exactCompletion = null,
                closure = null,
                geometry = null,
                retirement = null,
                reload   = null,
                resize   = null;

            if (closesBeforeRoute) {
                state.closed = true;
                exactCompletion = Main.windowClose({names: ['tear-out']});
                closure = {
                    missing: Main.windowClose({names: ['tear-out']}),
                    late   : Main.consumeNativeWindowRoute({targetWindowId: 'late-window', token: state.token, win: popup})
                };
            } else if (scenario === 'native-release-closed-replaced') {
                Main.windowOpen({renewNativeRouteOnReload, url, useTotalHeight: false, windowName: route.windowName});
                const successor = Main.consumeNativeWindowRoute({targetWindowId: 'successor-window', token: state.token, win: popup});

                state.closed = true;
                retirement = {
                    oldHandleIgnored: !Main.windowNativeReleaseClosed(route),
                    predecessorUnknown: await Main.windowNativeIsClosed(route),
                    samePhysicalTarget: openArgs[0].targetName === openArgs[1].targetName,
                    successorStillRegistered: Main.openWindows[route.windowName]?.nativeHandleKey === successor.nativeHandleKey,
                    successorClosed: await Main.windowNativeIsClosed(successor)
                };
            } else if (scenario === 'native-release-closed') {
                const live = Main.windowNativeReleaseClosed(route);
                state.throwClosed = true;
                const unreachable = Main.windowNativeReleaseClosed(route);
                state.throwClosed = false;
                Main.releaseNativeWindowRoute({...route, win: popup});
                state.closed = true;

                const wrongName = Main.windowNativeReleaseClosed({...route, windowName: 'other-window'}),
                      unknownKey = Main.windowNativeReleaseClosed({...route, nativeHandleKey: 'unknown'}),
                      observed = await Promise.all([Main.windowNativeIsClosed(route), Main.windowNativeIsClosed(route)]),
                      stillRegistered = Main.openWindows[route.windowName]?.nativeHandleKey === route.nativeHandleKey;

                retirement = {
                    live,
                    manifest: Main.remote.app.includes('windowNativeReleaseClosed'),
                    observed,
                    released: Main.windowNativeReleaseClosed(route),
                    releasedAgain: Main.windowNativeReleaseClosed(route),
                    stillRegistered,
                    unregistered: await Main.windowNativeIsClosed(route),
                    unknownKey,
                    unreachable,
                    wrongName
                };
            } else if (scenario === 'native-route-reload-replaced-document') {
                const initialToken = state.token;
                popup.document = {};
                reload = {
                    oldRouteClosedBeforeRenewal: await Main.windowNativeClose(route),
                    released: Main.releaseNativeWindowRoute({...route, win: popup}),
                    tokenChanged: state.token !== initialToken
                };
            } else if (renewNativeRouteOnReload) {
                const initialToken = state.token,
                      released     = Main.releaseNativeWindowRoute({...route, win: popup}),
                      renewedToken = state.token,
                      oldRouteClosedBeforeRenewal = await Main.windowNativeClose(route);

                if (scenario === 'native-route-reload-navigated') {
                    state.replacedUrl = state.replacedUrl.replace('mode=tear-out', 'mode=other')
                } else if (scenario === 'native-route-reload-expired') {
                    const expiresAt = Date.now() + Main.nativeRouteTtl;
                    Date.now = () => expiresAt + 1
                } else {
                    state.replacedUrl += '#reloaded'
                }

                if (scenario !== 'native-route-reload-same-document') {
                    popup.document = {}
                }

                const targetWindowId = scenario === 'native-route-reload-old-target' ? route.targetWindowId : 'reloaded-window',
                      win            = scenario === 'native-route-reload-wrong-window' ? {...popup} : popup,
                      renewed        = Main.consumeNativeWindowRoute({targetWindowId, token: renewedToken, win});

                reload = {
                    oldRouteClosedAfterRenewal: await Main.windowNativeClose(route),
                    oldRouteClosedBeforeRenewal,
                    released,
                    renewed,
                    replayed: Main.consumeNativeWindowRoute({targetWindowId: 'third-window', token: renewedToken, win: popup}),
                    staleRelease: Main.releaseNativeWindowRoute({...route, win: popup}),
                    tokenChanged: renewedToken !== initialToken,
                    windowClosed: renewed && await Main.windowNativeClose(renewed)
                };
            } else if (scenario === 'native-close-observation') {
                globalThis.setTimeout = callback => nativeTimeout(callback, 0);
                const initialToken = state.token;
                Main.releaseNativeWindowRoute({...route, win: popup});
                closure = {
                    open: await Main.windowNativeIsClosed({nativeHandleKey: route.nativeHandleKey}),
                    unknown: await Main.windowNativeIsClosed({nativeHandleKey: 'unknown'}),
                    missing: await Main.windowNativeIsClosed({}),
                    tokenChanged: state.token !== initialToken
                };
                state.throwClosed = true;
                closure.unreachable = await Main.windowNativeIsClosed({nativeHandleKey: route.nativeHandleKey});
                state.throwClosed = false;
                state.closed = true;
                closure.closed = await Main.windowNativeIsClosed({nativeHandleKey: route.nativeHandleKey});
                Main.windowOpen({url, useTotalHeight: false, windowName: 'tear-out'});
                closure.superseded = await Main.windowNativeIsClosed({nativeHandleKey: route.nativeHandleKey})
            } else if (scenario === 'native-move-effect') {
                popup.moveTo = (x, y) => { state.x = x; state.y = y };
                exactCompletion = await Main.windowNativeMoveTo({
                    ...route, x: 420, y: 320,
                    nativeEffect: {transactionId: 'transaction-1', effectId: 'effect-1'}
                });
                geometry = {markerRetired: !Object.hasOwn(popup, 'neoNativeGeometryEffects')}
            } else if (scenario === 'native-focus-stale') {
                popup.document = {hasFocus: () => true};
                popup.focus    = () => Main.releaseNativeWindowRoute({
                    nativeHandleKey: route.nativeHandleKey,
                    targetWindowId : route.targetWindowId,
                    win            : popup
                });
                globalThis.setTimeout = callback => {
                    return nativeTimeout(callback, 0)
                };
                exactCompletion = await Main.windowNativeFocus(route)
            } else if (scenario === 'native-move-stale') {
                popup.moveTo = (x, y) => {
                    state.x = x;
                    state.y = y;
                    Main.releaseNativeWindowRoute({
                        nativeHandleKey: route.nativeHandleKey,
                        targetWindowId : route.targetWindowId,
                        win            : popup
                    })
                };
                exactCompletion = await Main.windowNativeMoveTo({...route, x: 420, y: 320})
            } else if (scenario === 'native-close' || scenario === 'native-close-deferred') {
                // The verified close: a platform that keeps the window (an OS titlebar drag still
                // holding it) answers false and keeps the route for the caller's retry; one that closes
                // answers true and retires the entry.
                popup.close = () => {
                    events.push('close');
                    scenario === 'native-close' && (state.closed = true)
                };
                globalThis.setTimeout = callback => {
                    return nativeTimeout(callback, 0)
                };
                exactCompletion = await Main.windowNativeClose(route)
            } else if (
                scenario === 'native-resize' ||
                scenario === 'native-resize-default-denied' ||
                scenario === 'native-resize-denied'
            ) {
                resize = {
                    admitted: await Main.windowNativeResizeTo({
                        height         : 320,
                        nativeHandleKey: route?.nativeHandleKey,
                        targetWindowId : 'child-window',
                        width          : 420
                    }),
                    forged: await Main.windowNativeResizeTo({
                        height         : 200,
                        nativeHandleKey: 'forged-handle',
                        targetWindowId : 'child-window',
                        width          : 200
                    }),
                    invalid: await Main.windowNativeResizeTo({
                        height         : 0,
                        nativeHandleKey: route?.nativeHandleKey,
                        targetWindowId : 'child-window',
                        width          : 420
                    })
                };
                geometry = {
                    admitted: Main.windowNativeGetGeometry({
                        nativeHandleKey: route?.nativeHandleKey,
                        targetWindowId : 'child-window'
                    }),
                    forged: Main.windowNativeGetGeometry({
                        nativeHandleKey: 'forged-handle',
                        targetWindowId : 'child-window'
                    })
                }
            }

            console.log(JSON.stringify({
                closed   : state.closed,
                closure,
                events,
                effects: state.effects,
                exactCompletion,
                geometry,
                hasEntry : Object.hasOwn(Main.openWindows, 'tear-out'),
                height   : state.height,
                openArgs,
                published: state.published,
                reload,
                replacedUrl: state.replacedUrl ?? null,
                resize,
                retirement,
                route,
                stagedMeta: state.stagedMeta ?? null,
                success,
                tokenMinted: Boolean(state.token),
                width    : state.width
            }))
        }
    `;
    const {stdout} = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
        cwd     : REPO_ROOT,
        encoding: 'utf8',
        timeout : 15_000
    });

    return JSON.parse(stdout.trim().split('\n').at(-1))
}

test.describe('Workstation popup canvas bootstrap (#16092, #16113)', () => {
    test('Workstation resolves one parser-blocking active-theme canvas before MicroLoader', async () => {
        const
            [source, configSource, bootstrapSource] = await Promise.all([
                readFile(WORKSTATION_HTML_PATH, 'utf8'),
                readFile(WORKSTATION_CONFIG_PATH, 'utf8'),
                readFile(WORKSTATION_SCRIPT_PATH, 'utf8')
            ]),
            config   = JSON.parse(configSource),
            contract = inspectWorkstationBootstrap(source),
            dark     = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-blue-slate-dark'),
            light    = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-blue-slate-light');

        expect(config.themes).toEqual(['neo-theme-blue-slate-dark', 'neo-theme-blue-slate-light']);
        expect(Object.keys(dark.bootstrap.schemes)).toEqual(config.themes);
        expect(dark.bootstrap.defaultTheme).toBe(config.themes[0]);
        expect(contract.metaCount, 'the runtime script owns the only color-scheme meta').toBe(0);
        expect(contract.bootstrapCount).toBe(1);
        expect(contract.directHead).toBe(true);
        expect(contract.parserBlocking).toBe(true);
        expect(contract.loaderCount).toBe(1);
        expect(contract.scriptStart).toBeLessThan(contract.loaderOffset);
        expect(contract.ordered).toBe(true);
        expect(contract.valid).toBe(true);
        expect(dark).toEqual({
            bootstrap: {
                colorScheme : 'dark',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-dark'
            },
            frozen       : true,
            metas        : [{content: 'dark', name: 'color-scheme', tagName: 'meta'}],
            schemesFrozen: true
        });
        expect(light).toEqual({
            bootstrap: {
                colorScheme : 'light',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-light'
            },
            frozen       : true,
            metas        : [{content: 'light', name: 'color-scheme', tagName: 'meta'}],
            schemesFrozen: true
        })
    });

    test('Workstation bootstrap rejects removal, duplication, late placement, scheme lists, and arbitrary themes', async () => {
        const
            [source, bootstrapSource] = await Promise.all([
                readFile(WORKSTATION_HTML_PATH, 'utf8'),
                readFile(WORKSTATION_SCRIPT_PATH, 'utf8')
            ]),
            contract  = inspectWorkstationBootstrap(source),
            script    = source.slice(contract.scriptStart, contract.scriptEnd),
            mutations = {
                afterLoader: source
                    .replace(script, '')
                    .replace(MICRO_LOADER_SCRIPT, `${MICRO_LOADER_SCRIPT}\n    ${script}`),
                duplicate: source.replace(script, `${script}\n    ${script}`),
                inline   : source.replace(script, `<script>${bootstrapSource}</script>`),
                removal  : source.replace(script, '')
            };

        expect(Object.fromEntries(Object.entries(mutations).map(([name, html]) => [
            name,
            validatesWorkstationBootstrap(html, bootstrapSource)
        ]))).toEqual({
            afterLoader: false,
            duplicate  : false,
            inline     : false,
            removal    : false
        });
        expect(validatesWorkstationBootstrap(source,
            bootstrapSource.replace(DARK_SCHEME_MAPPING, "'neo-theme-blue-slate-dark': 'dark light'"))).toBe(false);
        expect(runWorkstationBootstrap(bootstrapSource, '').bootstrap)
            .toEqual({
                colorScheme : 'dark',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-dark'
            });
        expect(runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-candidate').bootstrap)
            .toEqual({
                colorScheme : 'dark',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-dark'
            });
        expect(runWorkstationBootstrap(bootstrapSource, '?theme=dark%20light').bootstrap)
            .toEqual({
                colorScheme : 'dark',
                defaultTheme: 'neo-theme-blue-slate-dark',
                schemes     : {'neo-theme-blue-slate-dark': 'dark', 'neo-theme-blue-slate-light': 'light'},
                theme       : 'neo-theme-blue-slate-dark'
            })
    });

    test('a launcher in another theme carries its scheme, and the URL the App Worker reads is canonical', async () => {
        const
            bootstrapSource = await readFile(WORKSTATION_SCRIPT_PATH, 'utf8'),
            light           = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-neo-light&tour=off'),
            dark            = runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-neo-dark');

        // The Portal's launcher carries its own theme class: a light Portal must open Workstation light
        expect(light.bootstrap.theme).toBe('neo-theme-blue-slate-light');
        expect(light.metas).toEqual([{content: 'light', name: 'color-scheme', tagName: 'meta'}]);
        expect(light.replacedUrl, 'the rewrite keeps the other query fields and the hash')
            .toBe('/apps/workstation/index.html?theme=neo-theme-blue-slate-light&tour=off#/home');
        expect(dark.bootstrap.theme).toBe('neo-theme-blue-slate-dark');
        expect(dark.replacedUrl).toBe('/apps/workstation/index.html?theme=neo-theme-blue-slate-dark#/home');
        expect(runWorkstationBootstrap(bootstrapSource, '?theme=neo-theme-blue-slate-light').replacedUrl,
            'a class Workstation wears is already canonical').toBeUndefined()
    });

    test('MicroLoader resolves the carried theme the Workstation viewport starts in', async () => {
        await expect(runWorkstationStartThemeProbe()).resolves.toEqual({
            dark      : 'neo-theme-blue-slate-dark',
            invalid   : 'neo-theme-blue-slate-dark',
            light     : 'neo-theme-blue-slate-light',
            missing   : 'neo-theme-blue-slate-dark',
            schemeList: 'neo-theme-blue-slate-dark'
        })
    });
});

/**
 * @summary Pins exact native-window authority staging and persisted-document cache retirement.
 */
test.describe('Neo.Main native window routes (#15396)', () => {
    test('same-origin open stages the route before final navigation and admits the exact popup', async () => {
        const result = await runNativeWindowRouteProbe('same-origin');

        expect(result.success).toBe(true);
        expect(result.openArgs).toHaveLength(1);
        expect(result.openArgs[0].url).toBe('about:blank');
        expect(result.events).toEqual(['scheme', 'storage', 'replace']);
        expect(result.stagedMeta).toEqual({content: 'dark', name: 'color-scheme', tagName: 'meta'});
        expect(result.replacedUrl).toBe('https://owner.example.test/apps/demo/popup.html?mode=tear-out');
        expect(result.hasEntry).toBe(true);
        expect(result.route).toMatchObject({
            capabilities  : {close: true, focus: true, position: true, resize: true},
            ownerWindowId : expect.any(String),
            targetWindowId: 'child-window'
        })
    });

    test('an admitted placement publishes its effect identity and removes it before a later free move', async () => {
        const result = await runNativeWindowRouteProbe('native-move-effect');
        expect(result.exactCompletion).toBe(true);
        expect(result.effects).toEqual([{transactionId: 'transaction-1', effectId: 'effect-1'}]);
        expect(result.geometry.markerRetired).toBe(true)
    });

    test('resize authority verifies exact outer dimensions and publishes the observed target geometry', async () => {
        const result = await runNativeWindowRouteProbe('native-resize');

        expect(result.resize).toEqual({admitted: true, forged: false, invalid: false});
        expect(result.geometry).toEqual({
            admitted: {height: 320, width: 420, x: 1355, y: 215},
            forged  : null
        });
        expect(result.route.capabilities.resize).toBe(true);
        expect({height: result.height, width: result.width}).toEqual({height: 320, width: 420});
        expect(result.published).toBe(1);
        expect(result.events).toEqual(['storage', 'replace', 'resize', 'publish'])
    });

    test('resize remains unavailable when the owner did not grant it', async () => {
        const result = await runNativeWindowRouteProbe('native-resize-denied');

        expect(result.route.capabilities.resize).toBe(false);
        expect(result.resize).toEqual({admitted: false, forged: false, invalid: false});
        expect({height: result.height, width: result.width}).toEqual({height: 600, width: 900});
        expect(result.published).toBe(0);
        expect(result.events).toEqual(['storage', 'replace'])
    });

    test('resize remains least-authority when the owner omits the capability', async () => {
        const result = await runNativeWindowRouteProbe('native-resize-default-denied');

        expect(result.route.capabilities.resize).toBe(false);
        expect(result.resize).toEqual({admitted: false, forged: false, invalid: false});
        expect({height: result.height, width: result.width}).toEqual({height: 600, width: 900});
        expect(result.published).toBe(0);
        expect(result.events).toEqual(['storage', 'replace'])
    });

    test('focus and move reject a predecessor completion after its exact route is invalidated', async () => {
        const [focus, move] = await Promise.all([
            runNativeWindowRouteProbe('native-focus-stale'),
            runNativeWindowRouteProbe('native-move-stale')
        ]);

        expect(focus.exactCompletion).toBe(false);
        expect(move.exactCompletion).toBe(false)
    });

    test('same-origin navigation failure retires the grant, registry entry, and popup', async () => {
        const result = await runNativeWindowRouteProbe('navigation-failure');

        expect(result.success).toBe(false);
        expect(result.openArgs[0].url).toBe('about:blank');
        expect(result.events).toEqual(['scheme', 'storage', 'replace', 'close']);
        expect(result.stagedMeta).toEqual({content: 'dark', name: 'color-scheme', tagName: 'meta'});
        expect(result.closed).toBe(true);
        expect(result.hasEntry).toBe(false);
        expect(result.route).toBeNull()
    });

    test('physical closure remains observable after control-route release without confusing reload or a successor', async () => {
        const result = await runNativeWindowRouteProbe('native-close-observation');

        expect(result.closure).toEqual({open: false, unknown: null, missing: null, unreachable: null, closed: true, superseded: null, tokenChanged: false})
    });

    test('an already-closed popup without a bound route acknowledges retirement only when opted in', async () => {
        const [renewable, legacy] = await Promise.all([
            runNativeWindowRouteProbe('named-close-before-route-renewable'),
            runNativeWindowRouteProbe('named-close-before-route-legacy')
        ]);

        expect(renewable.exactCompletion).toBe(true);
        expect(legacy.exactCompletion).toBe(false);
        for (const result of [renewable, legacy]) {
            expect(result.route).toBeNull();
            expect(result.tokenMinted).toBe(true);
            expect(result.closure).toEqual({missing: false, late: null});
            expect(result.hasEntry).toBe(false);
            expect(result.events).not.toContain('close')
        }
    });

    test('only an explicit exact release forgets the confirmed closed popup', async () => {
        const {events, hasEntry, retirement} = await runNativeWindowRouteProbe('native-release-closed');

        expect(retirement).toEqual({
            live           : false,
            manifest       : true,
            observed       : [true, true],
            released       : true,
            releasedAgain  : false,
            stillRegistered: true,
            unregistered   : null,
            unknownKey     : false,
            unreachable    : false,
            wrongName      : false
        });
        expect(hasEntry).toBe(false);
        expect(events).not.toContain('close')
    });

    test('a stale handle cannot release a same-name successor even after the successor closes', async () => {
        const {events, hasEntry, retirement} = await runNativeWindowRouteProbe('native-release-closed-replaced');

        expect(retirement).toEqual({
            oldHandleIgnored        : true,
            predecessorUnknown      : null,
            samePhysicalTarget      : true,
            successorStillRegistered: true,
            successorClosed         : true
        });
        expect(hasEntry).toBe(true);
        expect(events).not.toContain('close')
    });

    test('an opted-in popup renews its route on reload and only the new target can close it', async () => {
        const {route, reload, closed, hasEntry} = await runNativeWindowRouteProbe('native-route-reload');

        expect(route.windowName).toBe('tear-out');
        expect(reload).toEqual({
            oldRouteClosedAfterRenewal : false,
            oldRouteClosedBeforeRenewal: false,
            released                   : true,
            renewed                    : {...route, targetWindowId: 'reloaded-window'},
            replayed                   : null,
            staleRelease               : false,
            tokenChanged               : true,
            windowClosed               : true
        });
        expect(closed).toBe(true);
        expect(hasEntry).toBe(false)
    });

    test('replacing a popup document also invalidates its control route without pagehide', async () => {
        const {reload, closed} = await runNativeWindowRouteProbe('native-route-reload-replaced-document');

        expect(reload).toEqual({oldRouteClosedBeforeRenewal: false, released: true, tokenChanged: false});
        expect(closed).toBe(false)
    });

    for (const scenario of ['expired', 'navigated', 'old-target', 'same-document', 'wrong-window']) {
        test(`an opted-in popup rejects a ${scenario} reload grant`, async () => {
            const {reload, closed} = await runNativeWindowRouteProbe(`native-route-reload-${scenario}`);

            expect(reload.tokenChanged).toBe(true);
            expect(reload.renewed).toBeNull();
            expect(closed).toBe(false)
        })
    }

    test('a native close is the VERIFIED outcome: a deferred close answers false and keeps the route, a done close retires the entry', async () => {
        // Before this contract `windowNativeClose` returned true for the attempt and dropped the route at
        // once, so a popup the OS still held by its titlebar read as closed while it stood on screen —
        // and the retirement retry that relies on the route had nothing left to retry with.
        const [deferred, done] = await Promise.all([
            runNativeWindowRouteProbe('native-close-deferred'),
            runNativeWindowRouteProbe('native-close')
        ]);

        expect(deferred.events, 'the close was asked for').toContain('close');
        expect(deferred.exactCompletion, 'a window that is still there is not closed').toBe(false);
        expect(deferred.closed).toBe(false);
        expect(deferred.hasEntry, 'the route survives for the retry').toBe(true);

        expect(done.exactCompletion).toBe(true);
        expect(done.closed).toBe(true);
        expect(done.hasEntry, 'a verified close retires the entry').toBe(false)
    });

    test('cross-origin open preserves direct browser navigation and exposes no native route', async () => {
        const result = await runNativeWindowRouteProbe('cross-origin');

        expect(result.success).toBe(true);
        expect(result.openArgs[0].url).toBe('https://other.example.test/popup');
        expect(result.events).toEqual(['storage']);
        expect(result.stagedMeta).toBeNull();
        expect(result.closed).toBe(false);
        expect(result.replacedUrl).toBeNull();
        expect(result.tokenMinted).toBe(false);
        expect(result.route).toBeNull();
        expect(result.hasEntry).toBe(true)
    });

    test('#16113 invalid staged schemes preserve route navigation without touching the blank document', async () => {
        const result = await runNativeWindowRouteProbe('invalid-scheme');

        expect(result.success).toBe(true);
        expect(result.events).toEqual(['storage', 'replace']);
        expect(result.stagedMeta).toBeNull();
        expect(result.route).toMatchObject({targetWindowId: 'child-window'})
    });

    test('#16113 removing the staged scheme exposes an unstyled blank interval before final navigation', async () => {
        const result = await runNativeWindowRouteProbe('missing-scheme');

        expect(result.success).toBe(true);
        expect(result.openArgs[0].url).toBe('about:blank');
        expect(result.events).toEqual(['storage', 'replace']);
        expect(result.stagedMeta).toBeNull();
        expect(result.replacedUrl).toBe('https://owner.example.test/apps/demo/popup.html?mode=tear-out')
    });

    test('persisted pagehide permanently retires the preserved realm instead of consuming a fresh grant', async () => {
        const result = await runNativeWindowRouteProbe('persisted-pagehide');

        expect(result.firstHandle).toBe('handle-token-a');
        expect(result.secondHandle).toBeNull();
        expect(result.consumed.map(item => item.token)).toEqual(['token-a']);
        expect(result.released).toEqual(['handle-token-a']);
        expect(result.remainingToken).toBe('token-b')
    });

    test('the topology identity rides the native route carrier: read on boot, written back, reserved for a staged child, cleared when nothing was reserved', async () => {
        const result = await runNativeWindowRouteProbe('topology-identity');

        expect(result.empty, 'no carrier yet: the worker mints').toEqual({});
        expect(result.accepted).toBe(true);
        expect(result.carried, 'the next page load presents what the worker wrote back').toEqual({generationToken: 't1', groupId: 'g1', workspaceKey: 'main'});
        expect(result.malformed, 'a broken record boots a fresh root').toEqual({});
        expect(result.partial, 'an incomplete record boots a fresh root').toEqual({});
        expect(result.reserved, 'the staged child carries the slot its opener reserved').toEqual({generationToken: 't2', groupId: 'g1', workspaceKey: 'popup:documents'});
        expect(result.cleared, 'a child opened without a reservation boots as its own root').toBe(true);
        expect(result.foreignClear).toBe(false);
        expect(result.protectedCarrier).toEqual(result.carried);
        expect(result.ownClear).toBe(true);
        expect(result.restored, 'a partial close can compensate an emptied carrier').toBe(true);
        expect(result.staleLineageClear, 'a clear naming an earlier lineage is refused').toBe(false);
        expect(result.successorCarrier, 'and the same-Group successor keeps its carrier').toEqual(
            {generationToken: 't1-successor', groupId: 'g1', workspaceKey: 'main'});
        expect(result.lineageClear, 'the lineage it names still clears').toBe(true);
        expect(result.staleRestore, 'compensation cannot overwrite a newer Group').toBe(false);
        expect(result.newerCarrier.groupId).toBe('g2');
        expect(result.closeWithCarrier).toBe(false);
        expect(result.closeScheduled).toBe(true);
        expect(result.beforeCloseEffect, 'the reply precedes the close effect').toBe(0);
        expect(result.closeEvents).toEqual(['close', 'about:blank'])
    })
});
