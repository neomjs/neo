import {expect, test} from '@playwright/test';

const app = '/examples/theme/shorelineSurvey/index.html?theme=neo-theme-euclid-light';

/**
 * @summary Checks the rendered chart labels against the native marker buttons.
 * @param {import('@playwright/test').Locator} desk
 * @returns {Promise<void>}
 */
async function expectClearChart(desk) {
    const geometry = await desk.evaluate(root => {
        const markers = [...root.querySelectorAll('.shore-map-button')],
              labels  = [...root.querySelectorAll('.shore-water-label, .shore-scale')];

        return {
            documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            deskOverflow    : root.scrollWidth > root.clientWidth,
            labelCollisions : markers.flatMap(marker => {
                const button = marker.getBoundingClientRect();

                return labels.filter(label => {
                    const box = label.getBoundingClientRect();

                    return button.left < box.right && button.right > box.left &&
                           button.top < box.bottom && button.bottom > box.top
                }).map(label => [marker.textContent.trim(), label.getAttribute('class')])
            })
        }
    });

    expect(geometry).toEqual({documentOverflow: false, deskOverflow: false, labelCollisions: []})
}

for (const {width, height} of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    test(`Shoreline Survey keeps its linked selection and chart clear at ${width}×${height}`, async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.setViewportSize({width, height});
        await page.goto(app);

        const desk       = page.locator('.shore-desk'),
              chart      = page.getByRole('img', {name: 'Coastal survey chart with four transects'}),
              profile    = page.locator('.shore-profile'),
              logA       = page.getByRole('button', {name: 'North Shelf', exact: true}),
              logB       = page.getByRole('button', {name: 'Inlet Approach', exact: true}),
              chartA     = page.getByRole('button', {name: 'Select North Shelf on the chart'}),
              chartC     = page.getByRole('button', {name: 'Select Mid Reach on the chart'}),
              activeLine = chart.locator('.shore-transect.shore-transect-selected'),
              soundings  = page.getByRole('button', {name: 'Soundings'});

        await expect(desk).toHaveClass(/neo-theme-euclid-light/);
        await expect(chart).toBeVisible();
        await expect(page.getByRole('heading', {name: 'Transect log'})).toBeVisible();
        await expect(page.getByRole('heading', {name: 'Depth profile'})).toBeVisible();
        await expect(logB).toHaveAttribute('aria-pressed', 'true');
        await expect(activeLine).toHaveAttribute('x1', '334');
        await expect(profile).toHaveAttribute('aria-label', 'Depth profile for Inlet Approach, zero to forty metres');
        await expect(desk.locator('.shore-map-button')).toHaveCount(4);
        await expect(chart.locator('.shore-water-label')).toBeVisible();
        await expect(chart.locator('.shore-scale')).toBeVisible();
        await expectClearChart(desk);
        const inletProfile = await profile.locator('.shore-profile-line').getAttribute('d');

        // A chart pick updates every other view from the same survey selection.
        await chartC.click();
        await expect(chartC).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByRole('button', {name: 'Mid Reach', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(activeLine).toHaveAttribute('x1', '255');
        await expect(profile).toHaveAttribute('aria-label', 'Depth profile for Mid Reach, zero to forty metres');
        await expect(page.locator('.shore-profile-name')).toHaveText('Mid Reach');
        await expect(page.locator('.shore-metric').nth(1)).toHaveText('36 m');

        // Keyboard selection in the log drives the chart, profile, and readouts together.
        await logA.focus();
        await page.keyboard.press('Enter');
        await expect(logA).toHaveAttribute('aria-pressed', 'true');
        await expect(chartA).toHaveAttribute('aria-pressed', 'true');
        await expect(chartC).toHaveAttribute('aria-pressed', 'false');
        await expect(activeLine).toHaveAttribute('x1', '392');
        await expect(profile).toHaveAttribute('aria-label', 'Depth profile for North Shelf, zero to forty metres');
        await expect(profile.locator('.shore-profile-line')).not.toHaveAttribute('d', inletProfile);
        await expect(page.locator('.shore-active-name')).toHaveText('North Shelf');
        await expect(page.locator('.shore-profile-name')).toHaveText('North Shelf');
        await expect(page.locator('.shore-metric').nth(1)).toHaveText('28 m');
        await expect(page.locator('.shore-metric').nth(0)).toHaveText('6.58 km');

        await expect(chart.locator('.shore-sounding')).toHaveCount(20);
        await expect(soundings).toHaveAttribute('aria-pressed', 'true');
        await soundings.click();
        await expect(chart.locator('.shore-sounding')).toHaveCount(0);
        await expect(soundings).toHaveAttribute('aria-pressed', 'false');

        await page.getByRole('button', {name: 'Switch to Margin Rule Dark', exact: true}).click();
        await expect(desk).toHaveClass(/neo-theme-euclid-dark/);
        await expect(logA).toHaveAttribute('aria-pressed', 'true');
        await expect(chartA).toHaveAttribute('aria-pressed', 'true');
        await expect(activeLine).toHaveAttribute('x1', '392');
        await expect(chart.locator('.shore-sounding')).toHaveCount(0);
        await expect(soundings).toHaveAttribute('aria-pressed', 'false');
        await expect(profile).toHaveAttribute('aria-label', 'Depth profile for North Shelf, zero to forty metres');
        await expect(page.locator('.shore-metric').nth(1)).toHaveText('28 m');

        await expectClearChart(desk);
        expect(pageErrors).toEqual([])
    })
}
