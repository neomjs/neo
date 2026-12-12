import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Gantt from '../../../../src/gantt/Container.mjs';

const appName = 'GanttDeadlineTest';
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

function createGantt(data, config={}) {
    return Neo.create(Gantt, {
        appName,
        barDraggable   : false,
        dependencyStore: {data: []},
        store          : {data},
        timeAxis       : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 0.1, timeZone: 'UTC'},
        ...config
    })
}

function track(gantt, record) {
    return gantt.timelineColumn.cellRenderer({record, row: {id: `row-${record.id}`}, gridContainer: gantt}).cn[0]
}

test('deadlineDate remains nullable and projects a track marker only inside the projected window', () => {
    const gantt = createGantt([
        {id: 'none',    isLeaf: true, startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'inside',  isLeaf: true, deadlineDate: '2026-11-10T08:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'culled',  isLeaf: true, deadlineDate: '2026-11-20T12:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'}
    ], {
        timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-22T00:00Z', pxPerMinute: 0.1, timeZone: 'UTC'}
    });

    try {
        gantt.timelineColumn.set({bufferPx: 100, scrollLeft: 0, viewportWidth: 600});

        const none   = gantt.store.get('none'),
              inside = gantt.store.get('inside'),
              culled = gantt.store.get('culled'),
              range  = gantt.timelineColumn.getProjectedDateRange();

        expect(none.deadlineDate).toBeNull();
        expect(inside.deadlineDate).toBeInstanceOf(Date);
        expect(+culled.deadlineDate).toBeGreaterThan(+range.visibleEnd);
        expect(+culled.deadlineDate).toBeLessThan(+gantt.timeAxis.end);

        expect(track(gantt, none).cn.some(node => node.cls?.includes('neo-gantt-deadline-marker'))).toBe(false);

        const insideMarker = track(gantt, inside).cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));
        expect(insideMarker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(inside.deadlineDate)}px`);
        expect(track(gantt, culled).cn.some(node => node.cls?.includes('neo-gantt-deadline-marker'))).toBe(false);

        gantt.timelineColumn.scrollLeft = 1200;

        const scrolledMarker = track(gantt, culled).cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));
        expect(scrolledMarker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(culled.deadlineDate)}px`)
    } finally {
        gantt.destroy()
    }
});

test('a late timed task carries bar, marker and non-colour text flags, then clears when moved on time', () => {
    const gantt = createGantt([{
        id: 'late', isLeaf: true, deadlineDate: '2026-11-09T06:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T08:00Z'
    }], {taskColumns: [{type: 'deadline', text: 'Deadline', width: 140}]});

    try {
        gantt.timelineColumn.locale = 'en-US';

        const task      = gantt.store.get('late'),
              column    = gantt.columns.get('deadlineDate'),
              lateTrack = track(gantt, task),
              lateCell  = column.cellRenderer({gridContainer: gantt, record: task, value: task.deadlineDate});

        expect(lateTrack.cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).toContain('neo-gantt-bar-late');
        expect(lateTrack.cn.find(node => node.cls?.includes('neo-gantt-deadline-marker')).cls).toContain('neo-gantt-deadline-marker-late');
        expect(column.constructor.config.type).toBe('deadline');
        expect(lateCell.cls).toContain('neo-gantt-deadline-late');
        expect(lateCell.text).toBe('Overdue · Nov 9, 06:00');

        task.set({endDate: new Date('2026-11-09T06:00Z')});

        const onTimeTrack = track(gantt, task),
              onTimeCell  = column.cellRenderer({gridContainer: gantt, record: task, value: task.deadlineDate});

        expect(onTimeTrack.cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).not.toContain('neo-gantt-bar-late');
        expect(onTimeTrack.cn.find(node => node.cls?.includes('neo-gantt-deadline-marker')).cls).not.toContain('neo-gantt-deadline-marker-late');
        expect(onTimeCell.cls).toBeUndefined();
        expect(onTimeCell.text).toBe('Nov 9, 06:00')
    } finally {
        gantt.destroy()
    }
});

test('a midnight deadline covers that whole day in parity with the End column', () => {
    const gantt = createGantt([{
        id          : 'beds',
        isLeaf      : true,
        startDate   : '2026-12-09T00:00Z',
        endDate     : '2026-12-11T00:00Z',
        deadlineDate: '2026-12-10T00:00Z'
    }], {
        taskColumns: [
            {type: 'enddate',  text: 'End',      width: 100},
            {type: 'deadline', text: 'Deadline', width: 140}
        ],
        timeAxis   : {start: '2026-12-08T00:00Z', end: '2026-12-14T00:00Z', pxPerMinute: 0.1, timeZone: 'UTC'}
    });

    try {
        gantt.timelineColumn.locale = 'en-US';

        const task           = gantt.store.get('beds'),
              endColumn      = gantt.columns.get('endDate'),
              deadlineColumn = gantt.columns.get('deadlineDate'),
              onTimeTrack    = track(gantt, task),
              onTimeCell     = deadlineColumn.cellRenderer({gridContainer: gantt, record: task, value: task.deadlineDate});

        expect(endColumn.cellRenderer({gridContainer: gantt, record: task})).toBe('Dec 10');
        expect(onTimeCell.cls).toBeUndefined();
        expect(onTimeCell.text).toBe('Dec 10');
        expect(onTimeTrack.cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).not.toContain('neo-gantt-bar-late');

        const onTimeMarker = onTimeTrack.cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));
        expect(onTimeMarker?.cls).not.toContain('neo-gantt-deadline-marker-late');
        expect(onTimeMarker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(new Date('2026-12-11T00:00Z'))}px`);

        task.set({deadlineDate: new Date('2026-12-09T00:00Z')});

        const lateTrack  = track(gantt, task),
              lateCell   = deadlineColumn.cellRenderer({gridContainer: gantt, record: task, value: task.deadlineDate}),
              lateMarker = lateTrack.cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));

        expect(lateCell.cls).toContain('neo-gantt-deadline-late');
        expect(lateCell.text).toBe('Overdue · Dec 9');
        expect(lateTrack.cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).toContain('neo-gantt-bar-late');
        expect(lateMarker?.cls).toContain('neo-gantt-deadline-marker-late');
        expect(lateMarker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(new Date('2026-12-10T00:00Z'))}px`)
    } finally {
        gantt.destroy()
    }
});

for (const {transition, startDate, deadlineDate, midnight, lateEnd, label} of [{
    transition  : 'fall back',
    startDate   : '2026-10-31T07:00Z',
    deadlineDate: '2026-11-01T07:00Z',
    midnight    : '2026-11-02T08:00Z',
    lateEnd     : '2026-11-02T08:30Z',
    label       : 'Nov 1'
}, {
    transition  : 'spring forward',
    startDate   : '2026-03-07T08:00Z',
    deadlineDate: '2026-03-08T08:00Z',
    midnight    : '2026-03-09T07:00Z',
    lateEnd     : '2026-03-09T07:30Z',
    label       : 'Mar 8'
}]) {
    test(`a midnight deadline ends at the next Los Angeles midnight across ${transition}`, () => {
        const gantt = createGantt([{id: 'task', isLeaf: true, startDate, endDate: midnight, deadlineDate}], {
            taskColumns: [
                {type: 'enddate',  text: 'End',      width: 100},
                {type: 'deadline', text: 'Deadline', width: 140}
            ],
            timeAxis: {start: startDate, end: lateEnd, pxPerMinute: 0.1, timeZone: 'America/Los_Angeles'}
        });

        try {
            gantt.timelineColumn.locale = 'en-US';

            const task           = gantt.store.get('task'),
                  endColumn      = gantt.columns.get('endDate'),
                  deadlineColumn = gantt.columns.get('deadlineDate'),
                  rendererData   = {gridContainer: gantt, record: task, value: task.deadlineDate},
                  onTimeMarker   = track(gantt, task).cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));

            expect(endColumn.cellRenderer(rendererData)).toBe(label);
            expect(deadlineColumn.cellRenderer(rendererData).text).toBe(label);

            task.set({endDate: new Date(lateEnd)});

            expect(deadlineColumn.cellRenderer(rendererData).text).toBe(`Overdue · ${label}`);
            expect(onTimeMarker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(new Date(midnight))}px`)
        } finally {
            gantt.destroy()
        }
    })
}

test('deadline column formats on the axis wall clock (day vs timed) and returns null without a valid date', () => {
    const gantt = createGantt([
        {id: 'tokyoDay',   isLeaf: true, deadlineDate: '2026-11-09T15:00:00.000Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'tokyoTimed', isLeaf: true, deadlineDate: '2026-11-09T18:00:00.000Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'none',       isLeaf: true, startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'}
    ], {
        taskColumns: [{type: 'deadline', text: 'Deadline', width: 140}],
        timeAxis   : {start: '2026-11-09T00:00Z', end: '2026-11-12T00:00Z', pxPerMinute: 0.1, timeZone: 'Asia/Tokyo'}
    });

    try {
        gantt.timelineColumn.locale = 'en-US';

        const column     = gantt.columns.get('deadlineDate'),
              tokyoDay   = gantt.store.get('tokyoDay'),
              tokyoTimed = gantt.store.get('tokyoTimed'),
              none       = gantt.store.get('none');

        expect(column.cellRenderer({gridContainer: gantt, record: tokyoDay,   value: tokyoDay.deadlineDate}).text).toBe('Nov 10');
        expect(column.cellRenderer({gridContainer: gantt, record: tokyoTimed, value: tokyoTimed.deadlineDate}).text).toBe('Nov 10, 03:00');
        expect(column.cellRenderer({gridContainer: gantt, record: none,       value: none.deadlineDate})).toBeNull();
        expect(column.cellRenderer({gridContainer: gantt, record: none,       value: ''})).toBeNull();
        expect(column.cellRenderer({gridContainer: gantt, record: none,       value: 'not-a-date'})).toBeNull()
    } finally {
        gantt.destroy()
    }
});
