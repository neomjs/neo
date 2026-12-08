import {expect, test} from '@playwright/test';

const route       = '/examples/theme/campanileStudio/index.html',
      belfryDraft = 'Verify bronze clapper clearance and terracotta cornice tie-ins.',
      plinthDraft = 'Increase board-formed limestone plinth footing batter for seismic shear.';

test.describe('Campanile Drafting Studio', () => {
    for (const [initial, next, width, height] of [['light', 'dark', 1440, 900], ['dark', 'light', 390, 844]]) {
        test(`preserves drafts, live SVG proportions and geometry across ${initial} -> ${next} at ${width}px`, async ({page}) => {
            const errors = [];
            page.on('pageerror', err => errors.push(err.message));
            page.on('console', msg => {
                msg.type() === 'error' && errors.push(msg.text())
            });

            await page.setViewportSize({width, height});
            await page.goto(`${route}?theme=neo-theme-julia-${initial}`);

            const view      = page.locator('.campanile-studio'),
                  specField = view.locator('.campanile-spec'),
                  notes     = view.getByRole('textbox', {name: 'Field specification'}),
                  save      = view.getByRole('button', {name: 'Record spec'}),
                  belfry    = view.getByRole('button', {name: /Bell Chamber/}),
                  plinth    = view.getByRole('button', {name: /Plinth Arcade/}),
                  span      = view.getByRole('slider', {name: /Bay span/}),
                  arch      = view.getByRole('slider', {name: /Arch rise/}),
                  batter    = view.getByRole('slider', {name: /Wall batter/}),
                  dims      = view.getByRole('checkbox', {name: 'Dimension lines'});

            await expect(view).toHaveClass(new RegExp(`\\bneo-theme-julia-${initial}\\b`));
            await expect(view.getByRole('img', {name: /Bell Chamber selected/})).toBeVisible();
            await expect(save).toBeDisabled();
            await expect(specField).not.toHaveClass(/\bneo-is-dirty\b/);
            await expect(span).toHaveAttribute('aria-valuenow', '20');
            await expect(span).toHaveAttribute('aria-valuetext', '20 ft');
            await expect(arch).toHaveAttribute('aria-valuenow', '45');
            await expect(arch).toHaveAttribute('aria-valuetext', '45%');
            await expect(batter).toHaveAttribute('aria-valuenow', '8');
            await expect(batter).toHaveAttribute('aria-valuetext', '8 in');
            await expectGeometry(view);

            // Verify batter-only pointer drag widens the plinth wall and displays the live bubble BEFORE release
            const beforeBatter = await readHorizontalDimension(view);
            expect(beforeBatter.label).toBe('20 ft');
            expect(beforeBatter.x1).toBeCloseTo(182, 1);
            expect(beforeBatter.x2).toBeCloseTo(278, 1);

            const batterField   = view.locator('.neo-sliderfield', {has: page.getByRole('slider', {name: /Wall batter/})}),
                  batterTrack   = batterField.locator('.neo-slider-track'),
                  batterTooltip = batter.locator('.neo-slider-tooltip');

            await expect.poll(() => page.evaluate(() => typeof Neo.main?.addon?.Gesture?.register)).toBe('function');
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

            await batterField.scrollIntoViewIfNeeded();
            const thumbBox = await batter.boundingBox(),
                  trackBox = await batterTrack.boundingBox();

            expect(thumbBox).not.toBeNull();
            expect(trackBox).not.toBeNull();

            await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
            await page.mouse.down();
            await page.mouse.move(trackBox.x + trackBox.width, trackBox.y + trackBox.height / 2, {steps: 8});

            await expect(batterTooltip).toHaveCSS('opacity', '1');
            await expect(batterTooltip).toHaveCSS('visibility', 'visible');
            await expect(batterTooltip).toHaveText('14 in');

            let dragBatter;
            await expect.poll(async () => {
                dragBatter = await readHorizontalDimension(view);
                return dragBatter.plinthBottomWidth;
            }).toBeGreaterThan(beforeBatter.plinthBottomWidth + 10);
            expect(dragBatter.label).toBe('20 ft');
            expect(dragBatter.x1).toBeCloseTo(beforeBatter.x1, 3);
            expect(dragBatter.x2).toBeCloseTo(beforeBatter.x2, 3);

            await page.mouse.up();
            await expect(batter).toHaveAttribute('aria-valuenow', '14');
            await expect(batter).toHaveAttribute('aria-valuetext', '14 in');
            await expect(view.locator('.campanile-plate-legend')).toContainText('Batter 14 in');

            // Adjust Arch rise via keyboard and verify live bubble, ARIA value text and legend update
            const archTooltip = arch.locator('.neo-slider-tooltip');
            await arch.focus();
            await page.keyboard.press('ArrowRight');
            await expect(archTooltip).toHaveCSS('opacity', '1');
            await expect(archTooltip).toHaveCSS('visibility', 'visible');
            await expect(archTooltip).toHaveText('50%');
            await expect(arch).toHaveAttribute('aria-valuenow', '50');
            await expect(arch).toHaveAttribute('aria-valuetext', '50%');
            await expect(view.locator('.campanile-plate-legend')).toContainText('Arch rise 50%');

            // Adjust Bay span slider via keyboard and confirm bubble, readout, witness endpoints and SVG callout update together
            const spanTooltip = span.locator('.neo-slider-tooltip');
            await span.focus();
            for (let i = 0; i < 4; i++) {
                await page.keyboard.press('ArrowRight')
            }
            await expect(spanTooltip).toHaveCSS('opacity', '1');
            await expect(spanTooltip).toHaveCSS('visibility', 'visible');
            await expect(spanTooltip).toHaveText('24 ft');
            await expect(span).toHaveAttribute('aria-valuenow', '24');
            await expect(span).toHaveAttribute('aria-valuetext', '24 ft');
            let afterSpan;
            await expect.poll(async () => {
                afterSpan = await readHorizontalDimension(view);
                return afterSpan.label === '24 ft' && Math.abs(afterSpan.x1 - 172.4) < 0.2 && Math.abs(afterSpan.x2 - 287.6) < 0.2;
            }).toBe(true);
            expect(afterSpan.x1).toBeCloseTo(172.4, 1);
            expect(afterSpan.x2).toBeCloseTo(287.6, 1);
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
            await expect(span).toHaveAttribute('aria-valuenow', '24');
            await expect(span).toHaveAttribute('aria-valuetext', '24 ft');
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
            await expect(specField).not.toHaveClass(/\bneo-is-dirty\b/);

            expect(errors).toEqual([])
        })
    }
});

async function expectGeometry(view) {
    const {overflow, sliders, tiers} = await view.evaluate(root => {
        const bench   = root.querySelector('.campanile-bench').getBoundingClientRect();
        const sliders = [...root.querySelectorAll('.campanile-sliders > .neo-sliderfield')].map(field => {
            const fieldRect = field.getBoundingClientRect(),
                  thumbRect = field.querySelector('.neo-slider-thumb')?.getBoundingClientRect();

            return {
                fieldInsideBench: fieldRect.left >= bench.left - 0.5 && fieldRect.right <= bench.right + 0.5 && fieldRect.top >= bench.top - 0.5 && fieldRect.bottom <= bench.bottom + 0.5,
                thumbInsideBench: Boolean(thumbRect) && thumbRect.left >= bench.left - 0.5 && thumbRect.right <= bench.right + 0.5 && thumbRect.top >= bench.top - 0.5 && thumbRect.bottom <= bench.bottom + 0.5
            }
        });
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
            sliders,
            tiers
        }
    });

    expect(overflow).toBe(false);
    expect(sliders).toHaveLength(3);
    for (const {fieldInsideBench, thumbInsideBench} of sliders) {
        expect(fieldInsideBench).toBe(true);
        expect(thumbInsideBench).toBe(true)
    }
    expect(tiers).toHaveLength(3);
    for (const {bandInset, fitsRow} of tiers) {
        expect(fitsRow).toBe(true);
        expect(bandInset).toBeGreaterThanOrEqual(3.5)
    }
}

async function readHorizontalDimension(view) {
    return view.evaluate(root => {
        const line = [...root.querySelectorAll('.campanile-dim-line')]
            .find(el => Number(el.getAttribute('y1')) === 286 && Number(el.getAttribute('y2')) === 286);
        const label = [...root.querySelectorAll('.campanile-dim-text')]
            .find(el => Number(el.getAttribute('y')) === 302)?.textContent?.trim() ?? null;
        const plinth = root.querySelector('polygon.campanile-wall');
        const pts    = (plinth?.getAttribute('points') ?? '').trim().split(/\s+/).map(p => p.split(',').map(Number));
        const bottom = pts.filter(([, y]) => y === 272).map(([x]) => x);

        return {
            x1               : line ? Number(line.getAttribute('x1')) : NaN,
            x2               : line ? Number(line.getAttribute('x2')) : NaN,
            label,
            plinthBottomWidth: bottom.length === 2 ? Math.abs(bottom[1] - bottom[0]) : NaN
        }
    })
}
