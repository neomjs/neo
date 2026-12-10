import {expect, test} from '@playwright/test';
import {readFile}     from 'node:fs/promises';
import {
    PRESETS,
    analyzeSheet,
    computeGeodesic,
    intersectGeodesics
} from '../../../../examples/theme/floorSheet/geodesic.mjs';

const app = '/examples/theme/floorSheet/index.html';

/**
 * @summary Reads rendered SVG `d` path strings for all geodesic arcs in display order.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object<String, String>>}
 */
function geodesicPaths(page) {
    return page.locator('.floor-geodesic-arc').evaluateAll(nodes =>
        Object.fromEntries(nodes.map(node => [node.dataset.geodesicId, node.getAttribute('d')]))
    )
}

test('pure hyperbolic geometry computes exact orthogonal arcs, diameters, distances, and conformal crossings', () => {
    const rightAngle = computeGeodesic({id: 'a', label: 'γ₁', start: 0, end: 90, pinned: false});
    expect(rightAngle.isDiameter).toBe(false);
    expect(rightAngle.spanDeg).toBe(90);
    expect(rightAngle.distanceFromOrigin).toBeCloseTo(Math.asinh(1), 6);
    expect(rightAngle.path).toContain(' A ');

    const diam1 = computeGeodesic({id: 'd1', label: 'γ₁', start: 20, end: 200, pinned: true}),
          diam2 = computeGeodesic({id: 'd2', label: 'γ₂', start: 110, end: 290, pinned: false}),
          hit   = intersectGeodesics(diam1, diam2);

    expect(diam1.isDiameter).toBe(true);
    expect(diam1.distanceFromOrigin).toBe(0);
    expect(diam1.path).toContain(' L ');
    expect(hit).not.toBeNull();
    expect(hit.unit.x).toBeCloseTo(0, 6);
    expect(hit.unit.y).toBeCloseTo(0, 6);
    expect(hit.angleDeg).toBe(90);

    expect(analyzeSheet(PRESETS.pants.geodesics).crossings).toHaveLength(0);
    expect(analyzeSheet(PRESETS.ideal.geodesics).crossings).toHaveLength(0);
    expect(analyzeSheet(PRESETS.web.geodesics).crossings).toHaveLength(3)
});

for (const scheme of ['light', 'dark']) {
    test(`a ${scheme} sheet follows presets, keyboard angle edits, pinning, and survives a scheme flip`, async ({page}) => {
        await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
        await page.setViewportSize({width: scheme === 'dark' ? 390 : 1280, height: 840});
        await page.goto(app);

        const view       = page.locator('.floor-sheet'),
              disk       = page.locator('.floor-disk-svg'),
              startRange = page.getByRole('slider', {name: /Start boundary angle/}),
              endRange   = page.getByRole('slider', {name: /End boundary angle/}),
              pinSwitch  = page.getByRole('checkbox', {name: 'Pin as Saffron landmark'}),
              ringSwitch = page.getByRole('checkbox', {name: 'Hyperbolic distance rings'}),
              noteField  = page.getByRole('textbox', {name: 'Margin note'}),
              theme      = page.getByRole('button', {name: /^Theme: /});

        await expect(view).toHaveClass(new RegExp('neo-theme-maryam-' + scheme));
        await expect(disk).toBeVisible();
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(3);
        await expect(page.locator('.floor-crossing-node')).toHaveCount(0);
        await expect(page.locator('.floor-disk-ring')).toHaveCount(3);
        await expect(page.getByText('Simple · 0 crossings')).toBeVisible();
        await expect(page.getByRole('heading', {name: 'Pants study'})).toBeVisible();
        await expect(noteField).toHaveValue(PRESETS.pants.note);

        const pantsPaths = await geodesicPaths(page);

        // Switch to Web preset (4 curves, 3 interior crossings)
        await page.getByText('Web', {exact: true}).click();
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(4);
        await expect(page.locator('.floor-crossing-node')).toHaveCount(3);
        await expect(page.getByText('3 crossings')).toBeVisible();
        await expect(page.getByRole('heading', {name: 'Geodesic web'})).toBeVisible();

        // Switch to Ideal triangle (3 asymptotic curves, 0 interior crossings)
        await page.getByText('Ideal', {exact: true}).click();
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(3);
        await expect(page.locator('.floor-crossing-node')).toHaveCount(0);
        await expect(page.getByText('Simple · 0 crossings')).toBeVisible();

        const third = page.locator('.floor-curve-list button').nth(2);
        await third.click();
        await expect(startRange).toHaveAttribute('aria-valuenow', '330');
        await expect(endRange).toHaveAttribute('aria-valuenow', '90');
        await startRange.press('ArrowRight');
        await expect(page.getByText('Start boundary angle · 335°', {exact: true})).toBeVisible();
        await expect(endRange).toHaveAttribute('aria-valuenow', '90');

        // Return to Pants and mutate γ₁'s end angle via keyboard so it crosses γ₂ (135°..225°)
        await page.getByText('Pants', {exact: true}).click();
        await expect.poll(() => geodesicPaths(page)).toEqual(pantsPaths);
        await expect(startRange).toHaveAttribute('aria-valuenow', '15');
        await expect(endRange).toHaveAttribute('aria-valuenow', '105');

        await endRange.focus();
        for (let step = 0; step < 8; step++) {
            await page.keyboard.press('ArrowRight')
        }
        await expect(endRange).toHaveAttribute('aria-valuenow', '145');
        await expect.poll(() => page.locator('.floor-crossing-node').count()).toBe(1);
        await expect(page.getByText('1 crossing')).toBeVisible();
        await expect.poll(async () => (await geodesicPaths(page)).g1).not.toBe(pantsPaths.g1);
        expect((await geodesicPaths(page)).g2).toBe(pantsPaths.g2);

        // Unpin Saffron landmark on γ₁ and hide hyperbolic distance rings
        await expect(pinSwitch).toBeChecked();
        await pinSwitch.uncheck();
        await expect(page.locator('.floor-geodesic-arc[data-geodesic-id="g1"]')).not.toHaveClass(/is-pinned/);

        await ringSwitch.uncheck();
        await expect(page.locator('.floor-disk-ring')).toHaveCount(0);

        // Add a fourth geodesic and edit the margin note
        await page.getByRole('button', {name: 'Add geodesic'}).click();
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(4);
        await noteField.fill('Verified alternating boundary crossing.');

        // Flip Light <-> Dark via ThemeSwitcher and confirm full live state survives
        await theme.click();
        await page.getByRole('menuitemradio', {name: 'Floor Sheet ' + (scheme === 'light' ? 'Dark' : 'Light')}).click();
        await expect(view).toHaveClass(new RegExp('neo-theme-maryam-' + (scheme === 'light' ? 'dark' : 'light')));
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(4);
        await expect(page.locator('.floor-disk-ring')).toHaveCount(0);
        await expect(noteField).toHaveValue('Verified alternating boundary crossing.');

        // Restore preset returns cleanly to 3 disjoint geodesics
        await page.getByRole('button', {name: 'Restore preset'}).click();
        await expect(page.locator('.floor-geodesic-arc')).toHaveCount(3);
        await expect(page.locator('.floor-crossing-node')).toHaveCount(0);
        await expect(page.getByRole('heading', {name: 'Pants study'})).toBeVisible();
        await expect(noteField).toHaveValue(PRESETS.pants.note);

        const overflow = await view.evaluate(node => node.scrollWidth - node.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1)
    })
}

test('a configured launch theme and a nested stock slider keep independent theme scopes', async ({page}) => {
    await page.goto(app + '?theme=neo-theme-neo-dark');
    const view   = page.locator('.floor-sheet'),
          slider = page.getByRole('slider', {name: /Start boundary angle/});

    await expect(view).toHaveClass(/neo-theme-neo-dark/);
    const field  = page.locator('.neo-sliderfield').filter({has: slider}),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    const fieldId = await field.getAttribute('id');
    await worker.evaluate(id => {Neo.get(id).theme = 'neo-theme-neo-dark'}, fieldId);
    await page.getByRole('button', {name: /^Theme: /}).click();
    await page.getByRole('menuitemradio', {name: 'Floor Sheet Light'}).click();

    await expect(view).toHaveClass(/neo-theme-maryam-light/);
    await expect(field).toHaveClass(/neo-theme-neo-dark/);

    await worker.evaluate(id => {Neo.get(id).theme = null}, fieldId);
    await expect(field).not.toHaveClass(/neo-theme-neo-dark/)
});

test('a keyboard SVG download exports the active geodesics and resolved theme colors', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(app + '?theme=neo-theme-maryam-dark');

    await page.getByText('Web', {exact: true}).click();
    await expect(page.locator('.floor-crossing-node')).toHaveCount(3);

    const downloadButton = page.getByRole('button', {name: 'Download SVG sheet', exact: true});
    await downloadButton.focus();

    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    expect(download.suggestedFilename()).toBe('floor-sheet-web.svg');

    const svg = await readFile(await download.path(), 'utf8');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 560"')).toBe(true);
    expect(svg).toContain('<title>Floor Sheet — Geodesic web</title>');
    expect(svg).toContain('data-geodesic="g1"');
    expect(svg).toContain('data-geodesic="g4"');
    expect((svg.match(/data-crossing="/g) || []).length).toBe(3);
    expect(svg).toMatch(/fill="#[0-9a-f]{6}"/);
    expect(svg).not.toContain('oklch(')
});
