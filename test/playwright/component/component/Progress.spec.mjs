import {test, expect} from '@playwright/test';

/**
 * The native `<progress>` draws its track in the platform's light or dark palette. Every theme
 * declares which one it is in `--neo-color-scheme` (its `Global.css`), and `src/Global.css` sets
 * `color-scheme: var(--neo-color-scheme)` on `:root:has(> [class*="neo-theme-"]), [class*="neo-theme-"]`
 * so `<progress>` inherits it.
 *
 * Component tier: the value is a computed style on a live document. The switch swaps the
 * `neo-theme-*` class on the themed nodes, as `dashboard/ThemeColorSchemeStaging.spec.mjs` does,
 * because this fixture loads the sheets of the default themes only: Light, Dark and Neo Light.
 */

let componentId;

test.beforeEach(async ({page}) => {
    componentId = null;
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});

    componentId = await page.evaluate(async () => {
        const result = await Neo.worker.App.createNeoInstance({
            importPath: '../component/Progress.mjs',
            labelText : 'Numbers checked',
            ntype     : 'progress',
            parentId  : 'component-test-viewport',
            value     : 40
        });
        if (!result.success) throw new Error(`Progress creation failed: ${result.error.message}`);
        return result.id
    });
    // `getVdomRoot()` is the `<progress>`, so the component id names the native element
    await expect(page.locator(`progress#${componentId}`)).toBeVisible()
});

test.afterEach(async ({page}) => {
    if (componentId) {
        const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        expect(result.success).toBe(true)
    }
});

test.describe('Neo.component.Progress', () => {
    for (const {theme, scheme} of [
        {theme: 'neo-theme-dark',  scheme: 'dark'},
        {theme: 'neo-theme-light', scheme: 'light'}
    ]) {
        test(`the track takes the scheme that ${theme} declares`, async ({page}) => {
            const schemes = await page.evaluate(({id, theme}) => {
                document.querySelectorAll('[class*="neo-theme-"]').forEach(node => {
                    node.className = node.className.replace(/neo-theme-[a-z-]+/, theme)
                });

                const style = getComputedStyle(document.getElementById(id));

                return {
                    declared: style.getPropertyValue('--neo-color-scheme').trim(),
                    used    : style.colorScheme
                }
            }, {id: componentId, theme});

            // Non-vacuity: without the theme's sheet in the fixture, both reads would come back empty
            expect(schemes.declared, `${theme} declares a scheme`).toBe(scheme);
            expect(schemes.used, 'the track uses the declared scheme').toBe(scheme)
        })
    }

    test('the fill takes the theme accent role', async ({page}) => {
        const fill = await page.evaluate(id => {
            const progress = document.getElementById(id),
                  probe    = document.createElement('div');

            probe.style.accentColor = 'var(--neo-color-text-accent)';
            progress.parentNode.appendChild(probe);

            const result = {accent: getComputedStyle(probe).accentColor, used: getComputedStyle(progress).accentColor};

            probe.remove();
            return result
        }, componentId);

        // Non-vacuity: a theme without the role, or a missing binding, leaves the browser's `auto`
        expect(fill.accent, 'Neo Light declares an accent role').not.toBe('auto');
        expect(fill.used, 'the fill uses the accent role').toBe(fill.accent)
    });

    test('label and progress sit vertically centered with the --neo-progress-gap token', async ({page}) => {
        const metrics = await page.evaluate(id => {
            const progress = document.getElementById(id),
                  wrapper  = progress.closest('.neo-progress-wrapper'),
                  label    = wrapper.querySelector('label'),
                  wStyle   = getComputedStyle(wrapper),
                  lRect    = label.getBoundingClientRect(),
                  pRect    = progress.getBoundingClientRect();

            return {
                display            : wStyle.display,
                gap                : wStyle.gap,
                gapToken           : wStyle.getPropertyValue('--neo-progress-gap').trim(),
                horizontalGap      : Math.round((pRect.left - lRect.right) * 100) / 100,
                verticalCenterDelta: Math.round(Math.abs((lRect.top + lRect.height / 2) - (pRect.top + pRect.height / 2)) * 100) / 100
            }
        }, componentId);

        expect(metrics.display).toBe('flex');
        expect(metrics.gapToken).not.toBe('');
        expect(metrics.gap).toBe('8px');
        expect(metrics.horizontalGap).toBeGreaterThanOrEqual(8);
        expect(metrics.verticalCenterDelta).toBeLessThanOrEqual(1)
    })
});

/**
 * The fixture above loads the default theme sheets only. The kitchen sink loads every built theme
 * and starts in the one `?theme=` names, as `PhotoStrip.spec.mjs` does with its example.
 */
test.describe('Neo.component.Progress fill across theme pairs', () => {
    for (const theme of ['neo-theme-material-light', 'neo-theme-material-dark', 'neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: the fill takes the theme accent role`, async ({page}) => {
            await page.goto(`/examples/theme/kitchenSink/index.html?theme=${theme}`);

            const progress = page.locator(`.${theme} .neo-progress-wrapper progress`).first();
            await expect(progress).toBeVisible();

            const fill = await progress.evaluate(node => {
                const probe = document.createElement('div');

                probe.style.accentColor = 'var(--neo-color-text-accent)';
                node.parentNode.appendChild(probe);

                const result = {accent: getComputedStyle(probe).accentColor, used: getComputedStyle(node).accentColor};

                probe.remove();
                return result
            });

            expect(fill.accent, `${theme} declares an accent role`).not.toBe('auto');
            expect(fill.used, 'the fill uses the accent role').toBe(fill.accent)
        })
    }
});
