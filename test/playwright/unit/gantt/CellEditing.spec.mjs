import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DateField        from '../../../../src/form/field/Date.mjs';
import Gantt            from '../../../../src/gantt/Container.mjs';
import GanttCellEditing from '../../../../src/gantt/plugin/CellEditing.mjs';

const appName = 'GanttCellEditingTest';
setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

/**
 * A phase with two tasks, the second following the first, and a third that starts with the first. Start, end and
 * title cells are editable.
 * @param {Object} [storeConfig={}]
 * @param {Object|null} [startEditor] The Start column's editor; null leaves it the grid's text editor
 * @returns {Neo.gantt.Container}
 */
function createGantt(storeConfig={}, startEditor={module: DateField}) {
    return Neo.create(Gantt, {
        appName,
        barDraggable: false,
        cellEditing : true,
        editable    : true,
        store       : {...storeConfig, data: [
            {id: 'phase', title: 'Build', isLeaf: false, parentId: null, collapsed: false, startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-12T00:00:00Z'},
            {id: 'frame', title: 'Frame the walls', isLeaf: true, parentId: 'phase', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-11T00:00:00Z'},
            {id: 'roof',  title: 'Raise the roof',  isLeaf: true, parentId: 'phase', startDate: '2026-11-11T00:00:00Z', endDate: '2026-11-12T00:00:00Z'},
            {id: 'wire',  title: 'Run the wiring',  isLeaf: true, parentId: 'phase', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-10T00:00:00Z'}
        ]},
        dependencyStore: {data: [
            {id: 'frame-roof', fromId: 'frame', toId: 'roof', type: 'FS'},
            {id: 'frame-wire', fromId: 'frame', toId: 'wire', type: 'SS'}
        ]},
        taskColumns    : [
            {dataField: 'title',     text: 'Task',   editable: true},
            {dataField: 'startDate', text: 'Start',  editable: true, editor: startEditor},
            {dataField: 'endDate',   text: 'Finish', editable: true, editor: {module: DateField}}
        ],
        timeAxis: {start: '2026-11-01', end: '2026-12-01', timeZone: 'UTC', tickUnit: 'day', snapMinutes: 1440}
    })
}

/**
 * Opens a cell's editor, types a value into it and presses Enter.
 * @param {Neo.gantt.Container} gantt
 * @param {String}              id
 * @param {String}              dataField
 * @param {String}              value
 * @returns {Promise<{committed: Boolean, editor: Neo.form.field.Base, plugin: Neo.gantt.plugin.CellEditing}>}
 */
async function editCell(gantt, id, dataField, value) {
    await gantt.cellEditingReady;

    const plugin = gantt.getPlugin('grid-cell-editing');

    expect(plugin.startEdit(gantt.store.get(id), dataField, true)).toBe(true);

    const {editor} = plugin.session;

    editor.value = value;

    return {committed: plugin.completeEdit(), editor, plugin}
}

const iso = (gantt, id, field) => gantt.store.get(id)[field].toISOString();

test.describe('Neo.gantt.plugin.CellEditing', () => {
    let domAccess, originalRegKeys, originalUnregKeys;

    // The task editor is a modal dialog, and several tests spy on Tab key claims: restore both between tests.
    test.beforeEach(() => {
        domAccess         = Neo.main?.DomAccess;
        originalRegKeys   = Neo.main.DomEvents.registerPreventDefaultKeys;
        originalUnregKeys = Neo.main.DomEvents.unregisterPreventDefaultKeys;

        Neo.ns('Neo.main', true).DomAccess = {
            ...domAccess,
            selectNode() {},
            syncModalMask() {},
            trapFocus() {}
        }
    });

    test.afterEach(() => {
        Neo.main.DomAccess                              = domAccess;
        Neo.main.DomEvents.registerPreventDefaultKeys   = originalRegKeys;
        Neo.main.DomEvents.unregisterPreventDefaultKeys = originalUnregKeys
    });

    test('a Gantt with cellEditing loads the Gantt plugin under the grid ntype', async () => {
        const gantt = createGantt();

        try {
            await gantt.cellEditingReady;

            const plugin = gantt.getPlugin('grid-cell-editing');

            expect(plugin).toBeInstanceOf(GanttCellEditing);
            expect(plugin.ntype).toBe('plugin-grid-cell-editing')
        } finally {
            gantt.destroy()
        }
    });

    test('AC-1: a start edit in a cell cascades like the same edit in the task editor', async () => {
        const viaCell = createGantt(), viaEditor = createGantt();

        try {
            const {committed, plugin} = await editCell(viaCell, 'frame', 'startDate', '2026-11-10');

            expect(committed, 'the edit closes').toBe(true);
            expect(plugin.session).toBeNull();

            const editor = viaEditor.openTaskEditor('frame');

            editor.setFieldValue('startDate', '2026-11-10T00:00');
            expect(editor.save()).toBeTruthy();

            expect(iso(viaCell, 'frame', 'startDate')).toBe('2026-11-10T00:00:00.000Z');

            for (const id of ['frame', 'roof', 'wire']) {
                for (const field of ['startDate', 'endDate']) {
                    expect(iso(viaCell, id, field), `${id} ${field}`).toBe(iso(viaEditor, id, field))
                }
            }

            // The start-to-start successor moved: the cell edit cascaded rather than writing the start alone
            expect(iso(viaCell, 'wire', 'startDate')).toBe('2026-11-10T00:00:00.000Z')
        } finally {
            viaCell.destroy();
            viaEditor.destroy()
        }
    });

    test('a cell edit fires taskChange with the cascaded successor', async () => {
        const gantt = createGantt(), changes = [];

        try {
            gantt.on('taskChange', change => changes.push(change));

            await editCell(gantt, 'frame', 'endDate', '2026-11-13');

            expect(changes).toHaveLength(1);
            expect(changes[0].changeSource).toBe('editor');
            expect(changes[0].cascaded.map(entry => entry.record.id)).toContain('roof');
            expect(iso(gantt, 'roof', 'startDate')).toBe('2026-11-13T00:00:00.000Z')
        } finally {
            gantt.destroy()
        }
    });

    test('AC-2: a refused cell edit keeps the editor open with its draft and the refusal; Escape restores the old value', async () => {
        const gantt = createGantt({rollupParents: true}), tabClaims = [];

        try {
            await gantt.cellEditingReady;

            const {selectionModel} = gantt.view,
                  {un}             = selectionModel;

            Neo.main.DomEvents.registerPreventDefaultKeys   = () => tabClaims.push('register');
            Neo.main.DomEvents.unregisterPreventDefaultKeys = () => tabClaims.push('unregister');
            selectionModel.un = (...args) => {tabClaims.push('selection un'); return un.apply(selectionModel, args)};

            const {committed, editor, plugin} = await editCell(gantt, 'phase', 'startDate', '2026-11-05');

            selectionModel.un = un;

            // The session stays open through the refused write: the View's Tab and selection stay the edit's
            expect(tabClaims).toEqual(['register']);
            expect(committed, 'the edit stays open').toBe(false);
            expect(plugin.session?.editor).toBe(editor);
            expect(editor.isDestroyed).toBeFalsy();
            expect(editor.value, 'the draft').toBe('2026-11-05');
            expect(editor.error).toBe(gantt.labels.refusedDerivedPhase);
            expect(iso(gantt, 'phase', 'startDate')).toBe('2026-11-09T00:00:00.000Z');

            plugin.onEscapeKey();

            expect(plugin.session).toBeNull();
            expect(editor.isDestroyed).toBe(true);
            expect(iso(gantt, 'phase', 'startDate'), 'the old value').toBe('2026-11-09T00:00:00.000Z');

            // The next edit of the cell starts from the record's value, not the refused draft
            plugin.startEdit(gantt.store.get('phase'), 'startDate', true);
            expect(plugin.session.editor.value).not.toBe('2026-11-05');
            plugin.cancelEdit()
        } finally {
            gantt.destroy()
        }
    });

    test('a text-backed date cell closes on its unchanged date, and keeps a cleared one open', async () => {
        const gantt = createGantt({}, null);

        try {
            const unchanged = await editCell(gantt, 'frame', 'startDate', '2026-11-09');

            expect(unchanged.committed, 'the unchanged date closes').toBe(true);
            expect(unchanged.plugin.session).toBeNull();
            expect(iso(gantt, 'frame', 'startDate')).toBe('2026-11-09T00:00:00.000Z');

            const cleared = await editCell(gantt, 'frame', 'startDate', '');

            expect(cleared.committed, 'a cleared date stays open').toBe(false);
            expect(cleared.editor.error).toBe('The edit could not be saved.');
            expect(iso(gantt, 'frame', 'startDate')).toBe('2026-11-09T00:00:00.000Z');
            cleared.plugin.cancelEdit()
        } finally {
            gantt.destroy()
        }
    });

    test('a changed start the chart cannot schedule, against an invalid finish, stays open with the message', async () => {
        const gantt = createGantt();

        try {
            gantt.store.get('frame').set({endDate: 'not a date'});

            const {committed, editor, plugin} = await editCell(gantt, 'frame', 'startDate', '2026-11-10');

            expect(committed).toBe(false);
            expect(plugin.session?.editor).toBe(editor);
            expect(editor.value, 'the draft').toBe('2026-11-10');
            expect(editor.error).toBe('The edit could not be saved.');
            expect(iso(gantt, 'frame', 'startDate')).toBe('2026-11-09T00:00:00.000Z');
            plugin.cancelEdit();

            // A task with no start: the epoch draft is not its unchanged start
            gantt.store.get('roof').set({startDate: null, endDate: 'not a date'});

            const epoch = await editCell(gantt, 'roof', 'startDate', '1970-01-01');

            expect(epoch.committed).toBe(false);
            expect(epoch.plugin.session?.editor).toBe(epoch.editor);
            expect(epoch.editor.value, 'the draft').toBe('1970-01-01');
            expect(epoch.editor.error).toBe('The edit could not be saved.');
            expect(gantt.store.get('roof').startDate ?? null, 'the start stays unset').toBeNull();
            epoch.plugin.cancelEdit()
        } finally {
            gantt.destroy()
        }
    });

    for (const [name, field, listen] of [
        ['a store recordChange listener during a title write', 'title',   gantt => gantt.store],
        ['a taskChange listener during a date write',          'endDate', gantt => gantt]
    ]) {
        test(`${name} that starts the next edit keeps that edit open`, async () => {
            const gantt = createGantt(), tabClaims = [];

            try {
                await gantt.cellEditingReady;

                const plugin = gantt.getPlugin('grid-cell-editing'),
                      target = listen(gantt);

                target.on(field === 'title' ? 'recordChange' : 'taskChange', function next() {
                    target.un(field === 'title' ? 'recordChange' : 'taskChange', next);
                    plugin.startEdit(gantt.store.get('roof'), 'title', true)
                });

                Neo.main.DomEvents.registerPreventDefaultKeys   = () => tabClaims.push('register');
                Neo.main.DomEvents.unregisterPreventDefaultKeys = () => tabClaims.push('unregister');

                const {committed, editor} = await editCell(gantt, 'frame', field, field === 'title' ? 'Frame the outer walls' : '2026-11-13');

                expect(committed).toBe(true);
                expect(editor.isDestroyed, 'the committed editor').toBe(true);
                expect(plugin.session?.recordId).toBe(gantt.view.getRecordId(gantt.store.get('roof')));
                expect(plugin.session.dataField).toBe('title');
                expect(plugin.session.editor.isDestroyed).toBeFalsy();
                // The open edit holds the View's Tab: a title write ends its session before the write, as a plain grid
                // does, so the next edit claims it again; a date write keeps the claim throughout
                expect(tabClaims).toEqual(field === 'title' ? ['register', 'unregister', 'register'] : ['register']);
                plugin.cancelEdit()
            } finally {
                gantt.destroy()
            }
        })
    }

    test('AC-3: a title edit writes the record directly', async () => {
        const gantt = createGantt(), calls = [];

        try {
            const commit = gantt.commitTimelineEdit;

            gantt.commitTimelineEdit = (...args) => {
                calls.push(args);
                return commit.apply(gantt, args)
            };

            const {committed} = await editCell(gantt, 'frame', 'title', 'Frame the outer walls');

            expect(committed).toBe(true);
            expect(gantt.store.get('frame').title).toBe('Frame the outer walls');
            expect(calls, 'the title skips the Gantt writer').toHaveLength(0);
            expect(iso(gantt, 'roof', 'startDate')).toBe('2026-11-11T00:00:00.000Z')
        } finally {
            gantt.destroy()
        }
    })
});
