/**
 * @file test/playwright/unit/examples/component/juliaAtlas/AtlasCoordinator.spec.mjs
 * @summary Verifies SharedWorker multi-window coordination in `AtlasCoordinator`:
 * `!isSharedWorker` fallback, popup placement & blocked-popup non-blocking hint, `'split' -> 'mandelbrot'`
 * mode transition without unmount, same-`CanvasGroup` vs cross-`CanvasGroup` mirror sync, theme propagation,
 * abrupt disconnect recovery, re-docking, and multi-tab session isolation.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasCoordinatorTest'}});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import AtlasCoordinator from '../../../../../../examples/component/juliaAtlas/AtlasCoordinator.mjs';
import StateProvider    from '../../../../../../src/state/Provider.mjs';

/**
 * @summary Builds a lightweight mock owner viewport with reactive `StateProvider` and stub `AtlasCanvas`.
 * @param {Object} opts
 * @returns {Object}
 */
function createMockOwner(opts={}) {
    const
        windowId  = opts.windowId || 'win-a',
        refreshes = [],
        pushed    = [],
        resets    = [];

    const provider = Neo.create(StateProvider, {
        data: {
            detached  : false,
            launchHint: ''
        }
    });

    const canvas = {
        isCanvasReady: true,
        mode         : 'split',
        resolveColorScheme() {
            return view.theme.endsWith('light') ? 'light' : 'dark'
        },
        async resetViews(data) {
            resets.push(data)
        },
        async setAtlasState(delta) {
            pushed.push({...delta})
        }
    };

    const view = {
        controller: {
            applied: [],
            applySnapshot(snap, fromCoord) {
                this.applied.push({fromCoord, snap})
            },
            getReference(name) {
                return name === 'atlas-canvas' ? canvas : null
            },
            refreshSnapshot() {
                refreshes.push(Date.now())
            }
        },
        isDestroyed: false,
        theme      : opts.theme || 'neo-theme-julia-dark',
        windowId,
        getStateProvider() {
            return provider
        },
        getTheme() {
            return this.theme
        }
    };

    return {canvas, provider, pushed, refreshes, resets, view}
}

/**
 * @summary Builds a lightweight mock Window B companion viewport.
 * @param {Object} opts
 * @returns {Object}
 */
function createMockCompanion(opts={}) {
    const
        windowId      = opts.windowId || 'win-b',
        ownerWindowId = opts.ownerWindowId || 'win-a',
        pushed        = [],
        resets        = [];

    const provider = Neo.create(StateProvider, {
        data: {
            cLabel        : '',
            classification: '',
            connected     : null,
            juliaZoomLabel: 'J 1.0×',
            probeLabel    : '',
            walking       : false
        }
    });

    const canvas = {
        isCanvasReady: opts.isCanvasReady !== false,
        mode         : 'julia',
        async getSnapshot() {
            return opts.snap || null
        },
        async resetViews(data) {
            resets.push(data)
        },
        async setAtlasState(delta) {
            pushed.push({...delta})
        }
    };

    const view = {
        isDestroyed: false,
        ownerWindowId,
        theme      : opts.theme || 'neo-theme-julia-dark',
        windowId,
        down(selector) {
            return selector?.reference === 'atlas-canvas' ? canvas : null
        },
        getStateProvider() {
            return provider
        }
    };

    return {canvas, provider, pushed, resets, view}
}

test.describe('Neo.examples.component.juliaAtlas.AtlasCoordinator', () => {
    let origMain, origWorker;

    test.beforeEach(() => {
        origMain   = Neo.Main;
        origWorker = Neo.currentWorker;
        AtlasCoordinator.sessions.clear();
        AtlasCoordinator.windows.clear()
    });

    test.afterEach(() => {
        AtlasCoordinator.sessions.clear();
        AtlasCoordinator.windows.clear();
        Neo.Main          = origMain;
        Neo.currentWorker = origWorker
    });

    test('guards detachJulia when !isSharedWorker and sets non-blocking launchHint when popup is blocked', async () => {
        const openCalls = [];
        const owner     = createMockOwner({windowId: 'win-1'});

        Neo.Main = {
            async getWindowData() {
                return {
                    innerHeight: 780,
                    innerWidth : 1200,
                    outerWidth : 1200,
                    screen     : {availHeight: 1000, availLeft: 0, availTop: 0, availWidth: 1600},
                    screenLeft : 40,
                    screenTop  : 50
                }
            },
            async windowOpen(payload) {
                openCalls.push(payload);
                return false
            }
        };

        // Dedicated worker mode -> refused without opening
        Neo.currentWorker = {isSharedWorker: false};
        AtlasCoordinator.registerOwner(owner.view);
        expect(await AtlasCoordinator.detachJulia(owner.view)).toBe(false);
        expect(openCalls).toHaveLength(0);

        // SharedWorker mode with blocked popup -> stays 'split' and sets non-blocking hint
        Neo.currentWorker = {isSharedWorker: true};
        expect(await AtlasCoordinator.detachJulia(owner.view)).toBe(false);
        expect(openCalls).toHaveLength(1);
        expect(openCalls[0].url).toContain('view=julia');
        expect(openCalls[0].url).toContain('ownerWindowId=win-1');
        expect(openCalls[0].stagedColorScheme).toBe('dark');
        expect(owner.canvas.mode).toBe('split');
        expect(owner.provider.getData('detached')).toBe(false);
        expect(owner.provider.getData('launchHint')).toContain('Popup blocked');

        owner.provider.destroy()
    });

    test('couples same-CanvasGroup windows cleanly, syncs theme & HUD, and restores split on disconnect or redock', async () => {
        const closeCalls = [];
        const openCalls  = [];
        const owner      = createMockOwner({windowId: 'win-a'});
        const companion  = createMockCompanion({ownerWindowId: 'win-a', windowId: 'win-b'});

        Neo.currentWorker = {
            canvasGroups  : {windows: new Map([['win-a', 'grp-1'], ['win-b', 'grp-1']])},
            isDeparture   : () => false,
            isSharedWorker: true
        };
        Neo.Main = {
            async getWindowData() {
                return {innerHeight: 800, innerWidth: 1200, outerWidth: 1200, screen: {availHeight: 1000, availLeft: 0, availTop: 0, availWidth: 1800}, screenLeft: 20, screenTop: 30}
            },
            async windowClose(data) {
                closeCalls.push(data);
                return true
            },
            async windowOpen(data) {
                openCalls.push(data);
                return true
            }
        };

        AtlasCoordinator.registerOwner(owner.view);
        AtlasCoordinator.syncState('win-a', {ci: 0.7448, cr: -0.1225, maxIter: 180, palette: 'campanile'});

        expect(await AtlasCoordinator.detachJulia(owner.view)).toBe(true);
        expect(openCalls).toHaveLength(1);

        // Window B connects -> Window A transitions to 'mandelbrot' without unmount
        AtlasCoordinator.registerCompanion(companion.view);
        expect(owner.canvas.mode).toBe('mandelbrot');
        expect(owner.provider.getData('detached')).toBe(true);
        expect(companion.pushed).toHaveLength(0); // same CanvasGroup -> no redundant mirror push

        // Owner snapshot sync updates Window B HUD without redundant canvas push
        AtlasCoordinator.syncSnapshot('win-a', {
            ci             : 0.355,
            classification : 'Cantor dust · Critical orbit escapes at n = 12',
            connected      : false,
            cr             : 0.355,
            juliaZoom      : 2.5,
            mandelbrotZoom : 1.0,
            probeBounded   : false,
            probeEscapeStep: 9,
            probeZi        : 0.1,
            probeZr        : -0.2,
            walking        : false
        });
        expect(companion.provider.getData('classification')).toContain('Cantor dust');
        expect(companion.provider.getData('cLabel')).toContain('0.3550');
        expect(companion.provider.getData('juliaZoomLabel')).toBe('J 2.5×');
        expect(companion.provider.getData('probeLabel')).toContain('escapes n = 9');
        expect(companion.pushed).toHaveLength(0);

        // Theme sync propagates directly to companion viewport
        AtlasCoordinator.syncTheme('win-a', 'neo-theme-julia-light');
        expect(companion.view.theme).toBe('neo-theme-julia-light');

        // Abrupt disconnect of Window B restores Window A to 'split' mode
        AtlasCoordinator.onDisconnect({windowId: 'win-b'});
        expect(owner.canvas.mode).toBe('split');
        expect(owner.provider.getData('detached')).toBe(false);
        expect(owner.refreshes.length).toBeGreaterThan(0);

        // Re-attach and re-dock explicitly -> closes popup cleanly
        AtlasCoordinator.registerCompanion(companion.view);
        expect(owner.canvas.mode).toBe('mandelbrot');
        await AtlasCoordinator.redockJulia('win-a');
        expect(owner.canvas.mode).toBe('split');
        expect(owner.provider.getData('detached')).toBe(false);
        expect(closeCalls).toEqual([{names: ['julia-atlas-plane-win-a'], windowId: 'win-a'}]);

        owner.provider.destroy();
        companion.provider.destroy()
    });

    test('mirrors math state and resets across separate CanvasGroups and isolates multi-tab sessions', async () => {
        const closeCalls = [];
        const ownerA     = createMockOwner({windowId: 'tab-a'});
        const compA      = createMockCompanion({ownerWindowId: 'tab-a', windowId: 'tab-a-j'});
        const ownerB     = createMockOwner({windowId: 'tab-b'});

        Neo.currentWorker = {
            canvasGroups  : {windows: new Map([['tab-a', 'grp-1'], ['tab-a-j', 'grp-2'], ['tab-b', 'grp-3']])},
            isDeparture   : (err, winId) => err?.message === `departed:${winId}`,
            isSharedWorker: true
        };
        Neo.Main = {
            async windowClose(data) {
                closeCalls.push(data);
                if (data.windowId === 'tab-a') {
                    throw new Error('departed:tab-a')
                }
                return true
            }
        };

        AtlasCoordinator.registerOwner(ownerA.view);
        AtlasCoordinator.registerOwner(ownerB.view);
        AtlasCoordinator.syncState('tab-a', {ci: 1, cr: 0, maxIter: 320, palette: 'blueprint'});
        AtlasCoordinator.registerCompanion(compA.view);

        // Cross-group companion immediately receives initial mirrored math state
        expect(compA.pushed).toHaveLength(1);
        expect(compA.pushed[0]).toMatchObject({ci: 1, cr: 0, maxIter: 320, palette: 'blueprint'});

        // Subsequent owner state and snapshot updates mirror to cross-group companion
        AtlasCoordinator.syncState('tab-a', {showOrbits: false});
        expect(compA.pushed.at(-1)).toEqual({showOrbits: false});

        await AtlasCoordinator.resetCompanionView('tab-a');
        expect(compA.resets).toEqual([{scope: 'surface'}]);

        // Companion probe interaction relays back to owner HUD and mirrors probe coords in cross-group mode
        AtlasCoordinator.syncCompanionSnapshot('tab-a', {
            ci             : 1,
            classification : 'No escape within 320 iterations',
            connected      : null,
            cr             : 0,
            juliaZoom      : 1.5,
            mandelbrotZoom : 1.0,
            probeBounded   : true,
            probeEscapeStep: null,
            probeZi        : -0.4,
            probeZr        : 0.5,
            walking        : false
        });
        expect(ownerA.view.controller.applied).toHaveLength(1);
        expect(ownerA.view.controller.applied[0].fromCoord).toBe(true);
        expect(ownerA.pushed.at(-1)).toEqual({probeZi: -0.4, probeZr: 0.5});

        // Owner A departure safely ignores departure error and leaves Tab B intact
        AtlasCoordinator.unregisterWindow('tab-a');
        expect(closeCalls).toEqual([{names: ['julia-atlas-plane-tab-a'], windowId: 'tab-a'}]);
        expect(AtlasCoordinator.sessions.has('tab-a')).toBe(false);
        expect(AtlasCoordinator.sessions.has('tab-b')).toBe(true);

        ownerA.provider.destroy();
        compA.provider.destroy();
        ownerB.provider.destroy()
    });
});
