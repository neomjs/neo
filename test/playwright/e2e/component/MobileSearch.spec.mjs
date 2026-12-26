import {expect, test} from '@playwright/test';

const THEMES = [
    'neo-theme-neo-light',
    'neo-theme-neo-dark',
    'neo-theme-material-light',
    'neo-theme-material-dark'
];
const URL = '/examples/list/mobileSearch/index.html';

test.use({hasTouch: true, viewport: {width: 390, height: 844}});

/**
 * @summary Waits until the mobile search directory has rendered its chips and initial place rows.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function openMobileSearch(page, url=URL) {
    await page.goto(url);

    const chips         = page.locator('.neo-mobile-search-chips .neo-list-item'),
          clearButton   = page.getByRole('button', {name: 'Reset', exact: true}),
          emptyState    = page.locator('.neo-mobile-search-empty'),
          resetButton   = emptyState.locator('.neo-empty-state-action'),
          resultRows    = page.locator('.neo-mobile-search-results .neo-list-item'),
          searchInput   = page.locator('.neo-searchfield input.neo-textfield-input'),
          statusLabel   = page.locator('.neo-mobile-search-status'),
          themeSwitcher = page.locator('.neo-themeswitcher');

    await expect(searchInput).toBeVisible();
    await expect(chips).toHaveCount(4);
    await expect(resultRows).toHaveCount(10);
    await expect(statusLabel).toHaveText('10 places found');
    await expect(emptyState).toBeHidden();

    return {chips, clearButton, emptyState, resetButton, resultRows, searchInput, statusLabel, themeSwitcher}
}

/**
 * @summary Returns the bounding box for a locator and asserts WCAG 2.5.8 minimum target dimensions.
 * @param {import('@playwright/test').Locator} locator
 * @param {String} label
 * @param {Number} [minSize=24]
 */
async function expectMinTargetSize(locator, label, minSize=24) {
    const rect = await locator.evaluate(node => {
        const box = node.getBoundingClientRect();
        return {height: box.height, left: box.left, right: box.right, width: box.width}
    });

    expect(rect.width,  `${label} width >= ${minSize}px`).toBeGreaterThanOrEqual(minSize);
    expect(rect.height, `${label} height >= ${minSize}px`).toBeGreaterThanOrEqual(minSize);

    return rect
}

test('touch journey, target sizes, theme switcher menu, and empty-state recovery', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    const {
        chips, clearButton, emptyState, resetButton, resultRows, searchInput, statusLabel, themeSwitcher
    } = await openMobileSearch(page);

    await expect(clearButton).toBeHidden();
    await expect(page.locator('.neo-searchfield .neo-field-trigger:not(.neo-is-hidden)')).toHaveCount(0);

    // WCAG 2.5.8 target size checks (and ThemeSwitcher >= 32x32)
    await expectMinTargetSize(searchInput, 'search input');
    await expectMinTargetSize(themeSwitcher, 'ThemeSwitcher button', 32);
    await expectMinTargetSize(resultRows.first(), 'first result row');

    for (let i = 0; i < 4; i++) {
        await expectMinTargetSize(chips.nth(i).locator('.neo-chip'), `chip ${i}`);
    }

    // ThemeSwitcher opens the theme catalog menu cleanly at 390x844
    await themeSwitcher.tap();
    const menuItems = page.locator('.neo-menu-list .neo-list-item');
    await expect.poll(() => menuItems.count()).toBeGreaterThanOrEqual(4);
    await page.keyboard.press('Escape');
    await expect(menuItems).toHaveCount(0);

    // Tap Coffee chip -> narrows to 5 places and reveals >= 24x24 Reset button
    const coffeeChip = chips.filter({hasText: 'Coffee'});
    await coffeeChip.tap();
    await expect(coffeeChip).toHaveAttribute('aria-selected', 'true');
    await expect(statusLabel).toHaveText('5 places found');
    await expect(resultRows).toHaveCount(5);
    await expect(clearButton).toBeVisible();
    await expectMinTargetSize(clearButton, 'Reset button');

    // Type query -> narrows further and shows >= 24x24 clear trigger
    await searchInput.fill('harbor');
    await expect(statusLabel).toHaveText('1 place found');
    await expect(resultRows).toHaveCount(1);
    await expect(resultRows.first()).toContainText('Harbor Roasters');

    const clearTrigger = page.locator('.neo-searchfield .neo-field-trigger:not(.neo-is-hidden)');
    await expect(clearTrigger).toBeVisible();
    await expectMinTargetSize(clearTrigger, 'search clear trigger');

    // Unmatched query -> EmptyState visible, ResultList and inline Reset button hidden
    await searchInput.fill('observatory');
    await expect(statusLabel).toHaveText('0 places found');
    await expect(page.locator('.neo-mobile-search-results')).toBeHidden();
    await expect(clearButton).toBeHidden();
    await expect(emptyState).toBeVisible();
    await expect(emptyState).toContainText('No matching places');
    await expectMinTargetSize(resetButton, 'EmptyState reset button');

    // Tap Reset search & filters -> restores all 10 places
    await resetButton.tap();
    await expect(emptyState).toBeHidden();
    await expect(resultRows).toHaveCount(10);
    await expect(statusLabel).toHaveText('10 places found');
    await expect(searchInput).toHaveValue('');
    await expect(clearButton).toBeHidden();

    for (let i = 0; i < 4; i++) {
        await expect(chips.nth(i)).not.toHaveAttribute('aria-selected', 'true');
        await expect(chips.nth(i)).not.toHaveClass(/\bneo-selected\b/);
    }

    expect(errors).toEqual([])
});

test('keyboard-only journey across search, chip arrows/Enter/Space, and empty-state recovery', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    const {chips, emptyState, resetButton, resultRows, searchInput, statusLabel} = await openMobileSearch(page);

    // Tab until the search input receives focus (Clear is disabled, ThemeSwitcher comes first)
    for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Tab');
        if (await searchInput.evaluate(node => node === document.activeElement)) {
            break
        }
    }
    await expect(searchInput).toBeFocused();

    await page.keyboard.type('garden');
    await expect(statusLabel).toHaveText('1 place found');
    await expect(resultRows).toHaveCount(1);
    await expect(resultRows.first()).toContainText('Lantern Tea & Coffee');

    // Tab into ChipList -> first chip ('Coffee') focused
    await page.keyboard.press('Tab');
    await expect(chips.nth(0).locator('.neo-chip')).toBeFocused();

    // Enter toggles Coffee on
    await page.keyboard.press('Enter');
    await expect(chips.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(statusLabel).toHaveText('1 place found');

    // ArrowRight -> Quiet, Space toggles Quiet on
    await page.keyboard.press('ArrowRight');
    await expect(chips.nth(1).locator('.neo-chip')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(chips.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(statusLabel).toHaveText('1 place found');

    // ArrowRight -> Transit, Space toggles Transit on -> 0 matches -> EmptyState
    await page.keyboard.press('ArrowRight');
    await expect(chips.nth(2).locator('.neo-chip')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(chips.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(statusLabel).toHaveText('0 places found');
    await expect(emptyState).toBeVisible();

    // Enter toggles Transit back off -> restores 1 match, then Enter toggles it back on -> EmptyState
    await page.keyboard.press('Enter');
    await expect(chips.nth(2)).not.toHaveAttribute('aria-selected', 'true');
    await expect(chips.nth(2)).not.toHaveClass(/\bneo-selected\b/);
    await expect(statusLabel).toHaveText('1 place found');

    await page.keyboard.press('Enter');
    await expect(chips.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(emptyState).toBeVisible();

    // Tab to Reset search & filters button and press Enter -> full recovery + focus back in searchInput
    await page.keyboard.press('Tab');
    await expect(resetButton).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(emptyState).toBeHidden();
    await expect(resultRows).toHaveCount(10);
    await expect(statusLabel).toHaveText('10 places found');
    await expect(searchInput).toHaveValue('');
    await expect(searchInput).toBeFocused();

    for (let i = 0; i < 4; i++) {
        await expect(chips.nth(i)).not.toHaveAttribute('aria-selected', 'true');
        await expect(chips.nth(i)).not.toHaveClass(/\bneo-selected\b/);
    }

    expect(errors).toEqual([])
});

test.describe('all 4 themes at 390x844', () => {
    for (const theme of THEMES) {
        test(`${theme}: populated + empty states fit without overflow or clipping`, async ({page}, testInfo) => {
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));

            const {chips, emptyState, resetButton, resultRows, searchInput, statusLabel} = await openMobileSearch(page, `${URL}?theme=${theme}`);

            await expect(page.locator(`.neo-mobile-search-viewport.${theme}`)).toBeAttached();

            // Select Coffee chip so populated capture shows active chip + unselected chips + results
            await chips.filter({hasText: 'Coffee'}).tap();
            await expect(statusLabel).toHaveText('5 places found');
            await expect(resultRows).toHaveCount(5);

            const layoutStats = await page.evaluate(() => {
                const viewport   = document.querySelector('.neo-mobile-search-viewport'),
                      chipItems  = Array.from(document.querySelectorAll('.neo-mobile-search-chips .neo-chip')),
                      firstChip  = chipItems[0],
                      selectedEl = document.querySelector('.neo-mobile-search-chips .neo-list-item[aria-selected="true"] .neo-chip');

                return {
                    chipBoxes    : chipItems.map(el => {
                        const r = el.getBoundingClientRect();
                        return {left: r.left, right: r.right, top: r.top, bottom: r.bottom}
                    }),
                    chipColor  : getComputedStyle(firstChip).color,
                    selectedBg : getComputedStyle(selectedEl).backgroundColor,
                    scrollWidth: document.documentElement.scrollWidth,
                    viewportBg : getComputedStyle(viewport).backgroundColor
                }
            });

            expect(layoutStats.scrollWidth, `${theme} populated horizontal overflow`).toBeLessThanOrEqual(390);
            expect(layoutStats.viewportBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(layoutStats.selectedBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(layoutStats.chipColor).not.toBe('rgba(0, 0, 0, 0)');

            for (const [index, box] of layoutStats.chipBoxes.entries()) {
                expect(box.left,  `${theme} chip ${index} left`).toBeGreaterThanOrEqual(0);
                expect(box.right, `${theme} chip ${index} right`).toBeLessThanOrEqual(390);
            }

            await page.screenshot({
                path: testInfo.outputPath(`${theme}-populated-390x844.png`)
            });

            // Trigger empty state
            await searchInput.fill('no-such-place');
            await expect(statusLabel).toHaveText('0 places found');
            await expect(emptyState).toBeVisible();
            await expect(resetButton).toBeVisible();

            const emptyStats = await page.evaluate(() => {
                const emptyBox = document.querySelector('.neo-mobile-search-empty').getBoundingClientRect(),
                      btnBox   = document.querySelector('.neo-mobile-search-empty .neo-empty-state-action').getBoundingClientRect();

                return {
                    btnLeft    : btnBox.left,
                    btnRight   : btnBox.right,
                    btnBottom  : btnBox.bottom,
                    emptyLeft  : emptyBox.left,
                    emptyRight : emptyBox.right,
                    scrollWidth: document.documentElement.scrollWidth
                }
            });

            expect(emptyStats.scrollWidth, `${theme} empty horizontal overflow`).toBeLessThanOrEqual(390);
            expect(emptyStats.emptyLeft).toBeGreaterThanOrEqual(0);
            expect(emptyStats.emptyRight).toBeLessThanOrEqual(390);
            expect(emptyStats.btnLeft).toBeGreaterThanOrEqual(0);
            expect(emptyStats.btnRight).toBeLessThanOrEqual(390);
            expect(emptyStats.btnBottom).toBeLessThanOrEqual(844);

            await page.screenshot({
                path: testInfo.outputPath(`${theme}-empty-390x844.png`)
            });

            expect(errors).toEqual([])
        })
    }
});
