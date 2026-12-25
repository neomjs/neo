/**
 * @file test/playwright/unit/grid/column/DataFieldChange.spec.mjs
 * @summary Unit tests for runtime `Neo.grid.column.Base#dataField` changes across center, locked, component, and animated columns.
 *
 * Verifies that changing a column's `dataField` at runtime:
 * 1. Resolves the column's owning body via `Neo.grid.column.Base#getBody()` (`bodyStart`, `body`, `bodyEnd`).
 * 2. Re-keys `body.columnPositions` in place and updates `grid.columns` and the header button.
 * 3. Preserves `body.updateCellPositions(newField, newWidth)` on locked bodies without throwing.
 * 4. Migrates pooled `row.components[oldValue]` to `row.components[value]` without leaks or duplicate instantiation.
 * 5. Buffers value-banding sync and cell repaints via `grid.Container#onColumnDataFieldChange()`, so simultaneous
 *    `dataField` + `renderer` updates settle without running the old renderer on the new field type.
 * 6. Lets `Neo.grid.column.AnimatedChange` inherit `getBody()` from `Neo.grid.column.Base`.
 *
 * @see Neo.grid.column.Base
 * @see Neo.grid.column.AnimatedChange
 * @see Neo.grid.column.Component
 */

import {setup} from '../../../setup.mjs';

const appName = 'GridColumnDataFieldChangeTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import AnimatedChange     from '../../../../../src/grid/column/AnimatedChange.mjs';
import ColumnBase         from '../../../../../src/grid/column/Base.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import GridContainer      from '../../../../../src/grid/Container.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VNodeUtil          from '../../../../../src/util/VNode.mjs';

/**
 * Minimal reactive cell widget for verifying pooled component reuse and live repaint on `dataField` change.
 */
class CellWidget extends Component {
    static createdCount = 0

    static config = {
        className: 'Test.Unit.Grid.Column.DataFieldChange.CellWidget',
        ntype    : 'data-field-change-cell-widget',
        label_   : null,
        _vdom    : {cls: ['test-cell-widget'], text: ''}
    }

    construct(config) {
        CellWidget.createdCount++;
        super.construct(config)
    }

    afterSetLabel(value) {
        let me = this;

        me.vdom.text = value ?? '';
        me.update()
    }
}

CellWidget = Neo.setupClass(CellWidget);

/**
 * @param {Neo.grid.Body} body
 * @param {Number}        rowIndex
 * @param {String}        dataField
 * @returns {Object|null}
 */
function findVdomCell(body, rowIndex, dataField) {
    const row = body.items.find(item => item.rowIndex === rowIndex);

    return row?.vdom.cn.find(node => node.data?.field === dataField) || null
}

/**
 * @param {Neo.grid.Body} body
 * @param {Number}        rowIndex
 * @param {String}        dataField
 * @returns {Object|null}
 */
function findVnodeCell(body, rowIndex, dataField) {
    const row = body.items.find(item => item.rowIndex === rowIndex);

    return row?.vnode?.childNodes?.find(node => node.attributes?.['data-field'] === dataField) || null
}

test.describe('Neo.grid.column.Base#afterSetDataField', () => {
    let grid, store;

    /**
     * Creates and mounts a multi-region grid with all active bodies sized and rendered.
     * @param {Object[]} columns
     * @returns {Promise<Neo.grid.Container>}
     */
    async function createMountedGrid(columns) {
        const bandOldValues = ['A', 'A', 'B', 'B', 'B'],
              bandNewValues = ['X', 'Y', 'Y', 'Z', 'Z'],
              names         = ['Alice', 'Bob', 'Cara', 'Dan', 'Eve'],
              data          = Array.from({length: 5}, (_, i) => ({
                  id      : i + 1,
                  bandOld : bandOldValues[i],
                  bandNew : bandNewValues[i],
                  name    : names[i],
                  score   : (i + 1) * 10.5,
                  startOld: `SO-${i}`,
                  startNew: `SN-${i}`,
                  midOld  : `MO-${i}`,
                  midNew  : `MN-${i}`,
                  midTail : `MT-${i}`,
                  endOld  : `EO-${i}`,
                  endNew  : `EN-${i}`,
                  metricA : `MA-${i}`,
                  metricB : `MB-${i}`
              }));

        store = Neo.create(Store, {
            keyProperty: 'id',
            data,
            model      : {
                fields: [
                    {name: 'id',       type: 'Integer'},
                    {name: 'bandOld',  type: 'String'},
                    {name: 'bandNew',  type: 'String'},
                    {name: 'name',     type: 'String'},
                    {name: 'score',    type: 'Number'},
                    {name: 'startOld', type: 'String'},
                    {name: 'startNew', type: 'String'},
                    {name: 'midOld',   type: 'String'},
                    {name: 'midNew',   type: 'String'},
                    {name: 'midTail',  type: 'String'},
                    {name: 'endOld',   type: 'String'},
                    {name: 'endNew',   type: 'String'},
                    {name: 'metricA',  type: 'String'},
                    {name: 'metricB',  type: 'String'}
                ]
            }
        });

        grid = Neo.create(GridContainer, {
            appName,
            columns,
            height   : 300,
            rowHeight: 40,
            store,
            width    : 600
        });

        await grid.initVnode();
        grid.mounted = true;

        const {headerWrapper, view} = grid,
              toolbars              = headerWrapper.getToolbars(),
              bodies                = view.bodies;

        await Promise.all(toolbars.map(toolbar => toolbar.passSizeToBody()));
        bodies.forEach(body => body.set({containerWidth: 600}));
        view.availableHeight = 260;

        await grid.timeout(50);

        return grid
    }

    test.afterEach(async () => {
        if (grid && !grid.isDestroyed) {
            await grid.timeout(20)
        }

        grid?.destroy();
        store?.destroy();
        grid  = null;
        store = null
    });

    test('center column dataField change re-keys body.columnPositions, grid.columns, header button, and immediately repaints cells', async () => {
        await createMountedGrid([
            {dataField: 'id',      text: 'ID',   width: 80},
            {dataField: 'midOld',  text: 'Mid',  width: 120},
            {dataField: 'midTail', text: 'Tail', width: 100}
        ]);

        const {body, columns} = grid,
              col             = columns.get('midOld'),
              button          = grid.getButton('midOld');

        // Baseline: rendered cells show midOld
        expect(findVdomCell(body, 0, 'midOld')?.html).toBe('MO-0');
        expect(findVnodeCell(body, 0, 'midOld')?.innerHTML).toBe('MO-0');

        col.dataField = 'midNew';
        await grid.timeout(50);

        // 1. columnPositions re-keyed in place (order preserved)
        expect(body.columnPositions.get('midOld')).toBeNull();
        expect(body.columnPositions.get('midNew')).toBeTruthy();
        expect(body.columnPositions.items.map(pos => pos.dataField)).toEqual(['id', 'midNew', 'midTail']);

        // 2. grid.columns re-keyed in place
        expect(columns.get('midOld')).toBeNull();
        expect(columns.get('midNew')).toBe(col);
        expect(columns.items.map(item => item.dataField)).toEqual(['id', 'midNew', 'midTail']);

        // 3. Header button updated
        expect(button.dataField).toBe('midNew');
        expect(grid.getButton('midNew')).toBe(button);

        // 4. Rendered cells immediately repainted with new data-field and text across rows
        for (let i = 0; i < 5; i++) {
            expect(findVdomCell(body, i, 'midOld')).toBeNull();
            expect(findVdomCell(body, i, 'midNew')?.html).toBe(`MN-${i}`);
            expect(findVnodeCell(body, i, 'midOld')).toBeNull();
            expect(findVnodeCell(body, i, 'midNew')?.innerHTML).toBe(`MN-${i}`)
        }
    });

    test('locked start and end column dataField changes re-key locked body columnPositions, preserve updateCellPositions, and repaint locked rows', async () => {
        await createMountedGrid([
            {dataField: 'startOld', text: 'Start', width: 100, locked: 'start'},
            {dataField: 'midOld',   text: 'Mid',   width: 150},
            {dataField: 'endOld',   text: 'End',   width: 110, locked: 'end'}
        ]);

        const {bodyEnd, bodyStart, columns} = grid,
              startCol                      = columns.get('startOld'),
              endCol                        = columns.get('endOld'),
              startButton                   = grid.getButton('startOld'),
              endButton                     = grid.getButton('endOld');

        // Baseline: locked bodies render initial fields
        expect(findVdomCell(bodyStart, 0, 'startOld')?.html).toBe('SO-0');
        expect(findVnodeCell(bodyStart, 0, 'startOld')?.innerHTML).toBe('SO-0');
        expect(findVdomCell(bodyEnd, 0, 'endOld')?.html).toBe('EO-0');
        expect(findVnodeCell(bodyEnd, 0, 'endOld')?.innerHTML).toBe('EO-0');

        // --- Locked start ---
        startCol.dataField = 'startNew';
        await grid.timeout(50);

        expect(bodyStart.columnPositions.get('startOld')).toBeNull();
        expect(bodyStart.columnPositions.get('startNew')?.dataField).toBe('startNew');
        expect(columns.get('startOld')).toBeNull();
        expect(columns.get('startNew')).toBe(startCol);
        expect(startButton.dataField).toBe('startNew');
        expect(grid.getButton('startNew')).toBe(startButton);

        for (let i = 0; i < 5; i++) {
            expect(findVdomCell(bodyStart, i, 'startOld')).toBeNull();
            expect(findVdomCell(bodyStart, i, 'startNew')?.html).toBe(`SN-${i}`);
            expect(findVnodeCell(bodyStart, i, 'startOld')).toBeNull();
            expect(findVnodeCell(bodyStart, i, 'startNew')?.innerHTML).toBe(`SN-${i}`)
        }

        expect(() => bodyStart.updateCellPositions('startNew', 140)).not.toThrow();
        await grid.timeout(20);
        expect(bodyStart.columnPositions.get('startNew').width).toBe(140);
        expect(findVdomCell(bodyStart, 0, 'startNew')?.style.width).toBe('140px');

        // --- Locked end ---
        endCol.dataField = 'endNew';
        await grid.timeout(50);

        expect(bodyEnd.columnPositions.get('endOld')).toBeNull();
        expect(bodyEnd.columnPositions.get('endNew')?.dataField).toBe('endNew');
        expect(columns.get('endOld')).toBeNull();
        expect(columns.get('endNew')).toBe(endCol);
        expect(endButton.dataField).toBe('endNew');
        expect(grid.getButton('endNew')).toBe(endButton);

        for (let i = 0; i < 5; i++) {
            expect(findVdomCell(bodyEnd, i, 'endOld')).toBeNull();
            expect(findVdomCell(bodyEnd, i, 'endNew')?.html).toBe(`EN-${i}`);
            expect(findVnodeCell(bodyEnd, i, 'endOld')).toBeNull();
            expect(findVnodeCell(bodyEnd, i, 'endNew')?.innerHTML).toBe(`EN-${i}`)
        }

        expect(() => bodyEnd.updateCellPositions('endNew', 160)).not.toThrow();
        await grid.timeout(20);
        expect(bodyEnd.columnPositions.get('endNew').width).toBe(160);
        expect(findVdomCell(bodyEnd, 0, 'endNew')?.style.width).toBe('160px')
    });

    test('grid.column.Component dataField change migrates pooled row.components without orphans/duplicates and updates cell components', async () => {
        CellWidget.createdCount = 0;

        await createMountedGrid([
            {
                dataField: 'startOld',
                locked   : 'start',
                text     : 'Locked Widget',
                type     : 'component',
                width    : 120,
                component: ({value}) => ({
                    module: CellWidget,
                    label : value
                })
            },
            {
                dataField: 'metricA',
                text     : 'Center Widget',
                type     : 'component',
                width    : 150,
                component: ({value}) => ({
                    module: CellWidget,
                    label : value
                })
            }
        ]);

        const {body, bodyStart, columns} = grid,
              centerCol                  = columns.get('metricA'),
              lockedCol                  = columns.get('startOld'),
              activeCenterRows           = body.items.filter(row => row.record),
              activeLockedRows           = bodyStart.items.filter(row => row.record),
              initialCenterWidgets       = activeCenterRows.map(row => row.components.metricA),
              initialLockedWidgets       = activeLockedRows.map(row => row.components.startOld),
              createdAfterInit           = CellWidget.createdCount;

        expect(activeCenterRows.length).toBe(5);
        expect(activeLockedRows.length).toBe(5);
        expect(createdAfterInit).toBe(10);
        expect(initialCenterWidgets[0].label).toBe('MA-0');
        expect(initialLockedWidgets[0].label).toBe('SO-0');

        // Mutate center Component column dataField
        centerCol.dataField = 'metricB';
        await grid.timeout(50);

        expect(CellWidget.createdCount).toBe(createdAfterInit);

        activeCenterRows.forEach((row, i) => {
            expect(Object.hasOwn(row.components, 'metricA')).toBe(false);
            expect(row.components.metricB).toBe(initialCenterWidgets[i]);
            expect(row.components.metricB.label).toBe(`MB-${row.rowIndex}`);
            expect(row.components.metricB.vnode?.textContent).toBe(`MB-${row.rowIndex}`);
            expect(findVdomCell(body, row.rowIndex, 'metricA')).toBeNull();
            expect(findVdomCell(body, row.rowIndex, 'metricB')?.id).toBe(`${row.id}__metricB`);
            expect(findVnodeCell(body, row.rowIndex, 'metricB')).toBeTruthy()
        });

        // Mutate locked Component column dataField
        lockedCol.dataField = 'startNew';
        await grid.timeout(50);

        expect(CellWidget.createdCount).toBe(createdAfterInit);

        activeLockedRows.forEach((row, i) => {
            expect(Object.hasOwn(row.components, 'startOld')).toBe(false);
            expect(row.components.startNew).toBe(initialLockedWidgets[i]);
            expect(row.components.startNew.label).toBe(`SN-${row.rowIndex}`);
            expect(row.components.startNew.vnode?.textContent).toBe(`SN-${row.rowIndex}`);
            expect(findVdomCell(bodyStart, row.rowIndex, 'startOld')).toBeNull();
            expect(findVdomCell(bodyStart, row.rowIndex, 'startNew')?.id).toBe(`${row.id}__startNew`);
            expect(findVnodeCell(bodyStart, row.rowIndex, 'startNew')).toBeTruthy()
        });

        expect(() => VNodeUtil.createMap(grid.vnode)).not.toThrow()
    });

    test('AnimatedChange inherits getBody() from grid.column.Base and resolves bodyStart, body, bodyEnd, and null', async () => {
        expect(Object.hasOwn(ColumnBase.prototype, 'getBody')).toBe(true);
        expect(Object.hasOwn(AnimatedChange.prototype, 'getBody')).toBe(false);
        expect(AnimatedChange.prototype.getBody).toBe(ColumnBase.prototype.getBody);

        await createMountedGrid([
            {dataField: 'startOld', locked: 'start', text: 'Start', type: 'animatedChange', width: 100},
            {dataField: 'midOld',                    text: 'Mid',   type: 'animatedChange', width: 100},
            {dataField: 'endOld',   locked: 'end',   text: 'End',   type: 'animatedChange', width: 100}
        ]);

        const startCol = grid.columns.get('startOld'),
              midCol   = grid.columns.get('midOld'),
              endCol   = grid.columns.get('endOld'),
              orphan   = Neo.create(AnimatedChange, {});

        expect(startCol.getBody()).toBe(grid.bodyStart);
        expect(midCol.getBody()).toBe(grid.body);
        expect(endCol.getBody()).toBe(grid.bodyEnd);
        expect(orphan.getBody()).toBeNull();

        orphan.destroy()
    });

    test('simultaneous dataField and renderer swap waits for the 1ms buffer so the old numeric renderer never throws mid-turn', async () => {
        let oldRendererCallsAfterSwap = 0,
            swapped                   = false;

        await createMountedGrid([
            {dataField: 'id', text: 'ID', width: 80},
            {
                dataField: 'score',
                text     : 'Score',
                width    : 140,
                renderer : ({value}) => {
                    if (swapped) {
                        oldRendererCallsAfterSwap++
                    }

                    return value.toFixed(1)
                }
            }
        ]);

        const {body, columns} = grid,
              col             = columns.get('score'),
              asText          = ({value}) => `Name: ${value}`;

        expect(findVdomCell(body, 0, 'score')?.html).toBe('10.5');
        expect(findVnodeCell(body, 0, 'score')?.innerHTML).toBe('10.5');

        // Mutate dataField and renderer synchronously in one turn
        swapped       = true;
        col.dataField = 'name';
        col.renderer  = asText;

        expect(oldRendererCallsAfterSwap).toBe(0);

        await grid.timeout(20);

        expect(oldRendererCallsAfterSwap).toBe(0);

        const expectedNames = ['Alice', 'Bob', 'Cara', 'Dan', 'Eve'];

        for (let i = 0; i < 5; i++) {
            expect(findVdomCell(body, i, 'score')).toBeNull();
            expect(findVdomCell(body, i, 'name')?.html).toBe(`Name: ${expectedNames[i]}`);
            expect(findVnodeCell(body, i, 'score')).toBeNull();
            expect(findVnodeCell(body, i, 'name')?.innerHTML).toBe(`Name: ${expectedNames[i]}`)
        }
    });

    test('changing dataField on a useValueBanding column syncs store.valueBandingFields and repaints band classes', async () => {
        await createMountedGrid([
            {dataField: 'id',      text: 'ID',    width: 80},
            {dataField: 'bandOld', text: 'Group', useValueBanding: true, width: 120}
        ]);

        const {body, columns} = grid,
              col             = columns.get('bandOld'),
              bandCls         = (rowIndex, field) => {
                  const cls = findVdomCell(body, rowIndex, field)?.cls || [];
                  return cls.find(name => name.startsWith('neo-value-band-'))
              };

        expect(store.valueBandingFields).toEqual(['bandOld']);
        expect([0, 1, 2, 3, 4].map(i => bandCls(i, 'bandOld'))).toEqual([
            'neo-value-band-1',
            'neo-value-band-1',
            'neo-value-band-2',
            'neo-value-band-2',
            'neo-value-band-2'
        ]);

        col.dataField = 'bandNew';
        await grid.timeout(20);

        expect(store.valueBandingFields).toEqual(['bandNew']);
        expect([0, 1, 2, 3, 4].map(i => store.valueBandsMap.get(i + 1)?.bandNew)).toEqual([
            true, false, false, true, true
        ]);

        const expectedValues = ['X', 'Y', 'Y', 'Z', 'Z'],
              expectedBands  = [
                  'neo-value-band-1',
                  'neo-value-band-2',
                  'neo-value-band-2',
                  'neo-value-band-1',
                  'neo-value-band-1'
              ];

        for (let i = 0; i < 5; i++) {
            expect(findVdomCell(body, i, 'bandOld')).toBeNull();
            expect(findVdomCell(body, i, 'bandNew')?.html).toBe(expectedValues[i]);
            expect(bandCls(i, 'bandNew')).toBe(expectedBands[i]);
            expect(findVnodeCell(body, i, 'bandNew')?.className).toContain(expectedBands[i])
        }
    })
});
