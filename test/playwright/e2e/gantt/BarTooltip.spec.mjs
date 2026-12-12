import {expect, test} from '../../fixtures.mjs';

const
    url    = '/examples/gantt/basic/index.html',
    themes = ['neo-theme-neo-light', 'neo-theme-neo-dark'];

/**
 * @summary Opens the editable Gantt example and returns its live chart.
 */
async function arrange({page, neuralLink}, theme=themes[0]) {
    await page.goto(url);
    await expect(page.getByText('Edits stay on this device')).toBeVisible();

    const
        app        = await neuralLink.connectToApp('GanttBasic'),
        [viewport] = await app.findInstances({className: 'Neo.examples.gantt.basic.Viewport'}, ['id']),
        [chart]    = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']);

    await app.setProperties(viewport.id, {theme});

    return {app, chart}
}

for (const theme of themes) {
    test(`hover shows the task details and leaving hides them [${theme}]`, async ({page, neuralLink}) => {
        await arrange({page, neuralLink}, theme);

        const bar     = page.locator('.neo-timeline-bar[data-event-id="survey"]'),
              tooltip = page.locator('.neo-tooltip');

        await bar.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveClass(new RegExp(theme));
        await expect(tooltip).toContainText('Survey the site');
        await expect(tooltip).toContainText('Start: Nov 9, 2026');
        await expect(tooltip).toContainText('End: Nov 10, 2026');
        await expect(tooltip).toContainText('Duration:');
        await expect(tooltip).toContainText('Progress: 100%');
        await expect.poll(() => tooltip.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);

        await page.getByText('Community garden plan').hover();
        await expect(tooltip).not.toBeVisible()
    });
}

test('keyboard focus shows the same task details', async ({page, neuralLink}) => {
    await arrange({page, neuralLink});
    await page.locator('.neo-timeline-bar[data-event-id="survey"]').focus();

    const tooltip = page.locator('.neo-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('Survey the site');
    await expect(tooltip).toContainText('Start: Nov 9, 2026')
});

test('a milestone shows one date and a summary shows its own span', async ({page, neuralLink}) => {
    await arrange({page, neuralLink});

    const tooltip = page.locator('.neo-tooltip');

    await page.locator('.neo-timeline-bar[data-event-id="water-ready"]').hover();
    await expect(tooltip).toContainText('Water & beds ready');
    await expect(tooltip).toContainText('Nov 13, 2026');
    await expect(tooltip).not.toContainText('End:');

    await page.locator('.neo-timeline-bar[data-event-id="phase"]').hover();
    await expect(tooltip).toContainText('Site & raised beds');
    await expect(tooltip).toContainText('Start: Nov 9, 2026');
    await expect(tooltip).toContainText('End: Nov 12, 2026')
});

test('runtime toggle switches between the delegated tooltip and link titles', async ({page, neuralLink}) => {
    const {app, chart} = await arrange({page, neuralLink}),
          bar          = page.locator('.neo-timeline-bar[data-event-id="survey"]'),
          terminal     = bar.locator('.neo-gantt-link-terminal'),
          tooltip      = page.locator('.neo-tooltip');

    await expect(bar).not.toHaveAttribute('title', /.+/);
    await expect(terminal).not.toHaveAttribute('title', /.+/);
    await bar.hover();
    await expect(tooltip).toContainText('Survey the site');

    await app.setProperties(chart.id, {barTooltip: false});
    await expect(bar).toHaveAttribute('title', /Press L/);
    await expect(terminal).toHaveAttribute('title', /Drag to another task/);
    await expect(tooltip).not.toBeVisible();

    await page.getByText('Community garden plan').hover();
    await bar.hover();
    await expect(tooltip).not.toBeVisible();

    await app.setProperties(chart.id, {barTooltip: {showDelay: 0}});
    await expect(bar).not.toHaveAttribute('title', /.+/);
    await expect(terminal).not.toHaveAttribute('title', /.+/);
    await page.getByText('Community garden plan').hover();
    await bar.hover();
    await expect(tooltip).toContainText('Survey the site')
});

test.describe('on a touch screen', () => {
    test.use({hasTouch: true});

    for (const focused of [false, true]) {
        test(`a drag shows no tooltip${focused ? ', and hides the one keyboard focus opened' : ''}`, async ({page, neuralLink}) => {
            await arrange({page, neuralLink});

            const bar     = page.locator('.neo-timeline-bar[data-event-id="survey"]'),
                  cdp     = await page.context().newCDPSession(page),
                  tooltip = page.locator('.neo-tooltip');

            if (focused) {
                await bar.focus();
                await expect(tooltip).toBeVisible()
            }

            const {height, width, x, y} = await bar.boundingBox(),
                  finger                = {id: 1, x: x + width / 2, y: y + height / 2};

            await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [finger]});
            await expect(page.locator('.neo-dragproxy')).toBeVisible();
            await expect(tooltip).toHaveCount(0);

            // Longer in all than the 200 ms after which a tooltip shows
            for (let step = 0; step < 10; step++) {
                finger.x += 8;
                await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [finger]});
                await page.waitForTimeout(60);
                expect(await tooltip.count(), `step ${step} of the drag`).toBe(0)
            }

            await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
            await expect(page.locator('.neo-dragproxy')).not.toBeAttached()
        })
    }
});
