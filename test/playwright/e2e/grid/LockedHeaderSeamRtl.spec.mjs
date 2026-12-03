import {test, expect} from '../../fixtures.mjs';

const EXAMPLE_URL = '/examples/grid/lockedColumns/index.html';

/**
 * @summary Measures the single-column locked-end (`Updated`) header and first-row body cell seam geometry.
 * @param {import('@playwright/test').Page} page
 * @param {'ltr'|'rtl'} dir
 * @returns {Promise<{
 *     cellBorderLeftColor: String,
 *     cellBorderLeftWidth: String,
 *     cellBorderRightColor: String,
 *     cellBorderRightWidth: String,
 *     cellLeft: Number,
 *     cellWidth: Number,
 *     headerBorderLeftColor: String,
 *     headerBorderLeftWidth: String,
 *     headerBorderRightColor: String,
 *     headerBorderRightWidth: String,
 *     headerLeft: Number,
 *     headerWidth: Number
 * }>}
 */
async function probeLockedEndSeam(page, dir) {
    await page.setViewportSize({width: 1440, height: 800});
    await page.goto(EXAMPLE_URL);

    if (dir === 'rtl') {
        await page.evaluate(() => {
            document.documentElement.dir = 'rtl'
        })
    }

    const
        header = page.locator('.neo-grid-header-button.neo-locked-end').first(),
        cell   = page.locator('.neo-grid-cell.neo-locked-end-first-column').first();

    await expect(header).toBeVisible();
    await expect(cell).toBeVisible();

    return page.evaluate(() => {
        const
            headerEl    = document.querySelector('.neo-grid-header-button.neo-locked-end'),
            cellEl      = document.querySelector('.neo-grid-cell.neo-locked-end-first-column'),
            headerStyle = getComputedStyle(headerEl),
            cellStyle   = getComputedStyle(cellEl),
            headerRect  = headerEl.getBoundingClientRect(),
            cellRect    = cellEl.getBoundingClientRect();

        return {
            cellBorderLeftColor   : cellStyle.borderLeftColor,
            cellBorderLeftWidth   : cellStyle.borderLeftWidth,
            cellBorderRightColor  : cellStyle.borderRightColor,
            cellBorderRightWidth  : cellStyle.borderRightWidth,
            cellLeft              : headerRect.x === cellRect.x ? cellRect.x : Math.round(cellRect.x),
            cellWidth             : Math.round(cellRect.width),
            headerBorderLeftColor : headerStyle.borderLeftColor,
            headerBorderLeftWidth : headerStyle.borderLeftWidth,
            headerBorderRightColor: headerStyle.borderRightColor,
            headerBorderRightWidth: headerStyle.borderRightWidth,
            headerLeft            : headerRect.x === cellRect.x ? headerRect.x : Math.round(headerRect.x),
            headerWidth           : Math.round(headerRect.width)
        }
    })
}

test.describe('Locked-end header and body seam alignment', () => {
    for (const dir of ['ltr', 'rtl']) {
        test(`in ${dir.toUpperCase()}, the Updated header and first-row cell paint the same inline-start seam at the same x`, async ({page}) => {
            const seam = await probeLockedEndSeam(page, dir);

            expect(Math.abs(seam.headerLeft - seam.cellLeft), 'header and cell align on x').toBeLessThanOrEqual(1);
            expect(Math.abs(seam.headerWidth - seam.cellWidth), 'header and cell share width').toBeLessThanOrEqual(1);

            if (dir === 'rtl') {
                expect(seam.cellBorderRightWidth, 'body locked-end cell draws 1px right (inline-start) seam').toBe('1px');
                expect(seam.headerBorderRightWidth, 'header locked-end button draws 1px right (inline-start) seam').toBe('1px');
                expect(seam.headerBorderRightColor, 'header right seam is opaque').not.toBe('rgba(0, 0, 0, 0)');
                expect(seam.headerBorderRightColor, 'header and body paint matching right seam color').toBe(seam.cellBorderRightColor);
                expect(seam.headerBorderLeftColor, 'single locked-end header does not paint opposite left border').toBe('rgba(0, 0, 0, 0)')
            } else {
                expect(seam.cellBorderLeftWidth, 'body locked-end cell draws 1px left (inline-start) seam').toBe('1px');
                expect(seam.headerBorderLeftWidth, 'header locked-end button draws 1px left (inline-start) seam').toBe('1px');
                expect(seam.headerBorderLeftColor, 'header left seam is opaque').not.toBe('rgba(0, 0, 0, 0)');
                expect(seam.headerBorderLeftColor, 'header and body paint matching left seam color').toBe(seam.cellBorderLeftColor);
                expect(seam.headerBorderRightColor, 'single locked-end header does not paint opposite right border').toBe('rgba(0, 0, 0, 0)')
            }
        })
    }
});
