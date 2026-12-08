import {expect, test} from '@playwright/test';

const APP = '/examples/theme/kitchenSink/index.html';

/**
 * @summary Opens the kitchen sink on a theme and collects every console and page error.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<Object>}
 */
async function openKitchenSink(page, theme) {
    const errors = [];

    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));

    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`${APP}?theme=${theme}`);

    const view = page.locator('.neo-kitchen-sink');

    await expect(view.locator('.neo-kitchen-sink-card')).toHaveCount(48);

    // Ensure lazy Grid card is hydrated so flush gridHeaderGap is measurable
    const gridCard = view.locator('.neo-kitchen-sink-card', {has: page.locator('h2', {hasText: /^Grid$/})});
    await gridCard.scrollIntoViewIfNeeded();
    await expect(gridCard).toHaveAttribute('data-hydrated', 'true');
    await expect(gridCard.locator('.neo-grid-header-toolbar')).toBeVisible();

    return {errors, view}
}

/**
 * @summary Measures medium Button, TextField input wrapper, standalone Toolbar height/gap, and flush subclass gaps.
 * @param {import('@playwright/test').Locator} view
 * @returns {Promise<Object>}
 */
async function measureControls(view) {
    return view.evaluate(root => {
        const cards      = [...root.querySelectorAll('.neo-kitchen-sink-card')],
              cardByName = name => cards.find(el => el.querySelector('h2')?.innerText.trim() === name),
              buttonCard = cardByName('Button'),
              formCard   = cardByName('Text & Email'),
              barCard    = cardByName('Toolbar'),
              gridCard   = cardByName('Grid'),
              tabCard    = cardByName('Tab'),
              medBtn     = [...buttonCard.querySelectorAll('.neo-button')].find(el => el.innerText.trim() === 'Medium'),
              textWrap   = formCard.querySelector('.neo-textfield .neo-input-wrapper'),
              toolbar    = barCard.querySelector('.neo-toolbar'),
              barBtns    = [...toolbar.querySelectorAll('.neo-button')],
              gridHdr    = gridCard.querySelector('.neo-grid-header-toolbar'),
              tabHdr     = tabCard.querySelector('.neo-tab-header-toolbar');

        return {
            buttonHeight   : Math.round(medBtn.getBoundingClientRect().height),
            fieldHeight    : Math.round(textWrap.getBoundingClientRect().height),
            gridHeaderGap  : getComputedStyle(gridHdr).columnGap,
            tabHeaderGap   : getComputedStyle(tabHdr).columnGap,
            toolbarBtnGapPx: Math.round(barBtns[1].getBoundingClientRect().left - barBtns[0].getBoundingClientRect().right),
            toolbarGap     : getComputedStyle(toolbar).columnGap,
            toolbarHeight  : Math.round(toolbar.getBoundingClientRect().height)
        }
    })
}

const THEME_SCALES = [
    {
        theme      : 'neo-theme-neo-light',
        default    : {buttonHeight: 32, fieldHeight: 25, toolbarHeight: 42, toolbarBtnGapPx: 4},
        compact    : {buttonHeight: 26, fieldHeight: 21, toolbarHeight: 36, toolbarBtnGapPx: 2},
        comfortable: {buttonHeight: 44, fieldHeight: 35, toolbarHeight: 54, toolbarBtnGapPx: 8}
    },
    {
        theme      : 'neo-theme-material-dark',
        default    : {buttonHeight: 40, fieldHeight: 56, toolbarHeight: 50, toolbarBtnGapPx: 8},
        compact    : {buttonHeight: 32, fieldHeight: 46, toolbarHeight: 42, toolbarBtnGapPx: 2},
        comfortable: {buttonHeight: 48, fieldHeight: 64, toolbarHeight: 58, toolbarBtnGapPx: 8}
    }
];

test.describe('ADR 0044 Engine density classes & toolbar gap', () => {
    for (const expected of THEME_SCALES) {
        const {theme} = expected;

        test(`scales Button, TextField, and Toolbar heights from ${theme}'s own control scale`, async ({page}) => {
            const {errors, view} = await openKitchenSink(page, theme),
                  blair          = view.locator('.neo-list-item', {hasText: 'Blair'}),
                  project        = view.getByLabel('Project', {exact: true}),
                  settingsBtn    = view.locator('.neo-kitchen-sink-settings-button'),
                  popover        = view.locator('.neo-kitchen-sink-settings-popover'),
                  densityBar     = popover.locator('.neo-segmented-button[aria-label="Density"]');

            await blair.click();
            await expect(blair).toHaveClass(/\bneo-selected\b/);
            await project.fill('Atlas Density');

            const defaults = await measureControls(view);

            // Standalone toolbar separates adjacent buttons via --neo-toolbar-gap while flush headers stay 0px
            expect(defaults.buttonHeight).toBe(expected.default.buttonHeight);
            expect(defaults.fieldHeight).toBe(expected.default.fieldHeight);
            expect(defaults.toolbarHeight).toBe(expected.default.toolbarHeight);
            expect(defaults.toolbarBtnGapPx).toBe(expected.default.toolbarBtnGapPx);
            expect(defaults.gridHeaderGap).toBe('0px');
            expect(defaults.tabHeaderGap).toBe('0px');

            await settingsBtn.click();
            await expect(popover).toBeVisible();
            await expect(densityBar.getByRole('button', {name: 'Default', exact: true})).toHaveAttribute('aria-pressed', 'true');

            await densityBar.getByRole('button', {name: 'Compact', exact: true}).click();
            await expect(view).toHaveClass(/\bneo-density-compact\b/);

            const compact = await measureControls(view);

            expect(compact.buttonHeight).toBe(expected.compact.buttonHeight);
            expect(compact.fieldHeight).toBe(expected.compact.fieldHeight);
            expect(compact.toolbarHeight).toBe(expected.compact.toolbarHeight);
            expect(compact.toolbarBtnGapPx).toBe(expected.compact.toolbarBtnGapPx);
            expect(compact.gridHeaderGap).toBe('0px');
            expect(compact.tabHeaderGap).toBe('0px');

            await densityBar.getByRole('button', {name: 'Comfortable', exact: true}).click();
            await expect(view).toHaveClass(/\bneo-density-comfortable\b/);
            await expect(view).not.toHaveClass(/\bneo-density-compact\b/);

            const comfortable = await measureControls(view);

            expect(comfortable.buttonHeight).toBe(expected.comfortable.buttonHeight);
            expect(comfortable.fieldHeight).toBe(expected.comfortable.fieldHeight);
            expect(comfortable.toolbarHeight).toBe(expected.comfortable.toolbarHeight);
            expect(comfortable.toolbarBtnGapPx).toBe(expected.comfortable.toolbarBtnGapPx);

            // Returning to Default restores default geometry while preserving edits and selection
            await densityBar.getByRole('button', {name: 'Default', exact: true}).click();
            await expect(view).not.toHaveClass(/\bneo-density-comfortable\b/);

            const restored = await measureControls(view);

            expect(restored.buttonHeight).toBe(defaults.buttonHeight);
            expect(restored.fieldHeight).toBe(defaults.fieldHeight);
            expect(restored.toolbarHeight).toBe(defaults.toolbarHeight);
            await expect(blair).toHaveClass(/\bneo-selected\b/);
            await expect(project).toHaveValue('Atlas Density');
            expect(errors).toEqual([])
        })
    }

    test('nested container carrying a density class auto-projects neo-theme-scope and scales child controls', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, 'neo-theme-neo-light'),
              worker         = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
              viewportId     = await view.getAttribute('id'),
              defaults       = await measureControls(view);

        expect(worker).toBeDefined();

        let nestedId;

        try {
            nestedId = await worker.evaluate(async parentId => {
                const [{default: Container}, {default: Button}, {default: TextField}] = await Promise.all([
                    import('../container/Base.mjs'),
                    import('../button/Base.mjs'),
                    import('../form/field/Text.mjs')
                ]);

                const viewport = Neo.getComponent(parentId),
                      panel    = viewport.add({
                          module: Container,
                          cls   : ['neo-density-compact'],
                          flex  : 'none',
                          layout: 'hbox',
                          items : [
                              {module: Button,    text: 'Nested Compact'},
                              {module: TextField, hideLabel: true, value: 'Nested Field'}
                          ]
                      });

                return panel.id
            }, viewportId);

            const nested = page.locator(`[id="${nestedId}"]`);

            await expect(nested).toBeVisible();
            await expect(nested).toHaveClass(/\bneo-density-compact\b/);
            await expect(nested).toHaveClass(/\bneo-theme-scope\b/);

            const compactMetrics = await nested.evaluate(node => ({
                buttonHeight: Math.round(node.querySelector('.neo-button').getBoundingClientRect().height),
                fieldHeight : Math.round(node.querySelector('.neo-input-wrapper').getBoundingClientRect().height)
            }));

            // Clearing the density class removes auto-projected neo-theme-scope and restores default sizes
            await worker.evaluate(id => {Neo.getComponent(id).cls = []}, nestedId);
            await expect(nested).not.toHaveClass(/\bneo-density-compact\b/);
            await expect(nested).not.toHaveClass(/\bneo-theme-scope\b/);

            const restoredMetrics = await nested.evaluate(node => ({
                buttonHeight: Math.round(node.querySelector('.neo-button').getBoundingClientRect().height),
                fieldHeight : Math.round(node.querySelector('.neo-input-wrapper').getBoundingClientRect().height)
            }));

            expect(compactMetrics.buttonHeight).toBeLessThan(restoredMetrics.buttonHeight);
            expect(compactMetrics.fieldHeight).toBeLessThan(restoredMetrics.fieldHeight);
            expect(restoredMetrics.buttonHeight).toBe(defaults.buttonHeight);
            expect(errors).toEqual([])
        } finally {
            if (nestedId) {
                await worker.evaluate(([parentId, childId]) => {
                    Neo.getComponent(parentId)?.remove(childId, true)
                }, [viewportId, nestedId])
            }
        }
    })
});
