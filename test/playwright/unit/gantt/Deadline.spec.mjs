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
        timeAxis       : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 0.1},
        ...config
    })
}

function track(gantt, record) {
    return gantt.timelineColumn.cellRenderer({record, row: {id: `row-${record.id}`}, gridContainer: gantt}).cn[0]
}

test('deadlineDate remains nullable and projects a track marker only while it is visible', () => {
    const gantt = createGantt([
        {id: 'none', isLeaf: true, startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'inside', isLeaf: true, deadlineDate: '2026-11-09T08:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'outside', isLeaf: true, deadlineDate: '2026-11-10T02:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'}
    ]);

    try {
        const none = gantt.store.get('none'), inside = gantt.store.get('inside'), outside = gantt.store.get('outside');

        expect(none.deadlineDate).toBeNull();
        expect(inside.deadlineDate).toBeInstanceOf(Date);
        expect(track(gantt, none).cn.some(node => node.cls?.includes('neo-gantt-deadline-marker'))).toBe(false);

        const marker = track(gantt, inside).cn.find(node => node.cls?.includes('neo-gantt-deadline-marker'));
        expect(marker?.style.insetInlineStart).toBe(`${gantt.timeAxis.dateToOffset(inside.deadlineDate)}px`);
        expect(track(gantt, outside).cn.some(node => node.cls?.includes('neo-gantt-deadline-marker'))).toBe(false)
    } finally {
        gantt.destroy()
    }
});

test('a late task is flagged in its bar and deadline column, then clears when it finishes on time', () => {
    const gantt = createGantt([{
        id: 'late', isLeaf: true, deadlineDate: '2026-11-09T06:00Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T08:00Z'
    }], {taskColumns: [{type: 'deadline', text: 'Deadline', width: 120}]});

    try {
        const task = gantt.store.get('late'), column = gantt.columns.get('deadlineDate');

        expect(track(gantt, task).cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).toContain('neo-gantt-bar-late');
        expect(column.constructor.config.type).toBe('deadline');
        expect(column.cellRenderer({record: task, value: task.deadlineDate}).cls).toContain('neo-gantt-deadline-late');

        task.set({endDate: new Date('2026-11-09T06:00Z')});

        expect(track(gantt, task).cn.find(node => node.cls?.includes('neo-timeline-bar')).cls).not.toContain('neo-gantt-bar-late');
        expect(column.cellRenderer({record: task, value: task.deadlineDate}).cls).toBeUndefined()
    } finally {
        gantt.destroy()
    }
});

test('deadline column formats on the axis wall clock and returns null without a valid date', () => {
    const gantt = createGantt([
        {id: 'tokyo', isLeaf: true, deadlineDate: '2026-11-09T18:00:00.000Z', startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'},
        {id: 'none',  isLeaf: true, startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'}
    ], {
        taskColumns: [{type: 'deadline', text: 'Deadline', width: 120}],
        timeAxis   : {start: '2026-11-09T00:00Z', end: '2026-11-11T00:00Z', pxPerMinute: 0.1, timeZone: 'Asia/Tokyo'}
    });

    try {
        gantt.timelineColumn.locale = 'en-US';

        const column = gantt.columns.get('deadlineDate'),
              tokyo  = gantt.store.get('tokyo'),
              none   = gantt.store.get('none');

        expect(column.cellRenderer({gridContainer: gantt, record: tokyo, value: tokyo.deadlineDate}).text).toBe('Nov 10, 2026');
        expect(column.cellRenderer({gridContainer: gantt, record: none,  value: none.deadlineDate})).toBeNull();
        expect(column.cellRenderer({gridContainer: gantt, record: none,  value: ''})).toBeNull();
        expect(column.cellRenderer({gridContainer: gantt, record: none,  value: 'not-a-date'})).toBeNull()
    } finally {
        gantt.destroy()
    }
});
