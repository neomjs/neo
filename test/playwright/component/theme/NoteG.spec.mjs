import {expect, test} from '@playwright/test';

const app = '/examples/theme/noteG/index.html';

/**
 * @summary Reads what decides a value's weight on screen: size, weight, family and ink.
 * @param {import('@playwright/test').Locator} pan
 * @returns {Promise<String>}
 */
function weightOf(pan) {
    return pan.locator('.noteg-pan-number').evaluate(node => {
        let style = getComputedStyle(node);
        return [style.fontSize, style.fontWeight, style.fontFamily, style.color].join(' | ')
    })
}

for (const scheme of ['light', 'dark']) {
    test(`${scheme}: both tables run to their B7, and a scheme switch mid-run keeps the table and the step`, async ({page}) => {
        const other = scheme === 'light' ? 'dark' : 'light';

        await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
        await page.setViewportSize({width: scheme === 'dark' ? 390 : 1280, height: 840});
        await page.goto(app);

        const view      = page.locator('.noteg'),
              status    = page.locator('.noteg-status'),
              step      = page.getByRole('button', {name: 'Step', exact: true}),
              run       = page.getByRole('button', {name: 'Run to B₇', exact: true}),
              asPrinted = page.getByRole('button', {name: 'As printed (1843)', exact: true}),
              printed   = page.locator('.noteg-pan-printed'),
              corrected = page.locator('.noteg-pan-corrected'),
              v11       = page.locator('.noteg-variable').filter({hasText: 'V₁₁'}).locator('.noteg-variable-value');

        await expect(view).toHaveClass(new RegExp('neo-theme-ada-' + scheme));
        await expect(status).toHaveText('The cards are in the Engine. Nothing has run yet.');
        await expect(printed.locator('.noteg-pan-number')).toHaveText('?');

        for (let i = 0; i < 5; i++) {
            await step.click()
        }

        // As printed, operation 4 divides 2n + 1 by 2n − 1, and operation 5 halves it
        await expect(status).toHaveText('Step 5 of 36: operation 5.');
        await expect(v11).toHaveText('9/14');
        await expect(page.locator('.noteg-current')).toHaveCount(1);

        await page.getByRole('button', {name: /^Theme: /}).click();
        await page.getByRole('menuitemradio', {name: 'Two Pans ' + (other === 'dark' ? 'Dark' : 'Light')}).click();
        await expect(view).toHaveClass(new RegExp('neo-theme-ada-' + other));
        await expect(status).toHaveText('Step 5 of 36: operation 5.');
        await expect(asPrinted).toHaveAttribute('aria-pressed', 'true');
        await expect(v11).toHaveText('9/14');

        await run.click();
        await expect(printed.locator('.noteg-pan-number')).toHaveText('−139/630');
        await expect(printed.locator('.noteg-pan-verdict')).toHaveText('Waiting for the other pan.');
        await expect(printed).not.toHaveClass(/noteg-(true|false)/);
        await expect(run).toBeDisabled();

        await page.getByRole('button', {name: 'As corrected', exact: true}).click();
        await expect(status).toHaveText('The cards are in the Engine. Nothing has run yet.');
        // The corrected card leads, and the printed reading stays legible beside it
        await expect(page.locator('.noteg-printed').filter({hasText: '²V₅ ÷ ²V₄'})).toHaveCount(1);
        await expect(page.locator('.noteg-current')).toHaveCount(0);

        await step.click();
        await step.click();
        await step.click();
        await step.click();
        await step.click();
        await expect(v11).toHaveText('7/18');

        await run.click();
        await expect(corrected.locator('.noteg-pan-number')).toHaveText('−1/30');
        await expect(corrected).toHaveClass(/noteg-true/);
        await expect(printed).toHaveClass(/noteg-false/);
        await expect(corrected.locator('.noteg-pan-verdict')).toHaveText('✓ equals −1/30');
        await expect(printed.locator('.noteg-pan-verdict')).toHaveText('✗ is not −1/30');
        await expect(status).toHaveText('Step 36 of 36: the run is complete, and V₂₄ holds B₇ = −1/30.');

        expect(await weightOf(printed)).toBe(await weightOf(corrected));

        const overflow = await view.evaluate(node => node.scrollWidth - node.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1)
    })
}
