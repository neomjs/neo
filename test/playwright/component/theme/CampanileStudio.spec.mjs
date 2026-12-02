import {expect, test} from '@playwright/test';

const route       = '/examples/theme/campanileStudio/index.html',
      belfryDraft = 'Verify bronze clapper clearance and terracotta cornice tie-ins.',
      plinthDraft = 'Increase board-formed limestone plinth footing batter for seismic shear.';

test.describe('Campanile Drafting Studio', () => {
    for (const [initial, next, width, height] of [['light', 'dark', 1440, 900], ['dark', 'light', 430, 932]]) {
        test(`preserves drafts, live SVG proportions and geometry across ${initial} -> ${next} at ${width}px`, async ({page}) => {
            await page.setViewportSize({width, height});
            await page.goto(`${route}?theme=neo-theme-julia-${initial}`);

            const view      = page.locator('.campanile-studio'),
                  specField = view.locator('.campanile-spec'),
                  notes     = view.getByRole('textbox', {name: 'Field specification'}),
                  save      = view.getByRole('button', {name: 'Record spec'}),
                  belfry    = view.getByRole('button', {name: /Bell Chamber/}),
                  plinth    = view.getByRole('button', {name: /Plinth Arcade/}),
                  span      = view.getByRole('slider', {name: /Bay span/}),
                  dims      = view.getByRole('checkbox', {name: 'Dimension lines'});

            await expect(view).toHaveClass(new RegExp(`\\bneo-theme-julia-${initial}\\b`));
            await expect(view.getByRole('img', {name: /Bell Chamber selected/})).toBeVisible();
            await expect(save).toBeDisabled();
            await expect(specField).not.toHaveClass(/\bneo-is-dirty\b/);
            await expectGeometry(view);

            // Adjust Bay span slider and confirm both readout and SVG dimension callout update
            await span.fill('24');
            await span.dispatchEvent('input');
            await expect(view.locator('.campanile-ratio-readout')).toContainText('H/W 3.00');
            await expect(view.locator('.campanile-dim-text', {hasText: '24 ft'})).toBeVisible();

            // Toggle Dimension lines Switch off and back on
            await dims.click();
            await expect(view.locator('.campanile-dim-line')).toHaveCount(0);
            await dims.click();
            await expect(view.locator('.campanile-dim-line')).not.toHaveCount(0);
            await expect(view.locator('.campanile-dim-text', {hasText: '24 ft'})).toBeVisible();

            // Edit Bell Chamber spec (wait for initial text before filling)
            await expect(notes).toHaveValue(/Open Romanesque belfry/);
            await notes.fill(belfryDraft);
            await expect(save).toBeEnabled();
            await expect(specField).toHaveClass(/\bneo-is-dirty\b/);

            // Switch to Plinth Arcade via keyboard and edit its independent draft
            await plinth.focus();
            await page.keyboard.press('Enter');
            await expect(view.getByRole('heading', {name: 'Plinth Arcade'})).toBeVisible();
            await expect(notes).toHaveValue(/Board-formed limestone base/);
            await notes.fill(plinthDraft);

            // Return to Bell Chamber and set DOM selection before theme flip
            await belfry.click();
            await expect(notes).toHaveValue(belfryDraft);
            await notes.evaluate(input => {
                window.campanileOriginalEditor = input;
                input.setSelectionRange(5, 14)
            });

            // Flip scheme via keyboard and confirm live DOM identity + selection + proportions survive
            const scheme = view.getByRole('button', {name: next === 'light' ? 'Light' : 'Dark', exact: true});
            await scheme.focus();
            await page.keyboard.press('Enter');
            await expect(view).toHaveClass(new RegExp(`\\bneo-theme-julia-${next}\\b`));
            await expect(scheme).toBeFocused();
            await expect(notes).toHaveValue(belfryDraft);
            expect(await notes.evaluate(input => ({
                sameInput: input === window.campanileOriginalEditor,
                range    : [input.selectionStart, input.selectionEnd]
            }))).toEqual({sameInput: true, range: [5, 14]});
            await expect(span).toHaveValue('24');
            await expect(view.locator('.campanile-dim-text', {hasText: '24 ft'})).toBeVisible();
            await expectGeometry(view);

            // Save Bell Chamber spec, verify Plinth Arcade draft remains dirty, then return
            await save.click();
            await expect(save).toBeDisabled();
            await expect(specField).not.toHaveClass(/\bneo-is-dirty\b/);
            await plinth.click();
            await expect(notes).toHaveValue(plinthDraft);
            await expect(save).toBeEnabled();
            await expect(specField).toHaveClass(/\bneo-is-dirty\b/);
            await belfry.click();
            await expect(notes).toHaveValue(belfryDraft);
            await expect(save).toBeDisabled();
            await expect(specField).not.toHaveClass(/\bneo-is-dirty\b/)
        })
    }
});

async function expectGeometry(view) {
    const {overflow, tiers} = await view.evaluate(root => {
        const tiers = [...root.querySelectorAll('.campanile-tier-row')].map(row => {
            const bounds = row.getBoundingClientRect(),
                  button = row.querySelector('.campanile-tier-button').getBoundingClientRect(),
                  band   = row.querySelector('.campanile-tier-band').getBoundingClientRect();

            return {
                bandInset: Math.min(band.top - button.top, button.bottom - band.bottom),
                fitsRow  : button.left >= bounds.left - 0.5 && button.right <= bounds.right + 0.5
            }
        });

        return {
            overflow: root.scrollWidth > root.clientWidth,
            tiers
        }
    });

    expect(overflow).toBe(false);
    expect(tiers).toHaveLength(3);
    for (const {bandInset, fitsRow} of tiers) {
        expect(fitsRow).toBe(true);
        expect(bandInset).toBeGreaterThanOrEqual(3.5)
    }
}
