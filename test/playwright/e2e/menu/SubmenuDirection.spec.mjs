import {test, expect} from '../../fixtures.mjs';

const EXAMPLE_URL = '/examples/menu/list/index.html';

/**
 * @summary Opens the Group 1 submenu via real pointer hover and returns chevron + popup direction geometry.
 * @param {import('@playwright/test').Page} page
 * @param {'ltr'|'rtl'} dir
 * @returns {Promise<{chevronTransform: String, openedSide: String, parentLeft: Number, parentRight: Number, subLeft: Number, subRight: Number}>}
 */
async function probeGroup1Submenu(page, dir) {
    await page.setViewportSize({width: 1700, height: 950});
    await page.goto(EXAMPLE_URL);

    if (dir === 'rtl') {
        await page.evaluate(() => {
            document.documentElement.dir = 'rtl'
        })
    }

    const group1 = page.locator('.neo-menu-list .neo-list-item', {hasText: 'Group 1'}).first();
    await expect(group1).toBeVisible();
    await group1.hover();

    const subMenu = page.locator('.neo-menu-list').nth(1);
    await expect(subMenu).toBeVisible();
    await expect(subMenu).toHaveClass(/neo-aligned-(left|right)/);

    const
        parentBox = await group1.locator('xpath=ancestor::*[contains(@class, "neo-menu-list")]').first().boundingBox(),
        subBox    = await subMenu.boundingBox();

    const {chevronTransform, openedSide} = await group1.evaluate((item, subSel) => {
        const
            arrow = item.querySelector('.neo-arrow-icon'),
            sub   = document.querySelectorAll(subSel)[1];

        return {
            chevronTransform: getComputedStyle(arrow).transform,
            openedSide      : sub.classList.contains('neo-aligned-left') ? 'left' : 'right'
        }
    }, '.neo-menu-list');

    return {
        chevronTransform,
        openedSide,
        parentLeft : parentBox.x,
        parentRight: parentBox.x + parentBox.width,
        subLeft    : subBox.x,
        subRight   : subBox.x + subBox.width
    }
}

test.describe('Menu list submenu direction', () => {
    for (const dir of ['ltr', 'rtl']) {
        test(`in ${dir.toUpperCase()}, the submenu chevron matches the actual opening side`, async ({page}) => {
            const result = await probeGroup1Submenu(page, dir);

            if (result.openedSide === 'right') {
                expect(result.subLeft, 'right-aligned submenu opens at or right of parent right edge').toBeGreaterThanOrEqual(result.parentRight - 2);
                expect(result.chevronTransform, 'chevron points right when submenu opens right').toBe('none')
            } else {
                expect(result.subRight, 'left-aligned submenu opens at or left of parent left edge').toBeLessThanOrEqual(result.parentLeft + 2);
                expect(result.chevronTransform, 'chevron points left when submenu opens left').toBe('matrix(-1, 0, 0, 1, 0, 0)')
            }
        })
    }
});
