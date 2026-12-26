import {test, expect} from '@playwright/test';

let componentId;

/**
 * @summary Changes the mounted clock through the App worker's existing config API.
 * @param {Object} page
 * @param {Object} config
 * @returns {Promise<void>}
 */
async function configure(page, config) {
    const result = await page.evaluate(config => Neo.worker.App.setConfigs(config), {id: componentId, ...config});
    expect(result.success).toBe(true)
}

test.beforeEach(async ({page}) => {
    componentId = null;
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});

    componentId = await page.evaluate(async () => {
        const result = await Neo.worker.App.createNeoInstance({
            importPath: '../component/Clock.mjs',
            ntype     : 'clock',
            parentId  : 'component-test-viewport',
            time      : '08:10'
        });
        if (!result.success) throw new Error(`Clock creation failed: ${result.error.message}`);
        return result.id
    });
    await expect(page.locator(`#${componentId}`)).toBeVisible()
});

test.afterEach(async ({page}) => {
    if (componentId) {
        const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        expect(result.success).toBe(true);
        await expect(page.locator(`#${componentId}`)).toHaveCount(0)
    }
});

test.describe('Neo.component.Clock', () => {
    for (const {time, minutes, hours} of [
        {time: '03:30', minutes: 'rotate(180deg)', hours: 'rotate(105deg)'},
        {time: '15:45', minutes: 'rotate(270deg)', hours: 'rotate(112.5deg)'},
        {time: '12:00', minutes: 'rotate(0deg)', hours: 'rotate(0deg)'}
    ]) {
        test(`${time} turns the minute and hour hands to their inline target angles`, async ({page}) => {
            await configure(page, {time});
            const clock = page.locator(`#${componentId}`);
            await expect.poll(() => clock.locator(':scope > div').evaluateAll(hands =>
                hands.map(hand => hand.style.transform)
            )).toEqual([minutes, hours])
        })
    }

    test('a numeric size writes the inline width in pixels and keeps a square aspect ratio', async ({page}) => {
        await configure(page, {size: 300});
        const clock = page.locator(`#${componentId}`);

        await expect.poll(() => clock.evaluate(node => [
            node.style.width,
            node.style.height,
            getComputedStyle(node).aspectRatio
        ])).toEqual(['300px', '', '1 / 1'])
    });

    test('a non-numeric size clears previously written inline dimensions', async ({page}) => {
        const clock = page.locator(`#${componentId}`);

        await configure(page, {size: 300});
        await expect.poll(() => clock.evaluate(node => node.style.width)).toBe('300px');

        await configure(page, {size: '50%'});
        await expect.poll(() => clock.evaluate(node => [
            node.style.width,
            node.style.height,
            node.style.getPropertyValue('--neo-clock-hand-scale')
        ])).toEqual(['', '', ''])
    });

    test('showDisc removes and restores the rendered disc class', async ({page}) => {
        const clock = page.locator(`#${componentId}`);
        await expect(clock).toHaveClass(/\bneo-show-disc\b/);
        await configure(page, {showDisc: false});
        await expect(clock).not.toHaveClass(/\bneo-show-disc\b/);

        await configure(page, {showDisc: true});
        await expect(clock).toHaveClass(/\bneo-show-disc\b/)
    });

    test('fontSize writes the inline font size in pixels', async ({page}) => {
        await configure(page, {fontSize: 30});
        await expect.poll(() => page.locator(`#${componentId}`).evaluate(node => node.style.fontSize))
            .toBe('30px')
    });

    test('hands stay anchored inside the dial and scale proportionally when numeric size is set without fontSize', async ({page}) => {
        const extraIds = await page.evaluate(async () => {
            const scaled = await Neo.worker.App.createNeoInstance({
                importPath: '../component/Clock.mjs',
                ntype     : 'clock',
                parentId  : 'component-test-viewport',
                size      : 110,
                time      : '10:10'
            });
            if (!scaled.success) throw new Error(scaled.error.message);

            const explicit = await Neo.worker.App.createNeoInstance({
                fontSize  : 8,
                importPath: '../component/Clock.mjs',
                ntype     : 'clock',
                parentId  : 'component-test-viewport',
                size      : 110,
                time      : '10:10'
            });
            if (!explicit.success) throw new Error(explicit.error.message);

            return [scaled.id, explicit.id]
        });

        try {
            const scaledClock   = page.locator(`#${extraIds[0]}`),
                  explicitClock = page.locator(`#${extraIds[1]}`);

            await expect(scaledClock).toHaveCSS('position', 'relative');
            await expect.poll(() => scaledClock.evaluate(node => node.style.fontSize)).toBe('4.4px');
            await expect.poll(() => explicitClock.evaluate(node => node.style.fontSize)).toBe('8px');

            const geom = await scaledClock.evaluate(node => {
                const dial   = node.getBoundingClientRect(),
                      minute = node.querySelector('.neo-minutes').getBoundingClientRect(),
                      hour   = node.querySelector('.neo-hours').getBoundingClientRect();

                return {
                    hourInside  : hour.left >= dial.left && hour.right <= dial.right && hour.top >= dial.top && hour.bottom <= dial.bottom,
                    minuteInside: minute.left >= dial.left && minute.right <= dial.right && minute.top >= dial.top && minute.bottom <= dial.bottom
                }
            });

            expect(geom).toEqual({hourInside: true, minuteInside: true})
        } finally {
            for (const id of extraIds) {
                await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id)
            }
        }
    });

    test('clock stays square and its hands scale inside a narrower container', async ({page}) => {
        let containerId,
            responsiveClockId;

        try {
            const containerResult = await page.evaluate(async () => {
                return Neo.worker.App.createNeoInstance({
                    importPath: '../container/Base.mjs',
                    ntype     : 'container',
                    parentId  : 'component-test-viewport',
                    height    : 300,
                    width     : 300
                });
            });

            if (!containerResult.success) {
                throw new Error(`Container creation failed: ${containerResult.error.message}`);
            }
            containerId = containerResult.id;

            const clockResult = await page.evaluate(async (parentId) => {
                return Neo.worker.App.createNeoInstance({
                    importPath: '../component/Clock.mjs',
                    ntype     : 'clock',
                    parentId,
                    size      : 500,
                    time      : '10:10'
                });
            }, containerId);

            if (!clockResult.success) {
                throw new Error(`Clock creation failed: ${clockResult.error.message}`);
            }
            responsiveClockId = clockResult.id;

            const clock = page.locator(`#${responsiveClockId}`);

            await expect(clock).toBeVisible();

            await expect.poll(() => clock.evaluate(node => {
                const dial       = node.getBoundingClientRect(),
                      minute     = node.querySelector('.neo-minutes'),
                      hour       = node.querySelector('.neo-hours'),
                      minuteRect = minute.getBoundingClientRect(),
                      hourRect   = hour.getBoundingClientRect(),
                      scale      = 20 / 500;

                return {
                    width         : Math.round(dial.width),
                    height        : Math.round(dial.height),
                    minuteFontSize: getComputedStyle(minute).fontSize,
                    hourFontSize  : getComputedStyle(hour).fontSize,
                    handsInside   : minuteRect.left >= dial.left &&
                                    minuteRect.right <= dial.right &&
                                    minuteRect.top >= dial.top &&
                                    minuteRect.bottom <= dial.bottom &&
                                    hourRect.left >= dial.left &&
                                    hourRect.right <= dial.right &&
                                    hourRect.top >= dial.top &&
                                    hourRect.bottom <= dial.bottom,
                    minuteScaledCorrectly: Math.abs(parseFloat(getComputedStyle(minute).fontSize) - dial.width * scale) < 0.1,
                    hourScaledCorrectly  : Math.abs(parseFloat(getComputedStyle(hour).fontSize) - dial.width * scale) < 0.1,
                    scale
                };
            })).toMatchObject({
                width                : 300,
                height               : 300,
                handsInside          : true,
                minuteScaledCorrectly: true,
                hourScaledCorrectly  : true,
                scale                : 0.04
            });
        } finally {
            if (responsiveClockId) {
                await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), responsiveClockId);
            }
            if (containerId) {
                await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), containerId);
            }
        }
    });
});
