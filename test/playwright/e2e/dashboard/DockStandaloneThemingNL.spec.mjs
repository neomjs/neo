import { test, expect } from '../../fixtures.mjs';

/**
 * The standalone-dock invariant, demonstrated: the spec pins the standalone-proof AC and its
 * mutation control.
 *
 * A dashboard dropped into a host with ZERO application dock CSS must render fully themed in
 * every shipped dashboard theme. The host is `examples/dashboard/dock` — it carries no app
 * stylesheet at all (verified by the absent-stylesheet precondition below), so every dock token
 * resolves from the engine layers alone: the structure layer's paint reading the THEME values
 * layer (`dashboard/` sheets under both neo themes, both legacy themes and cyberpunk).
 *
 * The proof has two levels and a mutation half:
 *   1. TOKEN level — the theme host resolves the values-layer tokens (`--neo-dock-preview-accept-color`,
 *      `--neo-dock-preview-background`) to the layer's values, per theme.
 *   2. PAINT level — a specimen carrying the REAL indicator classes (the same elements a live
 *      drag renders, without a drag's nondeterminism) resolves the chevron through the `::before`
 *      `border-color`, which reads `var(--neo-dock-drop-indicator-glyph-color, var(--neo-dock-preview-accept-color, …))`
 *      with no transition — transition-free by construction, so the assertion is timing-safe. Theme Neo
 *      binds the glyph to `text-accent`; the legacy themes decline it and paint their accept colour.
 *   3. MUTATION control — with the values layer's stylesheet requests aborted, the same specimen
 *      falls back to the structure layer's literal (#4493f8). A proof that stays green with the
 *      layer deleted would be observing nothing.
 *
 * Theme selection rides a routed `neo-config.json` (the MicroLoader imports it as a JSON module):
 * each run pins `themes` to exactly one neo theme, so the theme-host class and the lazy-loaded
 * values sheets are deterministic.
 *
 * Run: npx playwright test DockStandaloneThemingNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
test.describe('Dock standalone theming — the values layer (Neural Link)', () => {
    test.setTimeout(90000);

    // [token level] values-layer token → expected resolved value per theme.
    // [paint level] the indicator chevron's resolved border-color per theme.
    const EXPECTATIONS = {
              'neo-theme-cyberpunk': {
                  acceptRole: '--neo-color-border-accent',
                  glyphRole : '--neo-color-border-accent',
                  groundRole: '--neo-color-background-canvas'
              },
              'neo-theme-dark': {
                  acceptRole: '--neo-color-border-accent',
                  glyphRole : '--neo-color-text-accent',
                  groundRole: '--neo-color-background-surface-raised'
              },
              'neo-theme-light': {
                  acceptRole: '--neo-color-border-accent',
                  glyphRole : '--neo-color-text-accent',
                  groundRole: '--neo-color-background-surface-raised'
              },
              // theme Neo declares the dock once in theme-base, bound to roles: each token reads its role,
              // and the chevron, a glyph on its chip, reads the text role
              'neo-theme-neo-dark': {
                  acceptRole: '--neo-color-border-accent',
                  glyphRole : '--neo-color-text-accent',
                  groundRole: '--neo-color-background-surface-raised'
              },
              'neo-theme-neo-light': {
                  acceptRole: '--neo-color-border-accent',
                  glyphRole : '--neo-color-text-accent',
                  groundRole: '--neo-color-background-surface-raised'
              }
          },

          // The original primary-theme mutation remains, and every new layer gets its own deletion
          // control so an unobserved legacy/cyberpunk sheet cannot ship behind primary-theme green.
          MUTATION_THEMES = [
              'neo-theme-neo-dark',
              'neo-theme-dark',
              'neo-theme-light',
              'neo-theme-cyberpunk'
          ],

          // The structure layer's literal fallback for --neo-dock-preview-accept-color (#4493f8).
          FALLBACK_PAINT = 'rgb(68, 147, 248)';

    /**
     * Boots the dock example with its `themes` config pinned to one neo theme.
     * @param {Object} page
     * @param {String} theme
     * @param {Boolean} blockValuesLayer mutation control: abort the values-layer stylesheet requests
     */
    async function boot(page, neuralLink, theme, {blockValuesLayer = false} = {}) {
        await neuralLink.routeConfig(page, config => ({...config, themes: [theme]}), '**/examples/dashboard/dock/neo-config.json*');

        if (blockValuesLayer) {
            // Fulfill with an EMPTY sheet (200, no rules) rather than aborting: the loader awaits
            // each sheet's load event, and an aborted request never fires it — a hang would model
            // nothing. The empty sheet is the faithful mutation: the layer loads and defines nothing.
            await page.route('**/css/theme-*/dashboard/**', route =>
                route.fulfill({contentType: 'text/css', body: '/* mutation: the values layer defines nothing */'})
            );
        }

        await page.goto('/examples/dashboard/dock/');
        await page.waitForSelector('.neo-dashboard', {timeout: 30000});
        await page.evaluate(() => document.fonts.ready);
    }

    /**
     * Mounts the deterministic indicator specimen inside the dashboard host and returns its id.
     * @param {Object} page
     */
    async function mountSpecimen(page) {
        return page.evaluate(() => {
            document.getElementById('standalone-specimen')?.remove();

            const host = document.querySelector('.neo-dashboard'),
                  el   = document.createElement('div');

            el.id        = 'standalone-specimen';
            el.className = 'neo-dashboard-dock-drop-indicator neo-dashboard-dock-drop-indicator-top';
            host.appendChild(el);

            return el.id;
        });
    }

    test('composes a real Viewport root around the distinct dock holder', async ({page, neuralLink}) => {
        await boot(page, neuralLink, 'neo-theme-neo-dark');

        const app           = await neuralLink.connectToApp('Neo.examples.dashboard.dock'),
              viewports     = await app.queryComponent({className: 'Neo.container.Viewport'}, ['id', 'className', 'ntype']),
              holders       = await app.queryComponent({className: 'Neo.examples.dashboard.dock.MainContainer'}, ['id', 'className', 'ntype', 'parentId']),
              viewport      = Array.isArray(viewports) ? viewports[0] : viewports,
              holder        = Array.isArray(holders) ? holders[0] : holders,
              viewportState = await app.getComponent(viewport.id, ['className', 'ntype']),
              holderState   = await app.getComponent(holder.id, ['className', 'ntype', 'parentId']);

        expect(viewportState).toMatchObject({className: 'Neo.container.Viewport', ntype: 'viewport'});
        expect(holderState).toMatchObject({className: 'Neo.examples.dashboard.dock.MainContainer', ntype: 'dock-workspace'});
        expect(holderState.parentId).toBe(viewport.id);

        const hierarchy = await page.evaluate(({holderId, viewportId}) => {
            const viewportElement = document.getElementById(viewportId),
                  holderElement   = document.getElementById(holderId);

            return {
                distinct          : viewportElement !== holderElement,
                holderInViewport  : Boolean(viewportElement?.contains(holderElement)),
                viewportIsBodyRoot: viewportElement?.parentElement === document.body
            }
        }, {holderId: holder.id, viewportId: viewport.id});

        expect(hierarchy).toEqual({distinct: true, holderInViewport: true, viewportIsBodyRoot: true})
    });

    for (const [theme, expected] of Object.entries(EXPECTATIONS)) {
        test(`standalone host is fully themed under ${theme} — token and paint level`, async ({page, neuralLink}) => {
            await boot(page, neuralLink, theme);

            // Whitebox engine truth: the dock holder is live in the App Worker with a committed
            // dock model — the engine surface this host renders (same anchor DockDragDropNL uses).
            const app      = await neuralLink.connectToApp('Neo.examples.dashboard.dock'),
                  holders  = await app.findInstances({className: 'Neo.examples.dashboard.dock.MainContainer'}, ['id']),
                  holderId = Array.isArray(holders) ? holders[0]?.id : holders?.id;
            expect(holderId, 'the dock MainContainer must exist in the App Worker').toBeTruthy();

            const dockModel = (await app.getComponent(holderId, ['dockModel']))?.dockModel;
            expect(dockModel, 'the holder carries a committed dock model').toBeTruthy();

            // Precondition: the host carries NO application stylesheet — every dock token resolves
            // from engine layers alone. This is the "zero app-local dock CSS" half of the invariant.
            const appSheets = await page.evaluate(() =>
                [...document.styleSheets].map(sheet => sheet.href || '').filter(href => href.includes('/apps/'))
            );
            expect(appSheets, 'the example host must not load any app-layer stylesheet').toEqual([]);

            // The theme class rides <body> in this host.
            expect(await page.evaluate(t => document.body.classList.contains(t), theme)).toBe(true);

            // TOKEN level: the values layer drives the theme host.
            const tokens = await page.evaluate(({acceptRole, groundRole}) => {
                const style = getComputedStyle(document.body);

                return {
                    accept    : style.getPropertyValue('--neo-dock-preview-accept-color').trim(),
                    ground    : style.getPropertyValue('--neo-dock-preview-background').trim(),
                    acceptRole: acceptRole && style.getPropertyValue(acceptRole).trim(),
                    groundRole: groundRole && style.getPropertyValue(groundRole).trim()
                };
            }, expected);
            const acceptToken = expected.acceptToken ?? tokens.acceptRole;
            expect(acceptToken, `an accept value under ${theme}`).toBeTruthy();
            expect(tokens.accept, `--neo-dock-preview-accept-color under ${theme}`).toBe(acceptToken);

            if (expected.groundRole) {
                expect(tokens.groundRole, `${expected.groundRole} under ${theme}`).toBeTruthy();
                expect(tokens.ground, `--neo-dock-preview-background under ${theme} mixes its role`).toContain(tokens.groundRole)
            } else {
                expect(tokens.ground, `--neo-dock-preview-background under ${theme}`).toBe(expected.groundToken)
            }

            // PAINT level: the structure layer's var() chain resolves the token into real paint.
            await mountSpecimen(page);
            const chevronColor = await page.evaluate(() => {
                const el = document.getElementById('standalone-specimen');
                return getComputedStyle(el, '::before').borderColor;
            });
            const glyphPaint = expected.acceptPaint ?? await page.evaluate(role => {
                const probe = document.body.appendChild(Object.assign(document.createElement('div'), {style: `border:2px solid var(${role})`})),
                      color = getComputedStyle(probe).borderTopColor;

                probe.remove();
                return color
            }, expected.glyphRole);
            expect(chevronColor, `indicator chevron resolves the themed glyph colour under ${theme}`).toBe(glyphPaint);
        });
    }

    for (const theme of MUTATION_THEMES) {
        test(`MUTATION control: without the ${theme} values layer, paint uses the engine fallback`, async ({page, neuralLink}) => {
            await boot(page, neuralLink, theme, {blockValuesLayer: true});

            // The blocked layer must be observable at token level too.
            const accept = await page.evaluate(() =>
                getComputedStyle(document.body).getPropertyValue('--neo-dock-preview-accept-color').trim()
            );
            expect(accept, `the ${theme} values-layer token is absent when its sheet is blocked`).toBe('');

            await mountSpecimen(page);
            const chevronColor = await page.evaluate(() => {
                const el = document.getElementById('standalone-specimen');
                return getComputedStyle(el, '::before').borderColor;
            });
            expect(chevronColor, 'the chevron falls back to the structure literal (#4493f8)').toBe(FALLBACK_PAINT);
        });
    }
});

/**
 * The relocated-example palette boundary, whose enforcement AC is #17573 [not-ticket-ref: authority].
 * Demo A and Demo B must render from an example-owned theme file, never from the Fleet Manager's
 * Viewport sheet.
 *
 * The positive matrix observes both the worker-owned workspace instance and browser paint under
 * both primary themes. The mutation cell replaces only the new palette sheet with an empty 200
 * response; the token and its resulting paint must disappear, proving the positive assertions
 * would fail if the example-owned layer were removed.
 */
test.describe('Relocated dock examples — example-owned palette (Neural Link)', () => {
    test.setTimeout(90000);

    const EXAMPLES = [{
              appName      : 'Neo.examples.dashboard.choreography',
              className    : 'Neo.examples.dashboard.choreography.DemoAWorkspace',
              configRoute  : '**/examples/dashboard/choreography/neo-config.json*',
              paintSelector: '.agentos-dockdemo-pane',
              slug         : 'choreography',
              url          : '/examples/dashboard/choreography/'
          }, {
              appName      : 'Neo.examples.dashboard.crossWindow',
              className    : 'Neo.examples.dashboard.crossWindow.DemoBWorkspace',
              configRoute  : '**/examples/dashboard/crossWindow/neo-config.json*',
              paintSelector: '.agentos-dockdemo-pane',
              slug         : 'cross-window',
              url          : '/examples/dashboard/crossWindow/'
          }],
          EXPECTATIONS = {
              'neo-theme-neo-dark': {
                  background : 'oklch(0.168 0.008 270)',
                  panelPaint : 'oklch(0.28 0.022 270)',
                  signalPaint: 'oklch(0.875 0.061 267)'
              },
              'neo-theme-neo-light': {
                  background : 'oklch(0.985 0.002 270)',
                  panelPaint : 'rgb(255, 255, 255)',
                  signalPaint: 'oklch(0.47 0.17 267)'
              }
          },
          PALETTE_REQUEST = '**/css/theme-base/examples/dashboard/Palette.css*';

    /**
     * Boots one relocated example under one pinned theme and binds NL to its exact worker.
     * @param {Object} page
     * @param {Object} neuralLink
     * @param {Object} example
     * @param {String} theme
     * @param {Object} [options]
     * @param {Boolean} [options.blockPalette=false]
     * @returns {Promise<{app: Object, workspaceId: String}>}
     */
    async function bootRelocatedExample(page, neuralLink, example, theme, {blockPalette = false} = {}) {
        await neuralLink.routeConfig(page, config => ({...config, themes: [theme]}), example.configRoute);

        if (blockPalette) {
            await page.route(PALETTE_REQUEST, route =>
                route.fulfill({contentType: 'text/css', body: '/* mutation: example palette defines nothing */'})
            )
        }

        await page.goto(example.url);
        await page.waitForSelector('.agentos-dockdemo-workspace', {timeout: 30000});
        await page.evaluate(() => document.fonts.ready);

        const app         = await neuralLink.connectToApp(example.appName),
              found       = await app.findInstances({className: example.className}, ['id']),
              workspaceId = Array.isArray(found) ? found[0]?.id : found?.id;

        expect(workspaceId, `${example.slug} workspace must exist in the App Worker`).toBeTruthy();

        return {app, workspaceId}
    }

    for (const example of EXAMPLES) {
        for (const [theme, expected] of Object.entries(EXPECTATIONS)) {
            test(`${example.slug} owns its ${theme} palette — worker token + browser paint`, async ({page, neuralLink}) => {
                const {app, workspaceId} = await bootRelocatedExample(page, neuralLink, example, theme);

                const sheetUrls = await page.evaluate(() =>
                    [...document.styleSheets].map(sheet => sheet.href || '')
                );

                expect(
                    sheetUrls.some(url => url.includes('/examples/dashboard/Palette.css')),
                    'the example-owned palette stylesheet is present'
                ).toBe(true);

                const roleTokens = await page.evaluate(() => {
                    const style = getComputedStyle(document.body);
                    return {
                        canvas       : style.getPropertyValue('--neo-color-background-canvas').trim(),
                        surfaceRaised: style.getPropertyValue('--neo-color-background-surface-raised').trim(),
                        textBrand    : style.getPropertyValue('--neo-color-text-brand').trim()
                    }
                });
                expect(roleTokens.canvas).not.toBe('');

                const workerStyles = await app.getComputedStyles(workspaceId, [
                    '--neo-dashboard-example-background-color',
                    '--neo-dashboard-example-pane-background-color',
                    '--neo-dashboard-example-clock-color',
                    'background-color'
                ]);
                expect(workerStyles['--neo-dashboard-example-background-color']).toBe(roleTokens.canvas);
                expect(workerStyles['--neo-dashboard-example-pane-background-color']).toBe(roleTokens.surfaceRaised);
                expect(workerStyles['--neo-dashboard-example-clock-color']).toBe(roleTokens.textBrand);
                expect(workerStyles['background-color']).toBe(expected.background);

                const browserPaint = await page.locator(example.paintSelector).first().evaluate(node => {
                    const style   = getComputedStyle(node),
                          readout = document.querySelector('.agentos-dockdemo-clock-time, .agentos-dockdemo-counter-value');
                    return {
                        background : style.backgroundColor,
                        panel      : style.getPropertyValue('--neo-dashboard-example-pane-background-color').trim(),
                        signalPaint: readout ? getComputedStyle(readout).color : ''
                    }
                });
                expect(browserPaint.panel).toBe(roleTokens.surfaceRaised);
                expect(browserPaint.background).toBe(expected.panelPaint);
                expect(browserPaint.signalPaint).toBe(expected.signalPaint)
            })
        }
    }

    test('MUTATION control: removing the example palette removes its token and ground paint', async ({page, neuralLink}) => {
        const example            = EXAMPLES[0],
              {app, workspaceId} = await bootRelocatedExample(
                  page,
                  neuralLink,
                  example,
                  'neo-theme-neo-dark',
                  {blockPalette: true}
              ),
              workerStyles      = await app.getComputedStyles(workspaceId, [
                  '--neo-dashboard-example-background-color',
                  'background-color'
              ]);

        expect(workerStyles['--neo-dashboard-example-background-color'] || '', 'the blocked palette token is absent').toBe('');
        expect(
            workerStyles['background-color'],
            'the workspace cannot keep the positive dark ground when the palette is empty'
        ).not.toBe(EXPECTATIONS['neo-theme-neo-dark'].background)
    })
});
