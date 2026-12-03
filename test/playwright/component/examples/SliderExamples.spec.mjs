import {expect, test} from '@playwright/test';

const
    COMPONENT_ROUTE = '/examples/component/slider/index.html',
    FORM_ROUTE      = '/examples/form/field/slider/index.html';

/**
 * @summary Attaches console.error and pageerror collectors for the active test page.
 * @param {import('@playwright/test').Page} page
 * @returns {String[]}
 */
function trackErrors(page) {
    const errors = [];

    page.on('console', msg => {
        if (msg.type() === 'error') {
            errors.push(`console.error: ${msg.text()}`)
        }
    });

    page.on('pageerror', err => {
        errors.push(`pageerror: ${err.message}`)
    });

    return errors
}

/**
 * @summary Clicks an inspector radio option scoped by its field `name` and `valueLabel`.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 * @param {String} label
 */
async function selectInspectorRadio(page, name, label) {
    await page.locator(`.neo-configuration-panel .neo-radiofield:has(input[name="${name}"])`, {hasText: label})
        .locator('label.neo-checkbox-label')
        .click()
}

/**
 * @summary Clicks an inspector checkbox option by its label text.
 * @param {import('@playwright/test').Page} page
 * @param {String} label
 */
async function toggleInspectorCheckbox(page, label) {
    await page.locator('.neo-configuration-panel .neo-checkboxfield:not(.neo-radiofield)', {hasText: label})
        .locator('label.neo-checkbox-label')
        .click()
}

/**
 * @summary Switches the active theme via the inspector ThemeSwitcher menu.
 * @param {import('@playwright/test').Page} page
 * @param {String} targetTheme
 */
async function switchTheme(page, targetTheme) {
    const label = targetTheme === 'neo-theme-neo-dark' ? 'Neo Dark' : 'Neo Light';

    await page.locator('.neo-themeswitcher').click();
    await page.locator('.neo-themeswitcher-menu').getByText(label, {exact: true}).click();
    await expect(page.locator('.neo-viewport')).toHaveClass(new RegExp(targetTheme))
}

test.describe('examples/component/slider', () => {
    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`loads cleanly in ${theme} and demonstrates keyboard, release-snap drag, dual-thumb, vertical, anchored tooltip, EQ rack, and Hue swatch`, async ({page}) => {
            const errors = trackErrors(page);

            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(`${COMPONENT_ROUTE}?theme=${theme}`);

            const
                stage            = page.locator('.neo-workbench-stage'),
                primarySlider    = stage.locator('.neo-example-container > .neo-slider'),
                primaryThumb     = primarySlider.getByRole('slider', {name: 'Primary slider'}),
                rawReadout       = stage.locator('[data-readout="raw"]'),
                committedReadout = stage.locator('[data-readout="committed"]');

            await expect(page.locator('.neo-viewport')).toHaveClass(new RegExp(theme));
            await expect(primaryThumb).toHaveAttribute('aria-valuenow', '40');
            await expect(rawReadout).toHaveText('40');
            await expect(committedReadout).toHaveText('40');

            // 1. Primary slider keyboard adjustment updates committed readout
            await primaryThumb.focus();
            await page.keyboard.press('ArrowRight');
            await expect(primaryThumb).toHaveAttribute('aria-valuenow', '45');
            await expect(committedReadout).toHaveText('45');

            // 2. Switching snapMode to 'release' and dragging shows live rawValue while committed waits until release
            await selectInspectorRadio(page, 'snapMode', 'release');
            await expect.poll(() => page.evaluate(() => typeof Neo.main?.addon?.Gesture?.register === 'function')).toBe(true);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

            const trackBox = await primarySlider.locator('.neo-slider-track').boundingBox();

            await page.mouse.move(trackBox.x + trackBox.width * 0.45, trackBox.y + trackBox.height / 2);
            await page.mouse.down();
            await page.mouse.move(trackBox.x + trackBox.width * 0.72, trackBox.y + trackBox.height / 2, {steps: 10});

            await expect.poll(async () => parseFloat(await rawReadout.innerText())).toBeGreaterThan(60);
            await expect(committedReadout).toHaveText('45');

            await page.mouse.up();
            await expect.poll(async () => parseFloat(await committedReadout.innerText())).toBeGreaterThanOrEqual(65);

            // 3. Altering minValue to 80, switching to dual-thumb/vertical, then Reset restores bounds, thumb, and readouts to 40
            const minInput = page.locator('.neo-configuration-panel .neo-numberfield', {hasText: 'minValue'}).locator('input');

            await minInput.fill('80');
            await minInput.press('Enter');
            await minInput.press('Tab');
            await expect(primaryThumb).toHaveAttribute('aria-valuemin', '80');
            await expect(primaryThumb).toHaveAttribute('aria-valuenow', '80');

            await toggleInspectorCheckbox(page, 'dualThumb');
            await expect(primarySlider.getByRole('slider')).toHaveCount(2);

            await selectInspectorRadio(page, 'orientation', 'vertical');
            await expect(primarySlider).toHaveClass(/neo-vertical/);
            await expect(primarySlider.getByRole('slider').first()).toHaveAttribute('aria-orientation', 'vertical');

            // Restore horizontal single-thumb via Reset button: bounds, thumb, and both readouts all return to 40
            await page.locator('.neo-button-reset').click();
            await expect(primarySlider).toHaveClass(/neo-horizontal/);
            await expect(primarySlider.getByRole('slider')).toHaveCount(1);
            await expect(primaryThumb).toHaveAttribute('aria-valuemin', '0');
            await expect(primaryThumb).toHaveAttribute('aria-valuenow', '40');
            await expect(rawReadout).toHaveText('40');
            await expect(committedReadout).toHaveText('40');

            // 4. Showcase Card 1: Anchored dual-thumb range renders floating rich tooltip with anchor pointer
            const
                sweepSlider = stage.locator('.neo-slider-card').nth(0).locator('.neo-slider'),
                sweepThumb  = sweepSlider.getByRole('slider').first(),
                richTooltip = page.locator('.neo-tooltip');

            await expect(sweepSlider.getByRole('slider')).toHaveCount(2);
            await sweepThumb.focus();
            await expect(richTooltip).toBeVisible();
            await expect(richTooltip).toContainText('20°');
            await expect(richTooltip).toHaveAttribute('data-neo-align-anchor', /.+/);

            const [thumbBox, tipBox] = await Promise.all([sweepThumb.boundingBox(), richTooltip.boundingBox()]);

            expect(Math.abs((tipBox.x + tipBox.width / 2) - (thumbBox.x + thumbBox.width / 2))).toBeLessThan(120);
            expect(Math.abs((tipBox.y + tipBox.height / 2) - (thumbBox.y + thumbBox.height / 2))).toBeLessThan(120);

            // 5. Showcase Card 2: Vertical 3-band EQ fader rack
            const eqSliders = stage.locator('.neo-slider-card').nth(1).locator('.neo-slider');

            await expect(eqSliders).toHaveCount(3);
            await expect(stage.locator('.neo-slider-card').nth(1).locator('[role="slider"][aria-orientation="vertical"]')).toHaveCount(3);

            // 6. Showcase Card 3: Rich VDOM Tooltip Color Hue
            const hueCard   = stage.locator('.neo-slider-card').nth(2),
                  hueBubble = hueCard.locator('.neo-slider-tooltip');

            await expect(hueBubble).toBeVisible();
            await expect(hueBubble).toContainText('210°');
            await expect(hueBubble.locator('.neo-slider-hue-swatch')).toHaveCount(1);

            // 7. Light <-> Dark ThemeSwitcher keeps controls intact with zero horizontal overflow
            const expectedNext = theme === 'neo-theme-neo-light' ? 'neo-theme-neo-dark' : 'neo-theme-neo-light';

            await switchTheme(page, expectedNext);
            await expect(hueBubble).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            expect(errors).toEqual([])
        })
    }
});

test.describe('examples/form/field/slider', () => {
    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`loads cleanly in ${theme} and exercises form container values, dirty/valid lifecycle, reset, and field states`, async ({page}) => {
            const errors = trackErrors(page);

            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(`${FORM_ROUTE}?theme=${theme}`);

            const
                stage       = page.locator('.neo-workbench-stage'),
                volumeField = stage.locator('.neo-sliderfield').nth(0),
                volumeThumb = volumeField.getByRole('slider'),
                valuesEl    = stage.locator('[data-state="values"]'),
                dirtyEl     = stage.locator('[data-state="dirty"]'),
                validEl     = stage.locator('[data-state="valid"]');

            await expect(page.locator('.neo-viewport')).toHaveClass(new RegExp(theme));
            await expect(stage.locator('.neo-sliderfield-state-key').nth(1)).toHaveText('Any field dirty');
            await expect(valuesEl).toHaveText('{"volume":40,"budget":[100,350]}');
            await expect(dirtyEl).toHaveText('false');
            await expect(validEl).toHaveText('true');

            // 1. Moving primary slider via keyboard updates getValues() and marks dirty: true
            await volumeThumb.focus();
            await page.keyboard.press('ArrowRight');
            await expect(volumeThumb).toHaveAttribute('aria-valuenow', '45');
            await expect(valuesEl).toHaveText('{"volume":45,"budget":[100,350]}');
            await expect(dirtyEl).toHaveText('true');

            // 2. Toggling required, clearing volume to null, and clicking Validate shows Required error and valid: false
            await toggleInspectorCheckbox(page, 'required');
            await stage.getByRole('button', {name: 'Clear volume'}).click();
            await stage.getByRole('button', {name: 'Validate'}).click();

            await expect(volumeField).toHaveClass(/neo-invalid/);
            await expect(volumeField.locator('.neo-error')).toHaveText('Required');
            await expect(validEl).toHaveText('false');

            // 3. Clicking Reset form restores volume: 40, dirty: false, valid: true
            await stage.getByRole('button', {name: 'Reset form'}).click();
            await expect(valuesEl).toHaveText('{"volume":40,"budget":[100,350]}');
            await expect(dirtyEl).toHaveText('false');
            await expect(validEl).toHaveText('true');
            await expect(volumeField).not.toHaveClass(/neo-invalid/);

            // 4. Toggling labelPosition: 'top', readOnly, and disabled updates DOM classes & ARIA cleanly
            await selectInspectorRadio(page, 'labelPosition', 'top');
            await expect(volumeField).toHaveClass(/neo-label-top/);

            await toggleInspectorCheckbox(page, 'readOnly');
            await expect(volumeField).toHaveClass(/neo-readonly/);
            await expect(volumeThumb).toHaveAttribute('aria-readonly', 'true');

            await toggleInspectorCheckbox(page, 'disabled');
            await expect(volumeField).toHaveClass(/neo-disabled/);
            await expect(volumeThumb).toHaveAttribute('aria-disabled', 'true');

            // 5. Light <-> Dark ThemeSwitcher keeps layout intact with zero horizontal overflow
            const expectedNext = theme === 'neo-theme-neo-light' ? 'neo-theme-neo-dark' : 'neo-theme-neo-light';

            await switchTheme(page, expectedNext);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            expect(errors).toEqual([])
        })
    }
});
