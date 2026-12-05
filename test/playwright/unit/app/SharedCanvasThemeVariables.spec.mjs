/**
 * @file test/playwright/unit/app/SharedCanvasThemeVariables.spec.mjs
 * @summary Unit tests for the CSS theme-variable bridge across `Neo.app.SharedCanvas`, `Neo.canvas.Base`,
 * `Neo.app.header.Canvas`, and Portal canvas hosts/renderers.
 */

import {setup} from '../../setup.mjs';

const appName = 'SharedCanvasThemeVariablesTest';

setup({appConfig: {name: appName}});

import {test, expect}       from '@playwright/test';
import Neo                  from '../../../../src/Neo.mjs';
import * as core            from '../../../../src/core/_export.mjs';
import SharedCanvas         from '../../../../src/app/SharedCanvas.mjs';
import HeaderCanvas         from '../../../../src/app/header/Canvas.mjs';
import CanvasBase           from '../../../../src/canvas/Base.mjs';
import Container            from '../../../../src/container/Base.mjs';
import HeroCanvas           from '../../../../apps/portal/view/home/parts/hero/Canvas.mjs';
import FooterCanvas         from '../../../../apps/portal/view/home/FooterCanvas.mjs';
import ServicesCanvas       from '../../../../apps/portal/view/services/Canvas.mjs';
import PortalTimelineCanvas from '../../../../apps/portal/view/content/TimelineCanvas.mjs';
import timelineRenderer     from '../../../../apps/portal/canvas/TimelineCanvas.mjs';

const WINDOW_ID = 'shared-canvas-theme-vars-window';

/**
 * @class Neo.test.app.SharedCanvasThemeVariables.Host
 * @extends Neo.app.SharedCanvas
 */
class ThemeHost extends SharedCanvas {
    static config = {
        className         : 'Neo.test.app.SharedCanvasThemeVariables.Host',
        monitorSize       : false,
        offscreen         : false,
        rendererClassName : 'Neo.test.app.SharedCanvasThemeVariables.Renderer',
        rendererImportPath: null,
        themeVariables    : {
            colors: ['--test-primary', '--test-accent'],
            values: ['--test-opacity']
        }
    }

    buildThemePalette({colors, values}) {
        if (!colors || Object.keys(colors).length === 0) {
            return null
        }

        return {
            primary: colors['--test-primary'],
            accent : colors['--test-accent'],
            opacity: values?.['--test-opacity']
        }
    }
}

ThemeHost = Neo.setupClass(ThemeHost);

/**
 * @class Neo.test.app.SharedCanvasThemeVariables.BaseRenderer
 * @extends Neo.canvas.Base
 */
class BaseRenderer extends CanvasBase {
    static colors = {
        dark : {primary: '#111111', secondary: '#222222'},
        light: {primary: '#eeeeee', secondary: '#dddddd'}
    }

    static config = {
        className: 'Neo.test.app.SharedCanvasThemeVariables.BaseRenderer'
    }

    resourceUpdates = []

    updateResources(width, height) {
        this.resourceUpdates.push([width, height])
    }
}

BaseRenderer = Neo.setupClass(BaseRenderer);

test.describe('SharedCanvas theme variable resolution & renderer palette bridging', () => {
    let originalMain, originalGetAddon, originalApp, calls, renderer, instances;

    test.beforeEach(() => {
        calls            = [];
        instances        = [];
        originalMain     = Neo.main;
        originalGetAddon = Neo.currentWorker.getAddon;
        originalApp      = Neo.apps[WINDOW_ID];

        renderer = {
            clearGraph: async data => {calls.push(['clearGraph', data])},
            initGraph : async data => {calls.push(['initGraph',  data])},
            pause     : data       => {calls.push(['pause',      data])},
            resume    : data       => {calls.push(['resume',     data])},
            setLook   : data       => {calls.push(['setLook',    data])},
            setPalette: data       => {calls.push(['setPalette', data])},
            setTheme  : data       => {calls.push(['setTheme',   data])}
        };

        Neo.ns('Neo.test.app.SharedCanvasThemeVariables', true).Renderer = renderer;
        Neo.apps[WINDOW_ID] = {on() {}, un() {}};
    });

    test.afterEach(() => {
        for (const instance of instances) {
            !instance.isDestroyed && instance.destroy()
        }

        Neo.main                     = originalMain;
        Neo.currentWorker.getAddon   = originalGetAddon;

        if (originalApp === undefined) {
            delete Neo.apps[WINDOW_ID]
        } else {
            Neo.apps[WINDOW_ID] = originalApp
        }

        delete Neo.test?.app?.SharedCanvasThemeVariables?.Renderer
    });

    test('SharedCanvas#readThemeVariables awaits in-flight owner promiseUpdate before resolving variables and forwarding palette', async () => {
        let resolveOwnerUpdate, resolveVarsCalls = 0;

        const owner = Neo.create(Container, {
            appName,
            theme   : 'neo-theme-neo-dark',
            windowId: WINDOW_ID,
            items   : [{
                module   : ThemeHost,
                reference: 'canvas',
                windowId : WINDOW_ID
            }]
        });
        instances.push(owner);

        const host = owner.getReference('canvas');

        owner._mounted        = true;
        owner.isVdomUpdating  = true;
        owner.promiseUpdate   = () => new Promise(resolve => {resolveOwnerUpdate = resolve});

        host._mounted         = true;
        host.rendererGraph    = {canvasId: host.getCanvasId(), renderer, windowId: WINDOW_ID};
        host._isCanvasReady   = true;

        Neo.main = {
            ...originalMain,
            addon: {
                Stylesheet: {
                    resolveThemeVariables: async query => {
                        resolveVarsCalls++;
                        expect(query).toEqual({
                            colors  : ['--test-primary', '--test-accent'],
                            id      : host.id,
                            values  : ['--test-opacity'],
                            windowId: WINDOW_ID
                        });

                        return {
                            colors: {'--test-primary': 'rgb(10, 20, 30)', '--test-accent': 'rgb(40, 50, 60)'},
                            values: {'--test-opacity': '0.75'}
                        }
                    }
                }
            }
        };

        const readPromise = host.readThemeVariables();

        await Promise.resolve();
        expect(resolveVarsCalls, 'must wait for owner promiseUpdate before querying main thread').toBe(0);

        owner.isVdomUpdating = false;
        resolveOwnerUpdate();
        await readPromise;

        expect(resolveVarsCalls).toBe(1);
        expect(calls).toEqual([[
            'setPalette',
            {
                canvasId: host.getCanvasId(),
                palette : {
                    primary: 'rgb(10, 20, 30)',
                    accent : 'rgb(40, 50, 60)',
                    opacity: '0.75'
                },
                windowId: WINDOW_ID
            }
        ]])
    });

    test('SharedCanvas#readThemeVariables drops stale/out-of-order resolutions across rapid theme switches and clearRendererGraph', async () => {
        const host = Neo.create(ThemeHost, {
            appName,
            theme   : 'neo-theme-neo-dark',
            windowId: WINDOW_ID
        });
        instances.push(host);

        const pendingResolvers = [];

        Neo.main = {
            ...originalMain,
            addon: {
                Stylesheet: {
                    resolveThemeVariables: () => new Promise(resolve => pendingResolvers.push(resolve))
                }
            }
        };

        host._mounted       = true;
        host.rendererGraph  = {canvasId: host.getCanvasId(), renderer, windowId: WINDOW_ID};
        host._isCanvasReady = true;

        const firstRead = host.readThemeVariables();
        await Promise.resolve();

        // Rapid theme switch triggers a second read via afterSetTheme -> applyColorScheme -> readThemeVariables
        host.theme = 'neo-theme-neo-light';
        await Promise.resolve();

        expect(pendingResolvers).toHaveLength(2);

        // Newer resolution lands first
        pendingResolvers[1]({colors: {'--test-primary': 'rgb(255, 255, 255)'}, values: {}});
        await Promise.resolve();

        // Stale resolution lands second and must be dropped
        pendingResolvers[0]({colors: {'--test-primary': 'rgb(0, 0, 0)'}, values: {}});
        await firstRead;

        const paletteCalls = calls.filter(([name]) => name === 'setPalette');
        expect(paletteCalls).toHaveLength(1);
        expect(paletteCalls[0][1].palette.primary).toBe('rgb(255, 255, 255)');

        // Now start a third read and clearRendererGraph before it resolves
        calls.length = 0;
        const thirdRead = host.readThemeVariables();
        await Promise.resolve();

        expect(pendingResolvers).toHaveLength(3);

        await host.clearRendererGraph();
        pendingResolvers[2]({colors: {'--test-primary': 'rgb(99, 99, 99)'}, values: {}});
        await thirdRead;

        expect(calls.filter(([name]) => name === 'setPalette')).toEqual([])
    });

    test('SharedCanvas#readThemeVariables fails silently when Stylesheet addon is unavailable or returns empty', async () => {
        const host = Neo.create(ThemeHost, {
            appName,
            theme   : 'neo-theme-neo-dark',
            windowId: WINDOW_ID
        });
        instances.push(host);

        host._mounted       = true;
        host.rendererGraph  = {canvasId: host.getCanvasId(), renderer, windowId: WINDOW_ID};
        host._isCanvasReady = true;

        // 1. Addon unavailable everywhere
        Neo.main                   = {...originalMain, addon: {}};
        Neo.currentWorker.getAddon = async () => null;
        await expect(host.readThemeVariables()).resolves.toBeUndefined();
        expect(calls.filter(([name]) => name === 'setPalette')).toEqual([]);

        // 2. Addon throws
        Neo.main = {
            ...originalMain,
            addon: {
                Stylesheet: {
                    resolveThemeVariables: async () => {throw new Error('detached')}
                }
            }
        };
        await expect(host.readThemeVariables()).resolves.toBeUndefined();
        expect(calls.filter(([name]) => name === 'setPalette')).toEqual([]);

        // 3. Addon returns empty {colors: {}, values: {}}
        Neo.main = {
            ...originalMain,
            addon: {
                Stylesheet: {
                    resolveThemeVariables: async () => ({colors: {}, values: {}})
                }
            }
        };
        await expect(host.readThemeVariables()).resolves.toBeUndefined();
        expect(calls.filter(([name]) => name === 'setPalette')).toEqual([])
    });

    test('Neo.canvas.Base#setPalette, getColors, afterSetTheme, and clearGraph manage cached palette references cleanly', () => {
        const instance = Neo.create(BaseRenderer, {theme: 'dark'});
        instances.push(instance);

        const defaultDarkA = instance.getColors(),
              defaultDarkB = instance.getColors();

        expect(defaultDarkA).toEqual({primary: '#111111', secondary: '#222222'});
        expect(defaultDarkB, 'consecutive getColors() calls must return the same cached reference').toBe(defaultDarkA);

        instance.canvasSize = {width: 400, height: 100};
        instance.setPalette({palette: {primary: '#abcdef'}});

        const overrideA = instance.getColors(),
              overrideB = instance.getColors();

        expect(overrideA).toEqual({primary: '#abcdef', secondary: '#222222'});
        expect(overrideB, 'consecutive getColors() calls with a palette must not allocate').toBe(overrideA);
        expect(overrideA).not.toBe(defaultDarkA);
        expect(instance.resourceUpdates).toEqual([[400, 100]]);

        // Scheme change clears previous scheme overrides, invalidates cache, and refreshes resources
        instance.theme = 'light';
        expect(instance.palette).toBeNull();
        const defaultLightA = instance.getColors(),
              defaultLightB = instance.getColors();
        expect(defaultLightA).toEqual({primary: '#eeeeee', secondary: '#dddddd'});
        expect(defaultLightB).toBe(defaultLightA);
        expect(defaultLightA).not.toBe(overrideA);
        expect(instance.resourceUpdates).toEqual([[400, 100], [400, 100]]);

        // clearGraph resets palette override and cached reference
        instance.setPalette({palette: {secondary: '#123456'}});
        const lightOverrideA = instance.getColors();
        expect(lightOverrideA).toEqual({primary: '#eeeeee', secondary: '#123456'});
        expect(instance.getColors()).toBe(lightOverrideA);

        instance.clearGraph();
        expect(instance.palette).toBeNull();
        const afterClear = instance.getColors();
        expect(afterClear).toEqual({primary: '#eeeeee', secondary: '#dddddd'});
        expect(afterClear).not.toBe(lightOverrideA);
        expect(instance.getColors()).toBe(afterClear)
    });

    test('Neo.app.header.Canvas#buildThemePalette maps all 16 --neo-header-canvas-* vars into Header palette shape', () => {
        const resolved = {
            colors: {
                '--neo-header-canvas-background-center-color'        : 'rgba(1, 2, 3, 0.2)',
                '--neo-header-canvas-background-edge-color'          : 'rgba(1, 2, 3, 0.1)',
                '--neo-header-canvas-background-secondary-edge-color': 'rgba(4, 5, 6, 0.1)',
                '--neo-header-canvas-helix-primary-color'            : 'rgb(11, 22, 33)',
                '--neo-header-canvas-helix-secondary-color'          : 'rgb(44, 55, 66)',
                '--neo-header-canvas-helix-tertiary-color'           : 'rgb(77, 88, 99)',
                '--neo-header-canvas-highlight-color'                : 'rgb(100, 150, 200)',
                '--neo-header-canvas-hot-core-color'                 : 'rgb(255, 250, 240)',
                '--neo-header-canvas-hover-color'                    : 'rgb(120, 130, 140)',
                '--neo-header-canvas-primary-color'                  : 'rgb(10, 20, 30)',
                '--neo-header-canvas-ribbon-background-center-color' : 'rgba(7, 8, 9, 0.05)',
                '--neo-header-canvas-ribbon-background-edge-color'   : 'rgba(7, 8, 9, 0.02)',
                '--neo-header-canvas-ribbon-foreground-center-color' : 'rgba(10, 11, 12, 0.1)',
                '--neo-header-canvas-ribbon-foreground-edge-color'   : 'rgba(10, 11, 12, 0.05)',
                '--neo-header-canvas-secondary-color'                : 'rgb(20, 30, 40)',
                '--neo-header-canvas-selection-wash-color'           : 'rgba(50, 60, 70, 0.2)'
            },
            values: {}
        };

        const palette = HeaderCanvas.prototype.buildThemePalette(resolved);

        expect(palette).toEqual({
            grad1        : ['rgb(10, 20, 30)', 'rgb(100, 150, 200)', 'rgb(10, 20, 30)'],
            grad2        : ['rgb(20, 30, 40)', 'rgb(100, 150, 200)', 'rgb(20, 30, 40)'],
            grad1Hot     : ['rgb(100, 150, 200)', 'rgb(255, 250, 240)', 'rgb(100, 150, 200)'],
            grad2Hot     : ['rgb(100, 150, 200)', 'rgb(255, 250, 240)', 'rgb(100, 150, 200)'],
            hotCore      : 'rgb(255, 250, 240)',
            hover        : 'rgb(120, 130, 140)',
            particle     : 'rgb(100, 150, 200)',
            shockwave    : 'rgb(100, 150, 200)',
            helix        : ['rgb(11, 22, 33)', 'rgb(44, 55, 66)', 'rgb(77, 88, 99)'],
            selectionWash: 'rgba(50, 60, 70, 0.2)',
            background   : ['rgba(1, 2, 3, 0.1)', 'rgba(1, 2, 3, 0.2)', 'rgba(1, 2, 3, 0.1)'],
            background2  : ['rgba(4, 5, 6, 0.1)', 'rgba(1, 2, 3, 0.2)', 'rgba(4, 5, 6, 0.1)'],
            bgRibbon     : ['rgba(7, 8, 9, 0.02)', 'rgba(7, 8, 9, 0.05)', 'rgba(7, 8, 9, 0.02)'],
            fgRibbon     : ['rgba(10, 11, 12, 0.05)', 'rgba(10, 11, 12, 0.1)', 'rgba(10, 11, 12, 0.05)']
        });

        expect(HeaderCanvas.prototype.buildThemePalette({colors: {}})).toBeNull()
    });

    test('Portal.view.home.parts.hero.Canvas#applyThemeVariables merges colors + numeric chord over look.palettes[scheme] and calls renderer.setLook', () => {
        const hero = Neo.create(HeroCanvas, {
            appName,
            monitorSize       : false,
            offscreen         : false,
            recordUrl         : null,
            rendererClassName : 'Neo.test.app.SharedCanvasThemeVariables.Renderer',
            rendererImportPath: null,
            theme             : 'neo-theme-neo-dark',
            windowId          : WINDOW_ID
        });
        instances.push(hero);

        hero._isCanvasReady = true;

        hero.applyThemeVariables({
            colors: {
                '--neo-portal-hero-canvas-card-background-color': 'rgba(30, 25, 22, 0.95)',
                '--neo-portal-hero-canvas-door-color'           : 'rgb(240, 235, 228)',
                '--neo-portal-hero-canvas-ground-start-color'   : 'rgba(160, 82, 45, 0.12)',
                '--neo-portal-hero-canvas-ground-end-color'     : 'rgba(108, 70, 117, 0.12)',
                '--neo-portal-hero-canvas-group-claude-color'   : 'rgb(108, 70, 117)',
                '--neo-portal-hero-canvas-group-gemini-color'   : 'rgb(160, 82, 45)',
                '--neo-portal-hero-canvas-group-gpt-color'      : 'rgb(46, 111, 64)',
                '--neo-portal-hero-canvas-ink-color'            : 'rgb(245, 240, 232)',
                '--neo-portal-hero-canvas-ink-dim-color'        : 'rgb(180, 170, 160)',
                '--neo-portal-hero-canvas-line-color'           : 'rgba(180, 170, 160, 0.34)',
                '--neo-portal-hero-canvas-merge-color'          : 'rgb(255, 252, 245)',
                '--neo-portal-hero-canvas-warn-color'           : 'rgb(217, 119, 6)'
            },
            values: {
                '--neo-portal-hero-canvas-chord-opacity': '0.75'
            }
        });

        const setLookCall = calls.find(([name]) => name === 'setLook');
        expect(setLookCall).toBeTruthy();

        const payload = setLookCall[1];
        expect(payload.canvasId).toBe(hero.getCanvasId());
        expect(payload.windowId).toBe(WINDOW_ID);
        expect(payload.palettes.dark).toEqual({
            card  : 'rgba(30, 25, 22, 0.95)',
            chord : 0.75,
            door  : 'rgb(240, 235, 228)',
            ground: ['rgba(160, 82, 45, 0.12)', 'rgba(108, 70, 117, 0.12)'],
            groups: {
                claude: 'rgb(108, 70, 117)',
                gemini: 'rgb(160, 82, 45)',
                gpt   : 'rgb(46, 111, 64)'
            },
            ink   : 'rgb(245, 240, 232)',
            inkDim: 'rgb(180, 170, 160)',
            line  : 'rgba(180, 170, 160, 0.34)',
            merge : 'rgb(255, 252, 245)',
            warn  : 'rgb(217, 119, 6)'
        });
        expect(payload.palettes.light).toEqual(hero.look.palettes.light)
    });

    test('FooterCanvas, ServicesCanvas, and PortalTimelineCanvas buildThemePalette map their theme variables', () => {
        expect(FooterCanvas.prototype.buildThemePalette({
            colors: {
                '--neo-portal-footer-canvas-core-color' : 'rgb(1, 2, 3)',
                '--neo-portal-footer-canvas-inner-color': 'rgb(4, 5, 6)',
                '--neo-portal-footer-canvas-outer-color': 'rgb(7, 8, 9)'
            }
        })).toEqual({
            core : 'rgb(1, 2, 3)',
            inner: 'rgb(4, 5, 6)',
            outer: 'rgb(7, 8, 9)'
        });
        expect(FooterCanvas.prototype.buildThemePalette({colors: {}})).toBeNull();

        expect(ServicesCanvas.prototype.buildThemePalette({
            colors: {
                '--neo-portal-services-canvas-accent-1-color'        : 'rgb(1, 1, 1)',
                '--neo-portal-services-canvas-accent-2-color'        : 'rgb(2, 2, 2)',
                '--neo-portal-services-canvas-accent-3-color'        : 'rgb(3, 3, 3)',
                '--neo-portal-services-canvas-accent-4-color'        : 'rgb(4, 4, 4)',
                '--neo-portal-services-canvas-agent-head-color'      : 'rgb(5, 5, 5)',
                '--neo-portal-services-canvas-background-end-color'  : 'rgb(6, 6, 6)',
                '--neo-portal-services-canvas-background-start-color': 'rgb(7, 7, 7)',
                '--neo-portal-services-canvas-hex-active-color'      : 'rgb(8, 8, 8)',
                '--neo-portal-services-canvas-hex-line-color'        : 'rgb(9, 9, 9)',
                '--neo-portal-services-canvas-kernel-color'          : 'rgb(10, 10, 10)',
                '--neo-portal-services-canvas-particle-1-color'      : 'rgb(11, 11, 11)',
                '--neo-portal-services-canvas-particle-2-color'      : 'rgb(12, 12, 12)',
                '--neo-portal-services-canvas-particle-3-color'      : 'rgb(13, 13, 13)',
                '--neo-portal-services-canvas-particle-4-color'      : 'rgb(14, 14, 14)',
                '--neo-portal-services-canvas-runner-color'          : 'rgb(15, 15, 15)',
                '--neo-portal-services-canvas-strata-color'          : 'rgb(16, 16, 16)',
                '--neo-portal-services-canvas-super-hex-color'       : 'rgb(17, 17, 17)'
            }
        })).toEqual({
            background     : ['rgb(7, 7, 7)', 'rgb(6, 6, 6)'],
            particlePalette: ['rgb(11, 11, 11)', 'rgb(12, 12, 12)', 'rgb(13, 13, 13)', 'rgb(14, 14, 14)'],
            activePalette  : ['rgb(1, 1, 1)', 'rgb(2, 2, 2)', 'rgb(3, 3, 3)', 'rgb(4, 4, 4)'],
            runnerPalette  : ['rgb(1, 1, 1)', 'rgb(2, 2, 2)', 'rgb(3, 3, 3)', 'rgb(4, 4, 4)'],
            hexLine        : 'rgb(9, 9, 9)',
            hexActive      : 'rgb(8, 8, 8)',
            kernel         : 'rgb(10, 10, 10)',
            runner         : 'rgb(15, 15, 15)',
            agentHead      : 'rgb(5, 5, 5)',
            superHex       : 'rgb(17, 17, 17)',
            strata         : 'rgb(16, 16, 16)'
        });
        expect(ServicesCanvas.prototype.buildThemePalette({colors: {}})).toBeNull();

        expect(PortalTimelineCanvas.prototype.buildThemePalette({
            colors: {
                '--neo-portal-timeline-canvas-pulse-color'       : 'rgb(200, 100, 50)',
                '--neo-portal-timeline-canvas-spine-center-color': 'rgba(200, 100, 50, 0.4)',
                '--neo-portal-timeline-canvas-spine-edge-color'  : 'rgba(100, 50, 150, 0.2)'
            }
        })).toEqual({
            spine: ['rgba(100, 50, 150, 0.2)', 'rgba(200, 100, 50, 0.4)', 'rgba(100, 50, 150, 0.2)'],
            pulse: 'rgb(200, 100, 50)'
        });
        expect(PortalTimelineCanvas.prototype.buildThemePalette({colors: {}})).toBeNull()
    });

    test('Portal.canvas.TimelineCanvas#parseColorToRgb and syncBasePulseColor update basePulseColor across setPalette and afterSetTheme', () => {
        timelineRenderer.clearGraph();
        try {
            expect(timelineRenderer.parseColorToRgb('#1a2b3c')).toEqual({r: 26, g: 43, b: 60});
            expect(timelineRenderer.parseColorToRgb('#4cf')).toEqual({r: 68, g: 204, b: 255});
            expect(timelineRenderer.parseColorToRgb('rgb(10, 20, 30)')).toEqual({r: 10, g: 20, b: 30});
            expect(timelineRenderer.parseColorToRgb('rgba(12, 34, 56, 0.5)')).toEqual({r: 12, g: 34, b: 56});
            expect(timelineRenderer.parseColorToRgb(null)).toBeNull();

            timelineRenderer.setPalette({palette: {pulse: '#aa4422'}});
            expect(timelineRenderer.basePulseColor).toEqual({r: 170, g: 68, b: 34});

            timelineRenderer.theme = 'dark';
            expect(timelineRenderer.palette).toBeNull();
            expect(timelineRenderer.basePulseColor).toEqual({r: 64, g: 196, b: 255})
        } finally {
            timelineRenderer.clearGraph();
            timelineRenderer.theme = 'light';
            timelineRenderer.syncBasePulseColor()
        }
    })
});
