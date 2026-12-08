import {expect, test} from '../../fixtures.mjs';

const THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark'];

/**
 * @summary Verifies that Gantt task deadlines project from the axis into visible task tracks in both Neo themes.
 */
for (const theme of THEMES) {
    test(`Gantt deadline markers align with their axis date (${theme})`, async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/gantt/basic/index.html');
        await expect(page.locator('.neo-timeline-bar').first()).toBeVisible();
        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

        const offset = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(theme => {
            const gantt = [...globalThis.Neo.manager.Instance.items.values()]
                .find(item => item.className === 'Neo.gantt.Container');
            const axis         = gantt.timelineColumn.timeAxis;
            const deadlineDate = new Date((+axis.start + +axis.end) / 2);

            gantt.store.items.forEach(task => task.set({deadlineDate}));
            gantt.parent.theme = theme;

            return axis.dateToOffset(deadlineDate)
        }, theme);

        await expect.poll(() => page.locator('.neo-timeline-track .neo-gantt-deadline-marker').count(), {
            message: 'visible task tracks project their configured deadline'
        }).toBeGreaterThan(2);

        const alignment = await page.evaluate(() => {
            const marker  = document.querySelector('.neo-timeline-track .neo-gantt-deadline-marker'),
                track     = marker.closest('.neo-timeline-track'),
                markerBox = marker.getBoundingClientRect(),
                trackBox  = track.getBoundingClientRect();

            return markerBox.left + markerBox.width / 2 - trackBox.left
        });

        expect(Math.abs(alignment - offset), 'deadline marker centre shares the axis date offset').toBeLessThanOrEqual(0.5)
    })
}

test('Gantt deadline markers mirror the time axis in RTL', async ({page}) => {
    await page.addInitScript(() => {
        const apply = () => {
            if (document.documentElement) {
                document.documentElement.dir = 'rtl'
            }
        };
        apply();
        new MutationObserver(apply).observe(document, {childList: true});
        document.addEventListener('DOMContentLoaded', apply, {once: true})
    });
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('/examples/gantt/basic/index.html');
    await expect(page.locator('.neo-timeline-bar').first()).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    const offset = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()]
            .find(item => item.className === 'Neo.gantt.Container');
        const axis         = gantt.timelineColumn.timeAxis;
        const deadlineDate = new Date((+axis.start + +axis.end) / 2);

        gantt.store.items.forEach(task => task.set({deadlineDate}));

        return axis.dateToOffset(deadlineDate)
    });

    await expect(page.locator('.neo-timeline-track .neo-gantt-deadline-marker').first()).toBeVisible();

    const alignment = await page.evaluate(() => {
        const marker  = document.querySelector('.neo-timeline-track .neo-gantt-deadline-marker'),
            track     = marker.closest('.neo-timeline-track'),
            markerBox = marker.getBoundingClientRect(),
            trackBox  = track.getBoundingClientRect();

        return trackBox.right - (markerBox.left + markerBox.width / 2)
    });

    expect(Math.abs(alignment - offset), 'RTL deadline marker centre mirrors the axis date offset').toBeLessThanOrEqual(0.5)
});
