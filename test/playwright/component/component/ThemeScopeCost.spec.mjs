import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __dirname = path.dirname(fileURLToPath(import.meta.url)),
    distCss   = path.resolve(__dirname, '../../../../dist/development/css'),
    readBuilt = rel => fs.readFileSync(path.join(distCss, rel), 'utf8'),
    // The measured baseline for 1,000 rows on theme Neo: unscoped rows mounted in 1.4 ms and switched theme in a median
    // 0.7 ms; a `neo-theme-scope` on every row took 2.2 ms and 0.8 ms. The bounds are those ratios times MARGIN, which
    // absorbs a shared runner's noise. Ratios inside one run survive a slow machine.
    measured  = {mount: 2.2 / 1.4, switch: 0.8 / 0.7},
    MARGIN    = 2,
    ROWS      = 1000;

/**
 * Mounts ROWS rows under theme Neo, first unscoped, then with `neo-theme-scope` and an inline role override on
 * every row, and switches the body between the light and dark classes. Each step forces style and layout.
 * @param {import('@playwright/test').Page} page
 * @param {String} [scopeCss=''] An extra rule for the scoped rows
 * @returns {Promise<Object>} Per arm, the median mount and switch milliseconds and the colours a row took
 */
async function measure(page, scopeCss='') {
    await page.setContent(`<!doctype html><html><head>
        <style>${readBuilt('src/Global.css')}</style>
        <style>${readBuilt('theme-base/Global.css')}</style>
        <style>${readBuilt('theme-neo/Global.css')}</style>
        <style>.row {color: var(--neo-color-text-default)} .badge {color: var(--neo-color-text-accent)} ${scopeCss}</style>
    </head><body class="neo-body neo-theme-neo-light"><div id="host"></div></body></html>`);

    return page.evaluate(count => {
        const
            body   = document.body,
            host   = document.getElementById('host'),
            median = values => values.sort((a, b) => a - b)[values.length >> 1],
            settle = () => body.offsetHeight,
            build  = scoped => {
                const fragment = document.createDocumentFragment();

                for (let i = 0; i < count; i++) {
                    const row = document.createElement('div'), badge = document.createElement('span');

                    row.className     = scoped ? 'row neo-theme-scope' : 'row';
                    badge.className   = 'badge';
                    badge.textContent = i;
                    scoped && row.style.setProperty('--neo-color-text-accent', `oklch(0.6 0.1 ${i % 360})`);
                    row.append(badge);
                    fragment.append(row)
                }

                return fragment
            },
            arm = scoped => {
                const colors = new Set(), mounts = [], switches = [];

                for (let i = 0; i < 9; i++) {
                    host.replaceChildren();
                    settle();

                    const fragment = build(scoped), start = performance.now();

                    host.append(fragment);
                    settle();
                    mounts.push(performance.now() - start)
                }

                for (let i = 0; i < 21; i++) {
                    const start = performance.now();

                    body.classList.toggle('neo-theme-neo-light');
                    body.classList.toggle('neo-theme-neo-dark');
                    settle();
                    switches.push(performance.now() - start);
                    colors.add(getComputedStyle(host.lastElementChild).color)
                }

                body.className = 'neo-body neo-theme-neo-light';

                return {colors: [...colors], mount: median(mounts), switch: median(switches)}
            };

        // The first pass pays for parsing and warms the caches both arms share
        arm(false);

        return {scoped: arm(true), unscoped: arm(false)}
    }, ROWS)
}

test.describe('The cost of many theme scopes', () => {
    test('1,000 scoped rows mount and switch theme within the measured bound', async ({page}) => {
        const {scoped, unscoped} = await measure(page);

        test.info().annotations.push({type: 'scope-cost', description: JSON.stringify({scoped, unscoped})});

        // Non-vacuity: a row's text flips between theme Neo's light and dark values in both arms
        expect(unscoped.colors).toHaveLength(2);
        expect(scoped.colors).toEqual(unscoped.colors);

        expect(scoped.mount  / unscoped.mount ).toBeLessThan(measured.mount  * MARGIN);
        expect(scoped.switch / unscoped.switch).toBeLessThan(measured.switch * MARGIN)
    });

    // More custom properties per scope cost Blink almost nothing, even 3,000 registered ones, because it resolves their
    // `var()` chains lazily. A heavier scope selector does cost, so the red control matches the scope through `:has()`:
    // six pairs with differing arguments, because one pair costs only about 2× on a hosted runner, under the bound.
    test('red control: a heavier scope selector breaks the bound', async ({page}) => {
        const {scoped, unscoped} = await measure(page, Array.from({length: 6}, (_, i) =>
            `.neo-theme-scope:has(> .badge:nth-child(${i + 1}):not(:empty)) {color: var(--neo-color-text-accent)} ` +
            `.neo-theme-scope:has(~ .row:nth-child(${i + 2}n) .badge) {outline-color: var(--neo-color-text-default)}`
        ).join(' '));

        test.info().annotations.push({type: 'scope-cost', description: JSON.stringify({scoped, unscoped})});

        expect(scoped.switch / unscoped.switch).toBeGreaterThan(measured.switch * MARGIN)
    })
});
