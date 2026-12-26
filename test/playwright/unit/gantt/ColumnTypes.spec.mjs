/**
 * @file test/playwright/unit/gantt/ColumnTypes.spec.mjs
 * @summary Pins the Gantt's own column types (`startdate`, `enddate`, `milestone`, `note`, `wbs`, `sequence`): each
 * resolves from a task column's `type` and renders its cell; WBS codes and sequence numbers follow the tree's
 * structure, not the rows on screen; and the dates read on the axis clock as the bar's label does.
 *
 * @see Neo.gantt.Container#columnTypes
 */
import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import * as ganttColumn from '../../../../src/gantt/column/_export.mjs';
import GanttContainer   from '../../../../src/gantt/Container.mjs';
import GridContainer    from '../../../../src/grid/Container.mjs';
import TaskStore        from '../../../../src/gantt/TaskStore.mjs';

const appName = 'GanttColumnTypesTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

test.describe('Neo.gantt.Container column types', () => {
    let gantt;

    const
        // Tokyo is nine hours ahead of UTC with no daylight saving: its midnight is 15:00 on the UTC day before
        tokyoDay = day => `2027-04-${String(day - 1).padStart(2, '0')}T15:00:00.000Z`,
        tasks    = () => [
            {id: 'programme', parentId: null, isLeaf: false, collapsed: false, title: 'Programme', startDate: tokyoDay(26), endDate: tokyoDay(30)},
            {id: 'shortlist', parentId: 'programme', isLeaf: true, title: 'Shortlist', description: 'Five names, two reserves', startDate: tokyoDay(26), endDate: tokyoDay(29)},
            {id: 'book', parentId: 'programme', isLeaf: false, collapsed: false, title: 'Book', startDate: tokyoDay(27), endDate: tokyoDay(30)},
            {id: 'contracts', parentId: 'book', isLeaf: true, title: 'Contracts', startDate: tokyoDay(27), endDate: tokyoDay(30)},
            {id: 'signed', parentId: 'programme', isLeaf: true, title: 'Signed', milestone: true, startDate: tokyoDay(30), endDate: tokyoDay(30)},
            {id: 'site', parentId: null, isLeaf: false, collapsed: false, title: 'Site', startDate: tokyoDay(26), endDate: tokyoDay(30)},
            {id: 'survey', parentId: 'site', isLeaf: true, title: 'Survey', startDate: '2027-04-26T00:30:00.000Z', endDate: '2027-04-26T08:00:00.000Z'},
            {id: 'permits', parentId: 'site', isLeaf: true, title: 'Permits', startDate: tokyoDay(27), endDate: tokyoDay(30)}
        ],
        create   = () => {
            gantt = Neo.create(GanttContainer, {
                appName,
                store      : Neo.create(TaskStore, {data: tasks()}),
                taskColumns: [
                    {type: 'wbs',       text: 'WBS'},
                    {type: 'sequence',  text: '#'},
                    {type: 'tree',      dataField: 'title', text: 'Task', width: 200, locked: 'start'},
                    {type: 'startdate', text: 'Start'},
                    {type: 'enddate',   text: 'Finish'},
                    {type: 'milestone', text: 'Milestone'},
                    {type: 'note',      text: 'Note'}
                ],
                timeAxis   : {start: '2027-04-25', end: '2027-05-03', timeZone: 'Asia/Tokyo', tickUnit: 'day'}
            });
            gantt.timelineColumn.locale = 'en-US';
            return gantt
        },
        // Renders one cell the way Neo.grid.Row does: through the column's resolved renderer and scope
        cell     = (dataField, id) => {
            const
                column = gantt.columns.get(dataField),
                record = gantt.store.get(id);

            return column.renderer.call(column.rendererScope || gantt, {
                column, dataField, gridContainer: gantt, record, store: gantt.store, value: record.get(dataField) ?? ''
            })
        },
        column   = (dataField, ids) => ids.map(id => cell(dataField, id)),
        all      = ['programme', 'shortlist', 'book', 'contracts', 'signed', 'site', 'survey', 'permits'];

    test.afterEach(() => {
        const store = gantt?.store, axis = gantt?.timeAxis;

        gantt?.destroy();
        store?.isDestroyed === false && store.destroy();
        axis?.isDestroyed  === false && axis.destroy();
        gantt = null
    });

    test('the Gantt adds its six types to the grid types, and the grid itself does not know them', () => {
        expect(GanttContainer.columnTypes).toMatchObject(GridContainer.columnTypes);
        expect(GanttContainer.columnTypes).toMatchObject({
            enddate  : ganttColumn.EndDate,
            milestone: ganttColumn.Milestone,
            note     : ganttColumn.Note,
            sequence : ganttColumn.Sequence,
            startdate: ganttColumn.StartDate,
            wbs      : ganttColumn.Wbs
        });
        expect(GridContainer.columnTypes.wbs).toBeUndefined()
    });

    test('each type resolves from taskColumns under its default field (AC-1)', () => {
        create();

        const byField = Object.fromEntries(gantt.columns.items.map(item => [item.dataField, item.className]));

        expect(byField).toMatchObject({
            description: 'Neo.gantt.column.Note',
            endDate    : 'Neo.gantt.column.EndDate',
            milestone  : 'Neo.gantt.column.Milestone',
            sequence   : 'Neo.gantt.column.Sequence',
            startDate  : 'Neo.gantt.column.StartDate',
            wbs        : 'Neo.gantt.column.Wbs'
        })
    });

    test('the WBS cell is the outline code and the sequence cell the depth-first position (AC-1)', () => {
        create();

        expect(column('wbs', all)).toEqual(['1', '1.1', '1.2', '1.2.1', '1.3', '2', '2.1', '2.2']);
        expect(column('sequence', all)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    });

    test('the milestone cell checks a milestone only, and the note cell shows the description (AC-1)', () => {
        create();

        expect(cell('milestone', 'signed')).toEqual({
            tag: 'i', cls: ['neo-gantt-milestone-check', 'fa-solid', 'fa-check'], role: 'img', 'aria-label': 'Milestone'
        });
        expect(cell('milestone', 'shortlist')).toBeNull();
        expect(gantt.columns.get('milestone').cellAlign).toBe('center');

        expect(cell('description', 'shortlist')).toEqual({text: 'Five names, two reserves'});
        expect(cell('description', 'survey')).toBeNull()
    });

    test('collapsing a parent keeps every WBS code and sequence number (AC-2)', () => {
        create();

        gantt.store.collapse('programme');

        expect(gantt.store.indexOf('shortlist')).toBe(-1);
        expect(column('wbs', ['programme', 'site', 'survey', 'permits'])).toEqual(['1', '2', '2.1', '2.2']);
        expect(column('sequence', ['programme', 'site', 'survey', 'permits'])).toEqual([1, 6, 7, 8]);

        // A task under the collapsed parent keeps its numbers too
        expect(cell('wbs', 'contracts')).toBe('1.2.1');
        expect(cell('sequence', 'contracts')).toBe(4)
    });

    test('indenting, outdenting and deleting a task renumber the tasks after it (AC-2)', () => {
        create();

        expect(gantt.indentTask('permits').status).toBe('committed');
        expect(column('wbs', ['site', 'survey', 'permits'])).toEqual(['2', '2.1', '2.1.1']);

        expect(gantt.outdentTask('book').status).toBe('committed');
        expect(column('wbs', all)).toEqual(['1', '1.1', '2', '2.1', '1.2', '3', '3.1', '3.1.1']);
        // Book leaves after its old siblings: Signed now precedes it in the walk
        expect(column('sequence', ['signed', 'book', 'contracts', 'site'])).toEqual([3, 4, 5, 6]);

        expect(gantt.deleteTask('shortlist').status).toBe('committed');
        expect(column('wbs', ['programme', 'signed', 'book', 'site'])).toEqual(['1', '1.1', '2', '3']);
        expect(column('sequence', ['programme', 'signed', 'book', 'contracts', 'site', 'survey', 'permits'])).toEqual([1, 2, 3, 4, 5, 6, 7])
    });

    test('start and finish read on the axis clock, as the bar label does, in a zone other than UTC (AC-3)', () => {
        create();

        const
            timeline = gantt.timelineColumn,
            label    = id => {
                const record = gantt.store.get(id);
                // Intl puts thin spaces around a range's dash
                return timeline.formatBarDates(new Date(record.startDate), new Date(record.endDate)).replace(/\s/g, ' ')
            };

        // Tokyo days: the exclusive end at midnight on 29 April names the 28th, the bar's last day
        expect(label('shortlist')).toBe('Apr 26 – 28');
        expect(cell('startDate', 'shortlist')).toBe('Apr 26');
        expect(cell('endDate', 'shortlist')).toBe('Apr 28');

        // A milestone has no length: both cells and the label name its one day
        expect(label('signed')).toBe('Apr 30');
        expect(cell('startDate', 'signed')).toBe('Apr 30');
        expect(cell('endDate', 'signed')).toBe('Apr 30');

        // A task off midnight shows hours and minutes on the Tokyo clock: 09:30 to 17:00
        expect(label('survey')).toBe('Apr 26, 09:30 – 17:00');
        expect(cell('startDate', 'survey')).toBe('Apr 26, 09:30');
        expect(cell('endDate', 'survey')).toBe('Apr 26, 17:00')
    });

    test('a date column takes its own locale over the chart\'s, and an unscheduled task gets an empty cell', () => {
        create();

        gantt.columns.get('startDate').locale = 'en-GB';
        expect(cell('startDate', 'shortlist')).toBe('26 Apr');
        expect(cell('endDate', 'shortlist')).toBe('Apr 28');

        gantt.store.get('permits').set({startDate: null, endDate: null});
        expect(cell('startDate', 'permits')).toBeNull();
        expect(cell('endDate', 'permits')).toBeNull()
    });

    test('an unparseable date leaves its cell empty, and a missing other edge keeps the day format', () => {
        create();

        const
            start = gantt.columns.get('startDate'),
            end   = gantt.columns.get('endDate'),
            // Plain rows, as Turbo Mode hands them to a column, carry the values unconverted
            format = (column, startDate, endDate) => column.formatTaskDate({startDate, endDate}, gantt);

        // An invalid value on the shown edge renders nothing instead of throwing a RangeError
        expect(format(start, 'invalid', tokyoDay(29))).toBeNull();
        expect(format(start, new Date(NaN), tokyoDay(29))).toBeNull();
        expect(format(end, tokyoDay(26), 'invalid')).toBeNull();

        // A cleared or invalid other edge reads as the shown one: a Tokyo midnight stays a day, not `00:00`
        expect(format(start, tokyoDay(26), '')).toBe('Apr 26');
        expect(format(start, tokyoDay(26), 'invalid')).toBe('Apr 26');
        expect(format(end, '', tokyoDay(29))).toBe('Apr 29');
        expect(format(end, null, tokyoDay(29))).toBe('Apr 29')
    });

    test('WBS and sequence cells stay empty for a task the store does not hold', () => {
        create();

        const stray = {id: 'stray', parentId: null};

        expect(gantt.columns.get('wbs').getWbsCode(stray, gantt.store)).toBeNull();
        expect(gantt.columns.get('sequence').getSequence(stray, gantt.store)).toBeNull();
        expect(gantt.columns.get('wbs').getWbsCode(gantt.store.get('survey'), null)).toBeNull();
        expect(gantt.columns.get('sequence').getSequence(gantt.store.get('survey'), null)).toBeNull()
    });
});
