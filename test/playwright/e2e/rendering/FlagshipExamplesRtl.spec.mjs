import {test, expect} from '../../fixtures.mjs';

/**
 * Sets `dir="rtl"` before Neo boots so logical CSS rules apply from first paint.
 * @param {import('@playwright/test').Page} page
 */
async function enableRtl(page) {
    await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
            document.documentElement.dir = 'rtl';
        });
    });
}

test.describe('Flagship examples and Portal Examples RTL layout', () => {
    test('Birthday Book mirrors theme toggle, hero scrim, and roster alignment in RTL', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await enableRtl(page);
        await page.goto('/examples/calendar/birthdays/index.html');
        await expect(page.getByRole('heading', {name: 'The birthday book'})).toBeVisible();

        const metrics = await page.evaluate(() => {
            const theme    = document.querySelector('.birthday-theme');
            const byline   = document.querySelector('.birthday-byline');
            const masthead = document.querySelector('.birthday-masthead');
            const heroArt  = document.querySelector('.birthday-hero-art');
            const person   = document.querySelector('.birthday-person');

            return {
                bylineRect   : byline.getBoundingClientRect().toJSON(),
                heroTransform: getComputedStyle(heroArt).transform,
                mastheadRect : masthead.getBoundingClientRect().toJSON(),
                personAlign  : getComputedStyle(person).textAlign,
                scrimBg      : getComputedStyle(masthead, '::before').backgroundImage,
                themeRect    : theme.getBoundingClientRect().toJSON()
            };
        });

        // Theme toggle sits on the inline-end (left) side without colliding with the inline-start byline.
        expect(metrics.themeRect.right).toBeLessThan(metrics.bylineRect.left);
        expect(metrics.themeRect.left - metrics.mastheadRect.left).toBeLessThan(40);
        expect(metrics.personAlign).toBe('start');
        expect(metrics.heroTransform).toBe('matrix(-1, 0, 0, 1, 0, 0)');
        expect(metrics.scrimBg).toContain('270deg');
    });

    test('Issues Showcase Grid drops inline-end cell borders and keeps state-dot gap in RTL', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await enableRtl(page);
        // The example loads its rows from another host
        await page.route('**/resources_pub/data/neo_issues.json*', route => route.fulfill({
            json: [{id: 1, title: 'A cell in a right-to-left page', type: 'Bug', state: 'Open', created: '2026-10-11'}]
        }));
        await page.goto('/examples/grid/issues/index.html');
        await expect(page.locator('.issues-state').first()).toBeVisible();

        const metrics = await page.evaluate(() => {
            const cell  = document.querySelector('.neo-grid-row .neo-grid-cell');
            const state = document.querySelector('.issues-state');

            return {
                cellBorderLeft: getComputedStyle(cell).borderLeftWidth,
                dotMarginLeft : getComputedStyle(state, '::before').marginLeft,
                dotMarginRight: getComputedStyle(state, '::before').marginRight,
                statePadLeft  : getComputedStyle(state).paddingLeft,
                statePadRight : getComputedStyle(state).paddingRight
            };
        });

        expect(metrics.cellBorderLeft).toBe('0px');
        expect(metrics.statePadRight).toBe('8px');
        expect(metrics.statePadLeft).toBe('10px');
        expect(metrics.dotMarginLeft).toBe('6px');
        expect(metrics.dotMarginRight).toBe('0px');
    });

    test('Big Data and Tree Big Data settings drawers mirror to inline-end in RTL', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await enableRtl(page);

        for (const spec of [
            {
                controlsSel: '.neo-examples-bigdata-controls-container',
                mainSel    : '.neo-examples-bigdata-maincontainer',
                url        : '/examples/grid/bigData/index.html'
            },
            {
                controlsSel: '.neo-examples-treebigdata-controls-container',
                mainSel    : '.neo-examples-treebigdata-maincontainer',
                url        : '/examples/grid/treeBigData/index.html'
            }
        ]) {
            await page.goto(spec.url);
            const toggle = page.locator(`${spec.controlsSel} .controls-container-button`);
            await expect(toggle).toBeVisible();

            const collapsedBox = await toggle.boundingBox();
            expect(collapsedBox.x).toBeLessThan(80);

            await toggle.click();
            await expect(page.locator(`${spec.controlsSel}.neo-expanded`)).toBeVisible();

            await expect.poll(async () => {
                const expanded = await page.evaluate(({controlsSel, mainSel}) => {
                    const controls = document.querySelector(controlsSel);
                    const main     = document.querySelector(mainSel);

                    return {
                        controlsLeft: controls.getBoundingClientRect().left,
                        mainPadLeft : parseFloat(getComputedStyle(main).paddingLeft),
                        mainPadRight: parseFloat(getComputedStyle(main).paddingRight)
                    };
                }, spec);

                return expanded.controlsLeft <= 2
                    && expanded.mainPadLeft >= 240
                    && expanded.mainPadRight < 40;
            }).toBe(true);
        }
    });

    test('Export to CSV pane divider stays on inline-start between grid and preview in RTL', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await enableRtl(page);
        await page.goto('/examples/grid/export/index.html');
        await page.getByRole('button', {name: /Show CSV/i}).click();
        await expect(page.locator('.export-pane')).toBeVisible();

        const borders = await page.evaluate(() => {
            const pane  = document.querySelector('.export-pane');
            const style = getComputedStyle(pane);

            return {
                borderLeft : style.borderLeftWidth,
                borderRight: style.borderRightWidth
            };
        });

        expect(borders.borderRight).toBe('1px');
        expect(borders.borderLeft).toBe('0px');
    });

    test('Portal Examples sidebar divider, find icon, and mobile group caret mirror in RTL', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await enableRtl(page);
        await page.goto('/apps/portal/index.html#/examples', {waitUntil: 'domcontentloaded'});
        await expect(page.locator('.portal-examples-sidebar')).toBeVisible({timeout: 20000});

        const desktop = await page.evaluate(() => {
            const sidebar   = document.querySelector('.portal-examples-sidebar');
            const findField = document.querySelector('.portal-examples-sidebar .portal-examples-find-field');
            const input     = findField.querySelector('.neo-textfield-input');

            return {
                iconLeft      : getComputedStyle(findField, '::before').left,
                iconRight     : getComputedStyle(findField, '::before').right,
                inputPadRight : getComputedStyle(input).paddingRight,
                sidebarBorderL: getComputedStyle(sidebar).borderLeftWidth,
                sidebarBorderR: getComputedStyle(sidebar).borderRightWidth
            };
        });

        expect(desktop.sidebarBorderL).toBe('1px');
        expect(desktop.sidebarBorderR).toBe('0px');
        expect(desktop.iconRight).toBe('10px');
        expect(desktop.inputPadRight).toBe('30px');

        await page.setViewportSize({width: 390, height: 844});
        await expect(page.locator('.portal-examples-group-button')).toBeVisible();

        const mobile = await page.evaluate(() => {
            const button    = document.querySelector('.portal-examples-group-button');
            const findField = document.querySelector('.portal-examples-group-crumb .portal-examples-find-field');
            const input     = findField.querySelector('.neo-textfield-input');

            return {
                caretMarginLeft : getComputedStyle(button, '::after').marginLeft,
                caretMarginRight: getComputedStyle(button, '::after').marginRight,
                iconRight       : getComputedStyle(findField, '::before').right,
                inputPadRight   : getComputedStyle(input).paddingRight
            };
        });

        expect(mobile.caretMarginRight).toBe('8px');
        expect(mobile.caretMarginLeft).toBe('0px');
        expect(mobile.iconRight).toBe('8px');
        expect(mobile.inputPadRight).toBe('26px');
    });
});
