import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Provider           from '../../../../src/state/Provider.mjs';
import SchedulerContainer from '../../../../src/scheduler/Container.mjs';

const appName = 'SchedulerViewportConfigsUnitTest';
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

// 30 days at 1 px/min => 43200 px. 2026-12-07T00:00Z is 6 days (8640 min) after the axis start.
const AXIS = {start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z', pxPerMinute: 1};

test.describe('Neo.scheduler.Container viewport configs (#25151)', () => {
    let scheduler, scrollCalls;

    test.beforeEach(() => {
        Neo.ns('Neo.main.DomAccess', true);
        scrollCalls = [];
        Neo.main.DomAccess.scrollTo = args => { scrollCalls.push(args); return Promise.resolve() };
    });

    test.afterEach(() => { scheduler?.destroy(); scheduler = null });

    const create = config => (scheduler = Neo.create(SchedulerContainer, {appName, timeAxis: {...AXIS}, ...config}));
    const tick   = () => new Promise(resolve => setTimeout(resolve, 0));
    // the scroll reflection is throttled (static delayable), so wait out the throttle window
    const throttleWait = () => new Promise(resolve => setTimeout(resolve, 150));

    test('creation-time zoomLevel and viewStartDate open the scheduler on that scale and date, with no app code (a)', async () => {
        create({zoomLevel: 'week', viewStartDate: '2026-12-07'});
        await tick(); // scrollToDate is async

        const axis = scheduler.timeAxis;
        expect(scheduler.zoomLevel).toBe('week');
        expect(axis.pxPerMinute).toBe(0.15);
        expect(axis.tickUnit).toBe('day');
        expect(axis.snapMinutes).toBe(60);
        expect(scheduler.majorTickUnit).toBe('week');

        // the day key was coerced on the axis calendar
        expect(scheduler.viewStartDate).toBeInstanceOf(Date);
        expect(+scheduler.viewStartDate).toBe(+axis.toDate('2026-12-07'));

        // the creation-time value scrolled once the body was measured, through the zoomed scale
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].direction).toBe('left');
        expect(scrollCalls[0].value).toBe(axis.dateToOffset(axis.toDate('2026-12-07')))
    });

    test('a provider value drives zoomLevel, and a zoomTo command writes back to the provider (b)', async () => {
        create({
            bind         : {zoomLevel: {key: 'scale', twoWay: true}},
            stateProvider: {module: Provider, data: {scale: 'day'}}
        });
        await tick();

        const provider = scheduler.getStateProvider();
        // the initial provider value applied the day scale at creation
        expect(scheduler.zoomLevel).toBe('day');
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.5);

        // one click: the provider value changes, the scale follows
        provider.setData({scale: 'week'});
        expect(scheduler.zoomLevel).toBe('week');
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15);

        // a command writes the config back into the provider, so a bound button follows
        scheduler.zoomTo('hour');
        expect(scheduler.zoomLevel).toBe('hour');
        expect(provider.data.scale).toBe('hour');
        expect(scheduler.timeAxis.pxPerMinute).toBe(1.5);
    });

    test('a scroll updates viewStartDate and the bound state; the echo does not scroll again (c)', async () => {
        create({
            bind         : {viewStartDate: {key: 'start', twoWay: true}},
            stateProvider: {module: Provider, data: {start: null}}
        });
        await tick();

        const provider = scheduler.getStateProvider(),
              axis     = scheduler.timeAxis;

        // an app write commands exactly one scroll
        scheduler.viewStartDate = new Date('2026-12-07T00:00:00Z');
        await tick();
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].value).toBe(8640);

        // the echo of that scroll reflects the same date: no config change, no second scroll
        scheduler.headerToolbar.scrollLeft = 8640;
        await throttleWait();
        expect(scrollCalls.length).toBe(1);
        expect(+scheduler.viewStartDate).toBe(+new Date('2026-12-07T00:00:00Z'));

        // a user scroll updates the config and the bound provider state, without scrolling back
        scheduler.headerToolbar.scrollLeft = 4320;
        await throttleWait();
        const expected = axis.offsetToDate(4320);
        expect(+scheduler.viewStartDate).toBe(+expected);
        expect(+provider.data.start).toBe(+expected);
        expect(scrollCalls.length).toBe(1);

        // scrolling back to the timeline start reads as null (the axis start)
        scheduler.headerToolbar.scrollLeft = 0;
        await throttleWait();
        expect(scheduler.viewStartDate).toBeNull();
        expect(scrollCalls.length).toBe(1)
    });

    test('zoomLevels adds a named scale and keeps the three built-ins (d)', () => {
        create({zoomLevels: {quarter: {majorTickUnit: 'month', pxPerMinute: 0.05, snapMinutes: 120, tickStep: 1, tickUnit: 'week'}}});

        expect(Object.keys(scheduler.zoomLevels).sort()).toEqual(['day', 'hour', 'quarter', 'week']);
        // the static presets stay untouched for the gantt examples
        expect(Object.keys(SchedulerContainer.zoomPresets).sort()).toEqual(['day', 'hour', 'week']);

        scheduler.zoomLevel = 'quarter';
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.05);
        expect(scheduler.timeAxis.tickUnit).toBe('week');
        expect(scheduler.majorTickUnit).toBe('month');

        // the built-ins still apply through the same config
        scheduler.zoomLevel = 'week';
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15);

        // a live write merges instead of replacing
        scheduler.zoomLevels = {month: {pxPerMinute: 0.01, tickUnit: 'month'}};
        expect(Object.keys(scheduler.zoomLevels).sort()).toEqual(['day', 'hour', 'month', 'quarter', 'week'])
    });

    test('a creation-time zoomLevel validates against creation-time zoomLevels', () => {
        create({
            zoomLevels: {quarter: {pxPerMinute: 0.05, tickUnit: 'week'}},
            zoomLevel : 'quarter'
        });

        expect(scheduler.zoomLevel).toBe('quarter');
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.05);
        expect(Object.keys(scheduler.zoomLevels).sort()).toEqual(['day', 'hour', 'quarter', 'week'])
    });

    test('a viewStartDate written before the body measurement applies once the position arrives', async () => {
        create({});
        const column = scheduler.timelineColumn;

        // simulate an unmeasured body: no position, so the write stays pending
        scheduler.body.columnPositions.remove(column.dataField);
        scheduler.viewStartDate = new Date('2026-12-08T00:00:00Z');
        await tick();
        expect(scrollCalls.length).toBe(0);

        // the measurement arrives: the pending write scrolls (7 days at 1 px/min)
        scheduler.body.columnPositions.add({dataField: column.dataField, width: column.width, x: 0});
        await tick();
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].value).toBe(10080)
    });

    test('an unknown zoomLevel name is rejected and a custom zoomTo object marks the level null', () => {
        create({zoomLevel: 'week'});
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15);

        scheduler.zoomLevel = 'fortnight';
        expect(scheduler.zoomLevel).toBe('week');
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15);

        scheduler.zoomTo({pxPerMinute: 2, snapMinutes: 15, tickStep: 1, tickUnit: 'hour'});
        expect(scheduler.zoomLevel).toBeNull();
        expect(scheduler.timeAxis.pxPerMinute).toBe(2)
    });

    test('zoomLevel applies through the zoomTo override point, so subclass overrides keep working', () => {
        class ZoomWitness extends SchedulerContainer {
            static config = {
                className: 'Neo.test.scheduler.ZoomWitness',
                ntype    : 'zoom-witness-test'
            }
            zoomTo(config) {
                this.zoomToCalls = (this.zoomToCalls || 0) + 1;
                return super.zoomTo(config)
            }
        }
        const Custom = Neo.setupClass(ZoomWitness);
        scheduler = Neo.create(Custom, {appName, timeAxis: {...AXIS}, zoomLevel: 'week'});

        // the creation-time application went through the override
        expect(scheduler.zoomToCalls).toBe(1);
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15);

        scheduler.zoomLevel = 'day';
        expect(scheduler.zoomToCalls).toBe(2);
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.5);

        // and a direct command still routes through it exactly once
        scheduler.zoomTo('hour');
        expect(scheduler.zoomToCalls).toBe(3);
        expect(scheduler.zoomLevel).toBe('hour')
    });

    test('fitRange fills the visible timeline width and follows a resize (e)', async () => {
        create({fitRange: true, viewportWidth: 500});
        const axis = scheduler.timeAxis;

        // creation-time: the unmeasured body falls back to viewportWidth
        expect(axis.size).toBe(500);
        expect(axis.totalSize).toBe(500);

        // a resize of the scheduler refits the whole range to the new width
        scheduler.body.containerWidth = 800;
        await tick();
        expect(axis.size).toBe(800);
        expect(axis.totalSize).toBe(800);

        // a commanded zoom replaces fit-to-width and restores the pxPerMinute scale
        scheduler.zoomTo('day');
        expect(scheduler.fitRange).toBe(false);
        expect(axis.size).toBeNull();
        expect(axis.pxPerMinute).toBe(0.5);
        expect(axis.totalSize).toBe(21600);

        // turning fitRange back on refits, turning it off restores the scale again
        scheduler.fitRange = true;
        expect(axis.size).toBe(800);
        scheduler.fitRange = false;
        expect(axis.size).toBeNull();
        expect(axis.totalSize).toBe(21600)
    });

    test('a subscriber write during the scroll reflection still commands its own scroll', async () => {
        create({});
        await tick();

        const axis      = scheduler.timeAxis,
              reflected = axis.offsetToDate(1000),
              distinct  = axis.offsetToDate(3000);
        let writes = 0;

        // Config subscribers run synchronously inside the reflection's own write, before its afterSet hook
        scheduler.observeConfig(scheduler, 'viewStartDate', value => {
            if (value && +value === +reflected && writes++ === 0) {
                scheduler.viewStartDate = distinct
            }
        });

        scheduler.headerToolbar.scrollLeft = 1000;
        await throttleWait();

        // the subscriber's distinct write took the config...
        expect(+scheduler.viewStartDate).toBe(+distinct);
        // ...and commanded its scroll instead of being swallowed by the echo guard
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].value).toBe(3000)
    });

    test('a queued scroll sample never overwrites a newer commanded date', async () => {
        create({});
        await tick();

        const axis      = scheduler.timeAxis,
              commanded = axis.offsetToDate(3500);

        // the first scroll reflects on the throttle's leading edge, the second queues a trailing sample
        scheduler.headerToolbar.scrollLeft = 1000;
        scheduler.headerToolbar.scrollLeft = 2000;

        // a newer app command takes ownership of the viewport before the trailing sample fires
        scheduler.viewStartDate = commanded;
        await tick();
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].value).toBe(3500);

        // the stale sample fires after the throttle window and must not replace the commanded date
        await throttleWait();
        expect(+scheduler.viewStartDate).toBe(+commanded);
        expect(scrollCalls.length).toBe(1)
    });

    test('fitRange refits when the last locked column unlocks', async () => {
        create({fitRange: true, viewportWidth: 800});
        const axis = scheduler.timeAxis;

        scheduler.body.containerWidth = 800;
        await tick();
        // the default resource column is locked at the start: a 200px region leaves 600px for the timeline
        scheduler.bodyStart.availableWidth = 200;
        await tick();
        expect(axis.size).toBe(600);

        // unlocking the last locked column resets the scrollbar inset before bodiesChange rebinds the observers
        scheduler.resourceColumns = [];
        await tick();

        expect(scheduler.bodyStart).toBeNull();
        expect(axis.size).toBe(800)
    });

    test('fitRange wins at construction when a zoomLevel is supplied too', () => {
        create({fitRange: true, viewportWidth: 500, zoomLevel: 'week'});

        expect(scheduler.fitRange).toBe(true);
        expect(scheduler.timeAxis.size).toBe(500);
        // the zoom apply is skipped, so no named scale is in effect and the config says so
        expect(scheduler.zoomLevel).toBeNull();
        expect(scheduler.timeAxis.pxPerMinute).toBe(1)
    });

    test('a commanded zoomTo during fitRange keeps the anchor date measured on the fit scale', async () => {
        create({fitRange: true, viewportWidth: 500});
        const axis = scheduler.timeAxis;

        scheduler.mounted = true;
        // a nonzero offset on the fit scale: 500px span the whole 30-day range, so 250px is mid-range
        scheduler.timelineColumn.scrollLeft = 250;
        await tick();

        const anchor = axis.offsetToDate(250);

        scheduler.zoomTo('day');
        await tick();

        expect(scheduler.fitRange).toBe(false);
        expect(scrollCalls.length).toBe(1);
        // the scroll targets the date that was at the edge on the fit scale (10800px on the day scale),
        // not the same pixel offset reinterpreted on the restored scale (125px)
        expect(scrollCalls[0].value).toBe(axis.dateToOffset(anchor))
    });

    test('a subclass zoomLevel write after super.onConstructed() applies instead of re-queueing', () => {
        class LateZoom extends SchedulerContainer {
            static config = {
                className: 'Neo.test.scheduler.LateZoom',
                ntype    : 'late-zoom-test'
            }
            onConstructed() {
                super.onConstructed();
                // the construction chain is still running, so isConstructed is false here
                this.zoomLevel = 'week'
            }
        }
        const Custom = Neo.setupClass(LateZoom);
        scheduler = Neo.create(Custom, {appName, timeAxis: {...AXIS}});

        expect(scheduler.zoomLevel).toBe('week');
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.15)
    });

    test('PIN: a negative (RTL) scrollLeft reflects the correct edge date without scrolling back', async () => {
        create({});
        await tick();

        const axis = scheduler.timeAxis;

        scheduler.headerToolbar.scrollLeft = -4320;
        await throttleWait();

        expect(+scheduler.viewStartDate).toBe(+axis.offsetToDate(4320));
        expect(scrollCalls.length).toBe(0)
    });

    test('a public scrollToDate command invalidates scroll samples queued before it', async () => {
        create({});
        await tick();

        const axis      = scheduler.timeAxis,
              commanded = axis.offsetToDate(3500);

        // the leading edge publishes the 1000px date, the 2000px scroll queues a trailing sample
        scheduler.headerToolbar.scrollLeft = 1000;
        scheduler.headerToolbar.scrollLeft = 2000;
        expect(+scheduler.viewStartDate).toBe(+axis.offsetToDate(1000));

        // the app commands a scroll before the trailing sample fires
        scheduler.scrollToDate(commanded);
        await tick();
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0].value).toBe(3500);

        // the stale sample fires after the throttle window and must not publish the 2000px date
        await throttleWait();
        expect(+scheduler.viewStartDate).toBe(+axis.offsetToDate(1000));
        expect(scrollCalls.length).toBe(1);

        // the commanded scroll lands afterwards: a fresh sample publishes the commanded date
        scheduler.headerToolbar.scrollLeft = 3500;
        await throttleWait();
        expect(+scheduler.viewStartDate).toBe(+commanded);
        expect(scrollCalls.length).toBe(1)
    });

    test('a zero-anchor custom zoom invalidates scroll samples queued before it', async () => {
        create({});
        await tick();

        const axis      = scheduler.timeAxis,
              published = axis.offsetToDate(1000);

        // the leading edge publishes the 1000px date, the 3000px scroll queues a trailing sample
        scheduler.headerToolbar.scrollLeft = 1000;
        scheduler.headerToolbar.scrollLeft = 3000;
        expect(+scheduler.viewStartDate).toBe(+published);

        // a custom zoom with the timeline start in view commands no scroll (zero anchor)
        scheduler.zoomTo({pxPerMinute: 2, snapMinutes: 15, tickStep: 1, tickUnit: 'hour'});
        expect(scrollCalls.length).toBe(0);
        expect(axis.pxPerMinute).toBe(2);

        // the stale sample fires after the throttle window: captured on the old scale, it must be dropped
        // instead of interpreting the 3000px position on the new scale
        await throttleWait();
        expect(+scheduler.viewStartDate).toBe(+published);
        expect(scrollCalls.length).toBe(0)
    });

    test('a mounted zero-anchor zoom republishes the viewport instead of keeping a stale viewStartDate', async () => {
        create({});
        await tick();

        scheduler.mounted = true;

        const axis = scheduler.timeAxis;

        // the leading edge publishes the 1000px date; the timeline column sits at the same offset
        scheduler.timelineColumn.scrollLeft = 1000;
        scheduler.headerToolbar.scrollLeft  = 1000;
        expect(+scheduler.viewStartDate).toBe(+axis.offsetToDate(1000));

        // the viewport returns to the timeline start within the throttle window, queueing a trailing sample
        scheduler.timelineColumn.scrollLeft = 0;
        scheduler.headerToolbar.scrollLeft  = 0;

        // a custom zoom with the start in view commands no scroll (zero anchor) and drops the queued sample
        scheduler.zoomTo({pxPerMinute: 2, snapMinutes: 15, tickStep: 1, tickUnit: 'hour'});
        expect(scrollCalls.length).toBe(0);
        expect(axis.pxPerMinute).toBe(2);

        // the config cannot keep the 1000px date while the timeline start is visible at offset 0
        await throttleWait();
        expect(scheduler.viewStartDate).toBeNull();
        expect(scrollCalls.length).toBe(0)
    });

    test('enabling fitRange at runtime clears zoomLevel, and rewriting the name re-applies the scale', async () => {
        create({zoomLevel: 'day'});
        await tick();

        const axis = scheduler.timeAxis;
        expect(scheduler.zoomLevel).toBe('day');
        expect(axis.pxPerMinute).toBe(0.5);

        // enabling fit at runtime replaces the named scale: the config reads null and the axis is fitted
        scheduler.fitRange = true;
        expect(scheduler.fitRange).toBe(true);
        expect(scheduler.zoomLevel).toBeNull();
        expect(axis.size).toBe(scheduler.getTimelineViewportWidth());

        // writing the same name again is a real change now: it re-applies the scale and exits fit
        scheduler.zoomLevel = 'day';
        expect(scheduler.zoomLevel).toBe('day');
        expect(scheduler.fitRange).toBe(false);
        expect(axis.size).toBeNull();
        expect(axis.pxPerMinute).toBe(0.5)
    });

    test('a zero-anchor zoomTo trailing sample cannot overwrite a viewStartDate commanded inside the throttle window', async () => {
        create({});
        await tick();

        scheduler.mounted = true;

        const axis = scheduler.timeAxis;

        // the leading edge publishes the 1000px date and opens the 100ms throttle window
        scheduler.headerToolbar.scrollLeft = 1000;
        expect(+scheduler.viewStartDate).toBe(+axis.offsetToDate(1000));

        // the timeline column sits at the axis start: the zoomTo below has a zero anchor
        scheduler.timelineColumn.scrollLeft = 0;

        // within the throttle window, a zero-anchor zoomTo republishes the viewport through
        // syncViewStartDateFromScroll(scrollLeft). The call must capture the current #scrollGeneration,
        // otherwise the trailing timer stores [scrollLeft] with generation === undefined and the
        // stale-sample guard in syncViewStartDateFromScroll never runs
        scheduler.zoomTo({pxPerMinute: 2, snapMinutes: 15, tickStep: 1, tickUnit: 'hour'});
        expect(scrollCalls.length).toBe(0);

        // inside the same window, an app command writes viewStartDate: afterSetViewStartDate bumps
        // #scrollGeneration and commands a scroll on the new scale
        const commanded = axis.offsetToDate(3500);
        scheduler.viewStartDate = commanded;
        await tick();
        expect(scrollCalls.length).toBe(1);

        // the trailing timer fires: the stale sample must be dropped, not overwrite the commanded date
        await throttleWait();
        expect(+scheduler.viewStartDate).toBe(+commanded);
        expect(scrollCalls.length).toBe(1)
    });

    test('subclass static config zoomLevels and instance zoomLevels merge over the built-ins', () => {
        class SprintScheduler extends SchedulerContainer {
            static config = {
                className : 'Neo.test.scheduler.SprintScheduler',
                ntype     : 'sprint-scheduler-test',
                zoomLevels: {sprint: {majorTickUnit: 'day', pxPerMinute: 0.8, snapMinutes: 15, tickStep: 4, tickUnit: 'hour'}}
            }
        }
        const Custom = Neo.setupClass(SprintScheduler);
        scheduler = Neo.create(Custom, {
            appName,
            timeAxis  : {...AXIS},
            zoomLevels: {quarter: {majorTickUnit: 'month', pxPerMinute: 0.05, snapMinutes: 120, tickStep: 1, tickUnit: 'week'}}
        });

        // built-ins + subclass scale + instance scale all survive the merge
        expect(Object.keys(scheduler.zoomLevels).sort()).toEqual(['day', 'hour', 'quarter', 'sprint', 'week']);

        // the static presets stay untouched for the gantt examples
        expect(Object.keys(SchedulerContainer.zoomPresets).sort()).toEqual(['day', 'hour', 'week']);
        expect(SchedulerContainer.zoomPresets.sprint).toBeUndefined();
        expect(SchedulerContainer.zoomPresets.quarter).toBeUndefined();

        // both custom scales apply through the same zoomLevel config
        scheduler.zoomLevel = 'sprint';
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.8);

        scheduler.zoomLevel = 'quarter';
        expect(scheduler.timeAxis.pxPerMinute).toBe(0.05)
    });
});
