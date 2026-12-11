import {expect, test} from '../../fixtures.mjs';

const THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark'];

/**
 * @summary Verifies deadline marker alignment, the late marker's danger colour and contrast with the now line
 * in both Neo themes, plus RTL mirroring and projected-window culling.
 */
for (const theme of THEMES) {
    test(`Gantt deadline markers align with their axis date and differ from the now line (${theme})`, async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/gantt/basic/index.html');
        await expect(page.locator('.neo-timeline-bar').first()).toBeVisible();
        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

        const offset = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(theme => {
            const gantt = [...globalThis.Neo.manager.Instance.items.values()]
                .find(item => item.className === 'Neo.gantt.Container');
            const axis         = gantt.timelineColumn.timeAxis;
            const deadlineDate = new Date('2026-11-15T12:00:00Z');

            gantt.store.get('survey').set({deadlineDate});
            gantt.store.get('design').set({deadlineDate: new Date('2026-11-10T12:00:00Z')});
            gantt.parent.theme = theme;

            return axis.dateToOffset(deadlineDate)
        }, theme);

        const gantt        = page.locator(`.neo-viewport.${theme} .neo-gantt`),
              onTimeMarker = gantt.locator('.neo-gantt-deadline-marker:not(.neo-gantt-deadline-marker-late)'),
              lateMarker   = gantt.locator('.neo-gantt-deadline-marker-late');

        await expect(onTimeMarker).toBeVisible();
        await expect(lateMarker).toBeVisible();
        await expect(gantt.locator('.neo-timeline-track .neo-timeline-now').first()).toBeVisible();

        const result = await onTimeMarker.evaluate(marker => {
            const gantt     = marker.closest('.neo-gantt'),
                  nowLine   = gantt.querySelector('.neo-timeline-track .neo-timeline-now'),
                  late      = gantt.querySelector('.neo-gantt-deadline-marker-late'),
                  track     = marker.closest('.neo-timeline-track'),
                  markerBox = marker.getBoundingClientRect(),
                  trackBox  = track.getBoundingClientRect(),
                  probe     = document.createElement('span');

            probe.style.background = 'var(--neo-color-text-danger)';
            gantt.appendChild(probe);
            const dangerColor = getComputedStyle(probe).backgroundColor;
            probe.remove();

            return {
                alignment  : markerBox.left + markerBox.width / 2 - trackBox.left,
                dangerColor,
                lateColor  : getComputedStyle(late).backgroundColor,
                markerColor: getComputedStyle(marker).backgroundColor,
                nowColor   : getComputedStyle(nowLine).backgroundColor
            }
        });

        expect(Math.abs(result.alignment - offset), 'deadline marker centre shares the axis date offset').toBeLessThanOrEqual(0.5);
        expect(result.dangerColor, 'the theme resolves the danger colour').not.toBe('rgba(0, 0, 0, 0)');
        expect(result.lateColor, 'late deadline marker uses the danger colour').toBe(result.dangerColor);
        expect(result.markerColor, 'on-time deadline marker does not use the danger colour').not.toBe(result.dangerColor);
        expect(result.markerColor, 'on-time deadline marker colour is distinct from the now line').not.toBe(result.nowColor)
    })
}

test('Gantt deadline markers mirror the time axis at a quarter-axis date in RTL', async ({page}) => {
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

    const {offset, totalSize} = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()]
            .find(item => item.className === 'Neo.gantt.Container');
        const axis         = gantt.timelineColumn.timeAxis;
        const deadlineDate = new Date(+axis.start + Math.round((+axis.end - +axis.start) / 4));

        gantt.store.items.forEach(task => task.set({deadlineDate}));

        return {offset: axis.dateToOffset(deadlineDate), totalSize: axis.totalSize}
    });

    expect(offset, 'quarter-axis date stays well away from the axis midpoint').toBeLessThan(totalSize * 0.35);
    await expect(page.locator('.neo-timeline-track .neo-gantt-deadline-marker').first()).toBeVisible();

    const alignment = await page.evaluate(() => {
        const marker    = document.querySelector('.neo-timeline-track .neo-gantt-deadline-marker'),
              track     = marker.closest('.neo-timeline-track'),
              markerBox = marker.getBoundingClientRect(),
              trackBox  = track.getBoundingClientRect();

        return trackBox.right - (markerBox.left + markerBox.width / 2)
    });

    expect(Math.abs(alignment - offset), 'RTL quarter-axis deadline marker centre mirrors the axis date offset').toBeLessThanOrEqual(0.5)
});

test('Gantt deadline markers cull past the projected window until scrolled into view', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('/examples/gantt/basic/index.html');
    await expect(page.locator('.neo-timeline-bar').first()).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    const {culledOffset, inAxisPastWindow, sentinelOffset} = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()]
            .find(item => item.className === 'Neo.gantt.Container');
        const axis         = gantt.timelineColumn.timeAxis;
        const {visibleEnd} = gantt.timelineColumn.getProjectedDateRange();
        let   culledMs     = Math.round((+visibleEnd + +axis.end) / 2);

        if (culledMs % 86_400_000 === 0) {
            culledMs += 3_600_000
        }

        const culledDate   = new Date(culledMs);
        const sentinelDate = new Date(+axis.start + 36 * 3_600_000);

        gantt.store.get('survey').set({deadlineDate: culledDate});
        gantt.store.get('design').set({deadlineDate: sentinelDate});

        return {
            culledOffset    : axis.dateToOffset(culledDate),
            inAxisPastWindow: +culledDate > +visibleEnd && +culledDate < +axis.end,
            sentinelOffset  : axis.dateToOffset(sentinelDate)
        }
    });

    expect(inAxisPastWindow, 'target deadline sits inside the axis yet past getProjectedDateRange().visibleEnd').toBe(true);

    const readMarkerOffsets = () => page.evaluate(() =>
        [...document.querySelectorAll('.neo-timeline-track .neo-gantt-deadline-marker')].map(marker => {
            const track     = marker.closest('.neo-timeline-track'),
                  markerBox = marker.getBoundingClientRect(),
                  trackBox  = track.getBoundingClientRect();

            return markerBox.left + markerBox.width / 2 - trackBox.left
        })
    );

    // Wait for the in-window sentinel marker so we observe the settled render pass with zero fixed sleep.
    await expect.poll(async () => {
        const offsets = await readMarkerOffsets();
        return offsets.some(x => Math.abs(x - sentinelOffset) <= 0.5)
    }, {message: 'the in-window sentinel deadline renders before scrolling'}).toBe(true);

    const beforeScrollOffsets = await readMarkerOffsets();
    expect(
        beforeScrollOffsets.some(x => Math.abs(x - culledOffset) <= 2),
        'in-axis deadline past visibleEnd draws no marker before scrolling'
    ).toBe(false);

    await page.locator('.neo-grid-horizontal-scrollbar').evaluate(el => {
        el.scrollLeft = el.scrollWidth
    });

    await expect.poll(async () => {
        const offsets = await readMarkerOffsets();
        return offsets.some(x => Math.abs(x - culledOffset) <= 0.5)
    }, {message: 'scrolling right brings the previously culled in-axis deadline into view at its axis offset'}).toBe(true)
});
