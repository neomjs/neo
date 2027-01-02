import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import AssignmentStore from '../../../../src/gantt/AssignmentStore.mjs';
import Controller      from '../../../../src/controller/Component.mjs';
import DateField       from '../../../../src/form/field/Date.mjs';
import Gantt           from '../../../../src/gantt/Container.mjs';
import Scheduler       from '../../../../src/scheduler/Container.mjs';

const appName = 'EventRefusalsUnitTest';
setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

const timeAxis = {start: '2026-11-09T00:00Z', end: '2026-11-09T12:00Z', tickUnit: 'hour', tickStep: 1, pxPerMinute: 1, snapMinutes: 15, timeZone: 'UTC'};

/** @summary A scheduler with two rooms and two bookings, one from 1 to 2 in A, one from 3 to 4 in B. */
function createScheduler(config={}) {
    const scheduler = Neo.create(Scheduler, {
        appName,
        editable  : true,
        eventStore: {data: [
            {id: 'quartet', resourceId: 'a', title: 'Quartet', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'},
            {id: 'choir',   resourceId: 'b', title: 'Choir',   startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'}
        ]},
        store        : {data: [{id: 'a', name: 'Room A'}, {id: 'b', name: 'Room B'}]},
        timeAxis,
        viewportWidth: 400,
        ...config
    });

    return mount(scheduler)
}

/** @summary A chart with two tasks, the second after the first, and two people. */
function createGantt(config={}) {
    return mount(Neo.create(Gantt, {
        appName,
        assignmentStore: {module: AssignmentStore, data: [{id: 1, taskId: 'quartet', resourceId: 'anna', units: 100}]},
        cellEditing    : true,
        dependencyStore: {data: [{id: 'd', fromId: 'quartet', toId: 'choir', type: 'FS'}]},
        editable       : true,
        resourceStore  : {data: [{id: 'anna', name: 'Anna'}, {id: 'ben', name: 'Ben'}]},
        store          : {data: [
            {id: 'quartet', parentId: null, isLeaf: true, title: 'Quartet', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'},
            {id: 'choir',   parentId: null, isLeaf: true, title: 'Choir',   startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'}
        ]},
        taskColumns  : [
            {dataField: 'title',     text: 'Task',  editable: true},
            {dataField: 'startDate', text: 'Start', editable: true, editor: {module: DateField}}
        ],
        timeAxis,
        viewportWidth: 400,
        ...config
    }))
}

function mount(view) {
    view.view.availableHeight = 200;
    view.body.containerWidth  = 600;
    view.timelineColumn.refreshMountedRows();
    return view
}

/** @summary Collects what the events say. */
function listen(view) {
    const seen = {changed: [], refused: [], results: []};
    view.on({
        eventChange   : data => seen.changed.push(data),
        eventRefused  : data => seen.refused.push(data),
        scheduleResult: data => seen.results.push(data),
        taskChange    : data => seen.changed.push(data)
    });
    return seen
}

const bar = (view, index=0) => view.body.items[index].vdom.cn[0].cn[0].cn[0].cn[0];

const snapshot = view => view.getTimelineRecordStore().items.map(({id, resourceId, startDate, endDate, title, percentDone}) =>
    [id, resourceId, +startDate, +endDate, title, percentDone]);

/** @summary Every way a person, code or an agent changes a booking. */
const ways = {
    async drag(view) {
        const node = bar(view), row = view.body.items[0], zone = view.ensureEventDragZone();
        await view.onBarDragStart({axisOffset: 70, path: [node, {id: `${row.id}__track`, cls: ['neo-timeline-track'], rect: {left: 200}}]});
        zone.onDragMove({axisOffset: 160, path: [node], targetPath: []});
        zone.onDragEnd({path: [node]})
    },
    async resize(view) {
        const node = bar(view), row = view.body.items[0], zone = view.ensureEventDragZone();
        await view.onBarDragStart({axisOffset: 120, path: [
            {id: `${node.id}__resize-end`, cls: ['neo-timeline-bar-handle', 'neo-resizable', 'neo-resizable-end']}, node,
            {id: `${row.id}__track`, cls: ['neo-timeline-track'], rect: {left: 200}}
        ]});
        zone.onDragMove({axisOffset: 180, path: [node]});
        zone.onDragEnd({path: [node]})
    },
    async keyboard(view) {
        await view.onBarKeyDown({ctrlKey: true, key: 'ArrowRight', path: [bar(view)]})
    },
    // What the "Shorten" command of the keyboard edit menu runs
    async menu(view) {
        view.applyBarKeyStep({eventId: 'quartet', isRtl: false, key: 'ArrowLeft', shiftKey: true})
    },
    async editor(view) {
        const editor = view.openEventEditor('quartet');
        editor.setFieldValue('startDate', '2026-11-09T01:30');
        editor.save();
        return editor
    },
    async code(view) {
        return (view.moveTask || view.moveEvent).call(view, 'quartet', {startDate: '2026-11-09T05:00Z', endDate: '2026-11-09T06:00Z'})
    }
};

test.describe('Neo.scheduler.EventRefusals', () => {
    let view;

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: () => Promise.resolve({}), setDragProxyElement: () => Promise.resolve()};
        for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
            if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
        }
    });

    test.afterEach(() => {
        view?.destroy();
        view = null
    });

    for (const [name, create] of Object.entries({Gantt: createGantt, Scheduler: createScheduler})) {
        for (const [way, run] of Object.entries(ways)) {
            test(`${name}: a refused ${way} changes nothing and says why, once`, async () => {
                const asked = [];
                view = create({eventValidator: edit => {asked.push(edit); return 'The room is taken'}});
                const seen = listen(view), before = snapshot(view);

                const result = await run(view);

                expect(asked).toHaveLength(1);
                expect(asked[0].record.id).toBe('quartet');
                expect(asked[0].startDate).toBeInstanceOf(Date);
                expect(snapshot(view)).toEqual(before);
                expect(seen.changed).toEqual([]);
                expect(seen.refused).toHaveLength(1);
                expect(seen.refused[0]).toMatchObject({action: asked[0].action, changeSource: asked[0].changeSource, message: 'The room is taken'});
                expect(view.liveRegion.text).toBe('The room is taken');

                if (way === 'editor') {
                    expect(result.hidden).toBe(false);
                    expect([result.getField('startDate'), result.getField('startDate__time')].map(field => field.error)).toContain('The room is taken')
                }
                if (way === 'code') {
                    expect(result).toEqual({message: 'The room is taken', status: 'refused'})
                }
            });

            test(`${name}: an allowed ${way} gets the same edit before and after the write`, async () => {
                const asked = [];
                view = create({eventValidator: edit => {asked.push({...edit}); return true}});
                const seen = listen(view), before = snapshot(view);

                await run(view);

                expect(asked).toHaveLength(1);
                expect(snapshot(view)).not.toEqual(before);
                expect(seen.refused).toEqual([]);
                expect(seen.changed).toHaveLength(1);

                for (const key of ['action', 'changeSource', 'previous', 'record', 'resizeEdge', 'updates']) {
                    expect(seen.changed[0][key], key).toEqual(asked[0][key])
                }
                expect(+seen.changed[0].startDate).toBe(+asked[0].startDate);
                expect(+seen.changed[0].endDate).toBe(+asked[0].endDate)
            })
        }

        test(`${name}: nothing to change, nothing to ask`, () => {
            let asked = 0;
            view = create({eventValidator: () => {asked++; return false}});
            view.moveEvent('quartet', {startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'});
            expect(asked).toBe(0)
        });

        test(`${name}: false gives a default message, a method name finds the controller`, () => {
            class RuleController extends Controller {
                static config = {className: `Test.${name}RuleController`}
                check({record}) {return record.id !== 'quartet'}
            }
            view = create({controller: Neo.setupClass(RuleController), eventValidator: 'check'});
            const seen = listen(view);
            view.moveEvent('quartet', {title: 'Trio'});
            view.moveEvent('choir',   {title: 'Large choir'});
            expect(seen.refused.map(({message}) => message)).toEqual(['Quartet cannot be changed']);
            expect(snapshot(view).map(row => row[4])).toEqual(['Quartet', 'Large choir'])
        })
    }

    test('the same key pressed twice is refused twice, and both are said', async () => {
        view = createScheduler({eventValidator: () => 'The room is taken'});

        await ways.keyboard(view);
        const first = view.liveRegion.text;
        await ways.keyboard(view);

        // A screen reader only reads a live region whose text changed
        expect(view.liveRegion.text).not.toBe(first);
        expect(view.liveRegion.text.trim()).toBe(first)
    });

    test.describe('a cell of the Gantt', () => {
        for (const [dataField, draft] of [['title', 'Trio'], ['startDate', '2026-11-08']]) {
            test(`a refused ${dataField} keeps its editor open with the draft and the reason`, async () => {
                view = createGantt({eventValidator: () => 'Only the lead plans'});
                await view.cellEditingReady;

                const before = snapshot(view), plugin = view.getPlugin('grid-cell-editing'), seen = listen(view);

                plugin.startEdit(view.store.get('quartet'), dataField, true);
                const {editor} = plugin.session;
                editor.value = draft;

                expect(plugin.completeEdit()).toBe(false);
                expect(plugin.session?.editor).toBe(editor);
                expect(editor.value).toBe(draft);
                expect(editor.error).toBe('Only the lead plans');
                expect(snapshot(view)).toEqual(before);
                expect(seen.changed).toEqual([]);
                expect(seen.refused).toHaveLength(1);
                expect(seen.refused[0]).toMatchObject({changeSource: 'editor', message: 'Only the lead plans'})
            })
        }

        test('an allowed title is asked about and written', async () => {
            const asked = [];
            view = createGantt({eventValidator: edit => {asked.push(edit)}});
            await view.cellEditingReady;

            const plugin = view.getPlugin('grid-cell-editing');
            plugin.startEdit(view.store.get('quartet'), 'title', true);
            plugin.session.editor.value = 'Trio';

            expect(plugin.completeEdit()).toBe(true);
            expect(asked).toHaveLength(1);
            expect(asked[0]).toMatchObject({previous: {title: 'Quartet'}, updates: {title: 'Trio'}});
            expect(view.store.get('quartet').title).toBe('Trio')
        })
    });

    test('Gantt: the app refuses to turn a task into a milestone', () => {
        view = createGantt({eventValidator: ({action}) => action !== 'milestone' || 'The quartet plays for an hour'});
        const seen = listen(view);

        expect(view.convertTaskToMilestone({taskIdOrRecord: 'quartet'})).toEqual({message: 'The quartet plays for an hour', status: 'refused'});
        expect(view.store.get('quartet').milestone).toBeFalsy();
        expect(seen.refused).toHaveLength(1);
        expect(seen.refused[0].action).toBe('milestone')
    });

    test('Gantt: a phase that takes its dates from its tasks says so like the app does, and the app is not asked', () => {
        let asked = 0;
        view = createGantt({
            dependencyStore: null,
            eventValidator : () => {asked++},
            store          : {rollupParents: true, data: [
                {id: 'concert', parentId: null,      isLeaf: false, expanded: true, title: 'Concert', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'},
                {id: 'quartet', parentId: 'concert', isLeaf: true,                  title: 'Quartet', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}
            ]}
        });
        const seen = listen(view);

        expect(view.moveEvent('concert', {startDate: '2026-11-09T05:00Z', endDate: '2026-11-09T06:00Z'})).toBeNull();
        expect(asked).toBe(0);
        expect(seen.refused.map(({message}) => message)).toEqual([view.labels.refusedDerivedPhase]);
        expect(seen.results.map(({result}) => result.status)).toEqual(['refused'])
    })
});
