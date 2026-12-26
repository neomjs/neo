import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        name: 'PortalViewportControllerTest'
    }
});

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import Component             from '../../../../../../src/component/Base.mjs';
import Container             from '../../../../../../src/container/Base.mjs';
import Controller            from '../../../../../../src/controller/Base.mjs';
import HeaderToolbar         from '../../../../../../apps/portal/view/HeaderToolbar.mjs';
import ViewportController    from '../../../../../../apps/portal/view/ViewportController.mjs';
import ViewportStateProvider from '../../../../../../apps/portal/view/ViewportStateProvider.mjs';

/**
 * `onSwitchTheme` awaits a REMOTE method before applying the theme. The engine itself resolves
 * rather than rejects — `startViewTransition` returns false without the View Transition API and
 * catches a failed reveal internally — but the worker-side call is a proxy, and its transport can
 * reject for reasons the main-thread method never observes.
 *
 * The reveal is decorative. Losing it must cost an animation, never the theme change, so these arms
 * pin the flip against every way the awaited call can fail.
 */
test.describe('Portal.view.ViewportController — the theme switch survives its decorative reveal', () => {
    /**
     * Runs `onSwitchTheme` against a stubbed engine and reports what the theme did.
     * @param {Object} [options] Boot theme, reveal result and optional header layout callbacks.
     * @returns {Promise<Object>} {calls, themeAfter, threw}
     */
    async function switchThemeWith({
        bootTheme = null, configuredThemes, data = {clientX: 40, clientY: 12}, loadTheme = async () => true, noEvent = false,
        order = [], reject = false, startResult = true, startingTheme = 'neo-theme-neo-light', updateHeader = () => {},
        waitForLayout = async () => {}
    } = {}) {
        const
            originalDomAccess = Neo.main.DomAccess,
            domAccess         = originalDomAccess ?? Neo.ns('Neo.main.DomAccess', true),
            originalStart     = domAccess.startViewTransition,
            originalThemes    = Neo.config.themes,
            calls             = [];

        let themeAfter = null,
            threw      = null;

        domAccess.startViewTransition = async payload => {
            calls.push(payload);
            order.push('transition');

            if (reject) {
                throw new Error('remote round trip rejected')
            }

            return startResult
        };

        // The SHIPPED method, run against the minimal `this` it actually reads. Constructing the
        // controller would boot the viewport's services (the SEO fetch among them) to exercise five
        // lines, and the extra machinery would be noise this arm cannot fail on meaningfully.
        // The component carries the engine's real `getTheme()`, so a viewport whose `theme` is
        // still null resolves the boot theme exactly the way the shipped Portal does.
        const canvas  = {updateNavRects: updateHeader},
              toolbar = {getReference: ref => ref === 'header-canvas' ? canvas : null},
              context = {
                  component: {
                      cls  : [], getTheme: Component.prototype.getTheme, loadTheme, parent: null, promiseUpdate: waitForLayout,
                      theme: startingTheme, windowId: 1
                  },
                  getReference: ref => ref === 'header-toolbar' ? toolbar : null,
                  windowId    : 1,
                  setTheme    : theme => {themeAfter = theme}
              };

        Neo.config.themes = configuredThemes || [...new Set([bootTheme || startingTheme, 'neo-theme-neo-light', 'neo-theme-neo-dark'])];

        try {
            // `noEvent` calls with NO argument, which is the real shape. Passing `data: undefined`
            // would hit this helper's own default and silently test the with-pointer case instead.
            await (noEvent
                ? ViewportController.prototype.onSwitchTheme.call(context)
                : ViewportController.prototype.onSwitchTheme.call(context, data))
        } catch (error) {
            threw = error
        } finally {
            originalStart
                ? domAccess.startViewTransition = originalStart
                : delete domAccess.startViewTransition;

            Neo.config.themes = originalThemes
        }

        return {calls, themeAfter, threw}
    }

    test('a rejected remote round trip still switches the theme', async () => {
        const {themeAfter, threw} = await switchThemeWith({reject: true});

        expect(threw, 'a decorative reveal must never take the theme switch down with it').toBeNull();
        expect(themeAfter, 'the theme switches even when the transition never happened').toBe('neo-theme-neo-dark')
    });

    test('a toggle with no configured opposite keeps the current scheme', async () => {
        const {calls, themeAfter} = await switchThemeWith({configuredThemes: ['neo-theme-neo-light']});
        expect(calls).toEqual([]);
        expect(themeAfter).toBeNull()
    });

    test('a browser without the View Transition API still switches the theme', async () => {
        const {themeAfter, threw} = await switchThemeWith({startResult: false});

        expect(threw, 'a false return is the documented no-API answer, not a failure').toBeNull();
        expect(themeAfter, 'the pre-existing floor: the theme switches either way').toBe('neo-theme-neo-dark')
    });

    test('refreshes header geometry after the theme layout commits', async () => {
        const layout    = Promise.withResolvers(),
              started   = Promise.withResolvers(),
              calls     = [],
              switching = switchThemeWith({
                  updateHeader : () => {calls.push('refreshed')},
                  waitForLayout: () => {
                      started.resolve();
                      return layout.promise
                  }
              });

        await started.promise;
        expect(calls).toEqual([]);
        layout.resolve();

        expect(await switching).toMatchObject({themeAfter: 'neo-theme-neo-dark', threw: null});
        expect(calls).toEqual(['refreshed'])
    });

    test('a viewport destroyed while awaiting its layout skips the geometry refresh', async () => {
        const calls  = [],
              result = await switchThemeWith({
                  updateHeader : () => {calls.push('refreshed')},
                  waitForLayout: async () => {throw Neo.isDestroyed}
              });

        expect(result).toMatchObject({themeAfter: 'neo-theme-neo-dark', threw: null});
        expect(calls).toEqual([])
    });

    test('the pointer reaches the engine, which owns the reveal geometry', async () => {
        const {calls} = await switchThemeWith({data: {clientX: 40, clientY: 12}});

        expect(calls, 'the engine transition must actually have been requested').toHaveLength(1);
        expect(calls[0].reveal, 'raw coordinates travel; no radius is computed in the app').toEqual({x: 40, y: 12});
        expect(calls[0].delay, 'the caller declares its own capture window').toBe(100)
    });

    test('a switch with no event neither throws nor invents a reveal origin', async () => {
        // Undefined coordinates are how `createRevealAnimation` is told there is no origin — it
        // returns null and the transition runs as the browser's default cross-fade. A fabricated
        // origin would paint a circle from a place nobody clicked.
        const {calls, themeAfter, threw} = await switchThemeWith({noEvent: true});

        expect(threw, 'a missing event must not reach the engine as a crash').toBeNull();
        expect(calls[0].reveal, 'no origin is fabricated').toEqual({x: undefined, y: undefined});
        expect(themeAfter, 'and the switch still happens').toBe('neo-theme-neo-dark')
    });

    test('the switch reverses out of the dark theme', async () => {
        // The direction the other arms never exercise: a controller that starts dark must resolve
        // light, or a one-way switch would pass every assertion above.
        const {themeAfter} = await switchThemeWith({startingTheme: 'neo-theme-neo-dark'});

        expect(themeAfter, 'the toggle is a toggle, not a one-way trip').toBe('neo-theme-neo-light')
    });

    test('the first click on a fresh dark boot switches to light', async () => {
        // The Portal boots `neo-theme-neo-dark` (themes[0]) and `viewport.theme` stays null
        // until the first switch. Assuming light here made the first click "switch" to the dark
        // theme already on screen, so nothing visibly happened until the second click.
        const {themeAfter} = await switchThemeWith({bootTheme: 'neo-theme-neo-dark', startingTheme: null});

        expect(themeAfter, 'one click leaves the boot theme').toBe('neo-theme-neo-light')
    });

    test('the first click on a fresh light boot switches to dark', async () => {
        const {themeAfter} = await switchThemeWith({bootTheme: 'neo-theme-neo-light', startingTheme: null});

        expect(themeAfter, 'the fallback follows the boot theme, not a hardcoded one').toBe('neo-theme-neo-dark')
    });

    test('a theme the window has not loaded comes in before the transition starts', async () => {
        const load      = Promise.withResolvers(),
              order     = [],
              switching = switchThemeWith({order, loadTheme: theme => {order.push(`load ${theme}`); return load.promise}});

        await new Promise(resolve => setTimeout(resolve));

        expect(order, 'nothing transitions while its sheets load').toEqual(['load neo-theme-neo-dark']);

        load.resolve(true);

        expect((await switching).themeAfter).toBe('neo-theme-neo-dark');
        expect(order).toEqual(['load neo-theme-neo-dark', 'transition'])
    });

    for (const [outcome, loadTheme] of [
        ['a later switch superseded the load', async () => false],
        ['the load failed', async () => {throw new Error('sheet unreachable')}]
    ]) {
        test(`no transition and no switch when ${outcome}`, async () => {
            const {calls, themeAfter, threw} = await switchThemeWith({loadTheme});

            expect(threw).toBeNull();
            expect(calls).toEqual([]);
            expect(themeAfter, 'the painted theme stays').toBeNull()
        })
    }
});

test.describe('Portal.view.ViewportController — the theme button icon and the state provider follow the theme on screen', () => {
    /**
     * Runs a controller method against a stub button and state provider, and reports what each ends up with.
     * @param {String} method
     * @param {String} theme
     * @returns {{icon: String, state: Object}}
     */
    function runOnStubs(method, theme) {
        const btn   = {iconCls: 'fa-solid fa-moon'},
              state = {};

        const context = {
            component            : {},
            getReference         : ref => ref === 'theme-switch-button' ? btn : null,
            setState             : data => Object.assign(state, data),
            syncTheme            : ViewportController.prototype.syncTheme,
            updateThemeSwitchIcon: ViewportController.prototype.updateThemeSwitchIcon,
            windowId             : 1
        };

        ViewportController.prototype[method].call(context, theme, false);

        return {icon: btn.iconCls, state}
    }

    test('a dark theme on screen shows the sun', () => {
        // The Portal's button starts as a moon, but it boots dark. This sync is what the
        // no-stored-theme path in `onConstructed` runs, so the first icon is right as well.
        expect(runOnStubs('syncTheme', 'neo-theme-neo-dark').icon).toBe('fa-solid fa-sun')
    });

    test('a light theme on screen shows the moon', () => {
        expect(runOnStubs('syncTheme', 'neo-theme-neo-light').icon).toBe('fa-solid fa-moon')
    });

    test('setTheme keeps the icon in step with every switch', () => {
        expect(runOnStubs('setTheme', 'neo-theme-neo-dark').icon).toBe('fa-solid fa-sun');
        expect(runOnStubs('setTheme', 'neo-theme-neo-light').icon).toBe('fa-solid fa-moon')
    });

    test('the boot sync and every switch give the state provider the theme the examples\' launch links pass on', () => {
        ['syncTheme', 'setTheme'].forEach(method => {
            expect(runOnStubs(method, 'neo-theme-neo-light').state, method).toEqual({theme: 'neo-theme-neo-light'});
            expect(runOnStubs(method, 'neo-theme-neo-dark').state,  method).toEqual({theme: 'neo-theme-neo-dark'})
        })
    })
});

test.describe('Portal.view.HeaderToolbar & ViewportController — single-row phone header', () => {
    test('home-button drops its wordmark at x-small, icon buttons carry aria-labels, and social actions stay inline on every route', async () => {
        const host = Neo.create(Container, {
            appName      : 'PortalViewportControllerTest',
            stateProvider: ViewportStateProvider,
            items        : [{
                module   : HeaderToolbar,
                reference: 'header-toolbar'
            }]
        });

        const toolbar     = host.items[0],
              homeBtn     = toolbar.getReference('home-button'),
              socialIcons = toolbar.getReference('header-social-icons'),
              themeBtn    = toolbar.getReference('theme-switch-button'),
              githubBtn   = toolbar.getReference('github-header-button'),
              discordBtn  = toolbar.getReference('discord-header-button'),
              examplesBtn = toolbar.getReference('examples-button');

        expect(homeBtn.ariaLabel).toBe('Neo.mjs Home');
        expect(homeBtn.getVdomRoot()['aria-label']).toBe('Neo.mjs Home');
        expect(themeBtn.ariaLabel).toBe('Switch Theme');
        expect(themeBtn.getVdomRoot()['aria-label']).toBe('Switch Theme');
        expect(githubBtn.ariaLabel).toBe('GitHub');
        expect(githubBtn.getVdomRoot()['aria-label']).toBe('GitHub');
        expect(discordBtn.ariaLabel).toBe('Join Discord');
        expect(discordBtn.getVdomRoot()['aria-label']).toBe('Join Discord');

        host.stateProvider.setData({size: 'x-small'});
        expect(homeBtn.text).toBeNull();
        expect(homeBtn.cls).toContain('no-text');

        for (const activeIndex of [0, 1, 2, 3, 4, 5, 6]) {
            ViewportController.prototype.updateHeaderToolbar.call({
                activeIndex,
                getReference: ref => toolbar.getReference(ref) || (ref === 'header-toolbar' ? toolbar : null),
                size        : 'x-small'
            });

            expect(socialIcons.hidden).toBe(false);
            expect(socialIcons.cls).not.toContain('separate-bar');
            expect(socialIcons.cls).not.toContain('hide-sidebar')
        }

        ViewportController.prototype.updateHeaderToolbar.call({
            activeIndex : 4,
            getReference: ref => toolbar.getReference(ref) || (ref === 'header-toolbar' ? toolbar : null),
            size        : 'x-small'
        });
        expect(toolbar.activeId).toBe(examplesBtn.id);

        host.stateProvider.setData({size: 'large'});
        expect(homeBtn.text).toBe('Neo.mjs');

        await host.timeout(20);
        host.destroy()
    });

    test('a page marks the header entry that leads to it, and /about-us marks none', async () => {
        const host = Neo.create(Container, {
            appName      : 'PortalViewportControllerTest',
            stateProvider: ViewportStateProvider,
            items        : [{module: HeaderToolbar, reference: 'header-toolbar'}]
        });

        const toolbar      = host.items[0],
              controller   = ViewportController.prototype,
              getReference = ref => ref === 'header-toolbar' ? toolbar : toolbar.getReference(ref),
              markedOn     = async route => {
                  // Only the index the route asks for matters here, so no page gets loaded
                  const me = {activeIndex: null, getReference, setMainContentIndex(index) {me.activeIndex = index}};

                  await controller[ViewportController.config.routes[route]].call(me, {}, {}, null);
                  controller.updateHeaderToolbar.call(me);

                  return toolbar.items.find(item => item.id === toolbar.activeId)?.reference ?? null
              };

        for (const {reference, route} of toolbar.items.filter(item => item.route)) {
            expect(await markedOn(route), route).toBe(reference)
        }

        expect(await markedOn('/docs')).toBe('docs-button');
        expect(await markedOn('/docs/{classId}')).toBe('docs-button');
        expect(await markedOn('/about-us')).toBeNull();

        await host.timeout(20);
        host.destroy()
    });

    test('an address saved under /docs-preview is replaced by the same one under /docs', async () => {
        const windowId   = 'portal-docs-alias',
              controller = Neo.create(Controller, {defaultHash: null, routes: ViewportController.config.routes, windowId}),
              opened     = [],
              replaced   = [],
              setRoute   = Neo.Main?.setRoute;

        Object.assign(controller, {
            onDocsPreviewRoute: ViewportController.prototype.onDocsPreviewRoute,
            onDocsRoute       : params => {opened.push(params)}
        });

        Neo.ns('Neo.Main', true).setRoute = data => {replaced.push(data)};

        try {
            await controller.ready();

            for (const entry of [
                {hashString: '/docs-preview'},
                {hashString: '/docs-preview/Neo.util.Css', search: ''},
                {hashString: '/docs-preview/Neo.collection.Filter/static/%3C%3D', fragment: 'own', search: 'inherited=0'}
            ]) {
                await controller.onHashChange({...entry, windowId}, null)
            }

            expect(opened).toEqual([]);
            expect(replaced).toEqual([
                '/docs',
                '/docs/Neo.util.Css',
                '/docs/Neo.collection.Filter/static/%3C%3D?inherited=0#own'
            ].map(value => ({replace: true, value, windowId})));

            await controller.onHashChange({hashString: '/docs/Neo.util.Css', windowId}, null);
            await controller.onHashChange({hashString: '/docs/Neo.collection.Filter/static/%3C%3D', windowId}, null);

            expect(opened).toEqual([
                {classId: 'Neo.util.Css'},
                {classId: 'Neo.collection.Filter', kind: 'static', memberId: '%3C%3D'}
            ])
        } finally {
            setRoute ? Neo.Main.setRoute = setRoute : delete Neo.Main.setRoute;
            controller.destroy()
        }
    })
});
