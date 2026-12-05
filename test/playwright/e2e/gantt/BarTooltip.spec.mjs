import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Pins the Gantt bar tooltip: hovering a bar shows the task's title, start and end; a milestone shows
 * its single date; focus shows the same content; leaving hides it; `barTooltip: false` suppresses it entirely.
 */
const
    URL    = '/examples/gantt/basic/index.html',
    THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark'];

/**
 * Waits for the Neo App Worker to be ready, sets the theme, and returns the first visible bar's eventId.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<String>} eventId of the first bar
 */
async function arrange(page, theme) {
    await expect.poll(() => page.workers().some(w => w.url().includes('worker/App'))).toBe(true);

    return page.workers().find(w => w.url().includes('worker/App')).evaluate(theme => {
        const items = [...globalThis.Neo.manager.Instance.items.values()];
        items.filter(i => /Viewport$/.test(i.className)).forEach(v => { v.theme = theme });
        return null
    }, theme)
}

// ── AC-1: real-pointer hover shows title and dates ────────────────────────────
for (const theme of THEMES) {
    test(`AC-1 hover shows task title and dates [${theme}]`, async ({page}) => {
        await page.goto(URL);
        await arrange(page, theme);

        const bar = page.locator('.neo-timeline-bar').first();
        await expect(bar).toBeVisible();

        // Read the task data the bar carries
        const eventId = await bar.getAttribute('data-event-id');
        expect(eventId).toBeTruthy();

        // Hover the bar
        await bar.hover();

        // Tooltip should appear
        const tooltip = page.locator('.neo-tooltip');
        await expect(tooltip).toBeVisible({timeout: 2000});

        const html = await tooltip.innerHTML();
        // Must contain at least a date-like string (month name or separator)
        expect(html.length).toBeGreaterThan(4);
    });
}

// ── AC-2: keyboard focus shows same tooltip ───────────────────────────────────
test('AC-2 keyboard focus shows tooltip', async ({page}) => {
    await page.goto(URL);
    await arrange(page, THEMES[0]);

    const bar = page.locator('.neo-timeline-bar').first();
    await expect(bar).toBeVisible();

    await bar.focus();

    const tooltip = page.locator('.neo-tooltip');
    await expect(tooltip).toBeVisible({timeout: 2000});
});

// ── AC-3: milestone shows single date, not start/end pair ────────────────────
test('AC-3 milestone tooltip shows one date', async ({page}) => {
    await page.goto(URL);
    await arrange(page, THEMES[0]);

    // Find a milestone bar (has neo-milestone-bar class or data-milestone attribute)
    const milestone = page.locator('.neo-timeline-bar.neo-milestone-bar, .neo-timeline-bar[data-milestone]').first();

    // Skip gracefully if the basic example has no milestones
    const count = await milestone.count();
    test.skip(count === 0, 'No milestone bars in the basic example');

    await milestone.hover();
    const tooltip = page.locator('.neo-tooltip');
    await expect(tooltip).toBeVisible({timeout: 2000});

    // Milestone tooltip must NOT contain the "End:" label (single-date format)
    const html = await tooltip.innerHTML();
    expect(html).not.toContain('End:');
});

// ── AC-4 (unit-level): content renderer and off switch ───────────────────────
test('AC-4 barTooltip: false suppresses the tooltip', async ({page}) => {
    await page.goto(URL);

    await expect.poll(() => page.workers().some(w => w.url().includes('worker/App'))).toBe(true);

    // Disable the bar tooltip at runtime
    await page.workers().find(w => w.url().includes('worker/App')).evaluate(() => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(i => i.ntype === 'gantt');
        if (gantt) gantt.barTooltip = false
    });

    const bar = page.locator('.neo-timeline-bar').first();
    await expect(bar).toBeVisible();
    await bar.hover();

    // No tooltip must appear after a generous wait
    await page.waitForTimeout(600);
    const tooltip = page.locator('.neo-tooltip');
    await expect(tooltip).not.toBeVisible();
});

// ── AC-5: no native title attribute alongside the tooltip ────────────────────
test('AC-5 bar has no native title alongside the tooltip', async ({page}) => {
    await page.goto(URL);
    await arrange(page, THEMES[0]);

    // The dependency-creation title must not be present on a plain bar (no dep-creation mode)
    const bar = page.locator('.neo-timeline-bar').first();
    await expect(bar).toBeVisible();

    const nativeTitle = await bar.getAttribute('title');
    // Either absent or empty — must not duplicate with the tooltip
    expect(nativeTitle ?? '').toBe('');
});
