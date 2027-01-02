/**
 * @file test/playwright/unit/grid/UpdateRowsBoundComponent.spec.mjs
 * @summary Verifies that `Neo.grid.Container` with a binding-enabled component column settles bound values
 * once and paints in a single VDOM delta batch when `Store#updateRows()` re-filters or re-sorts rows into
 * view inside `Store#updateRowBatch`'s `EffectManager` pause.
 *
 * @see Neo.data.Store#updateRowBatch
 * @see Neo.grid.View#bindStore
 * @see Neo.grid.column.Component
 */

import {setup} from '../../setup.mjs';

const appName = 'GridUpdateRowsBoundComponentTest';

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
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import EffectManager      from '../../../../src/core/EffectManager.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VDomUpdate         from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary Pooled cell component tracking reactive config writes for both record-mapped and provider-bound configs.
 */
class BoundCell extends Component {
    static config = {
        className  : 'Test.Unit.Grid.UpdateRowsBoundComponent.BoundCell',
        badgeText_ : null,
        boundScore_: null,
        score_     : null,
        _vdom      : {cls: ['test-bound-cell']}
    }

    /**
     * @member {String[]} badgeWrites=[]
     */
    badgeWrites = []
    /**
     * @member {Number[]} boundScoreWrites=[]
     */
    boundScoreWrites = []
    /**
     * @member {Number[]} scoreWrites=[]
     */
    scoreWrites = []

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetBadgeText(value, oldValue) {
        if (oldValue !== undefined) {
            this.badgeWrites.push(value)
        }

        this.syncText()
    }

    /**
     * @param {Number|null} value
     * @param {Number|null} oldValue
     */
    afterSetBoundScore(value, oldValue) {
        if (oldValue !== undefined) {
            this.boundScoreWrites.push(value)
        }

        this.syncText()
    }

    /**
     * @param {Number|null} value
     * @param {Number|null} oldValue
     */
    afterSetScore(value, oldValue) {
        if (oldValue !== undefined) {
            this.scoreWrites.push(value)
        }

        this.syncText()
    }

    /**
     * @summary Writes the combined bound badge, bound score, and record score into the cell VDOM.
     */
    syncText() {
        let me = this;

        me.vdom.text = `${me.badgeText ?? ''}|${me.boundScore ?? ''}|${me.score ?? ''}`;
        me.update()
    }
}

BoundCell = Neo.setupClass(BoundCell);

test.describe('Neo.grid.Container bound component column during Store#updateRows sort/filter', () => {
    let grid, provider, store, bindingRuns;

    const settle = async () => {
        await expect.poll(() =>
            !grid.view.isVdomUpdating &&
            !grid.view.needsVdomUpdate &&
            VDomUpdate.inFlightUpdateMap.size === 0 &&
            VDomUpdate.awaitingCollectionSet.size === 0
        ).toBe(true)
    };

    const rowOf = id => grid.body.items.find(({record}) => record?.id === id);

    const mountGrid = async () => {
        bindingRuns = [];

        store = Neo.create(Store, {
            autoInitRecords: true,
            filters        : [{property: 'active', value: true, reapplyOnRecordChange: true}],
            sorters        : [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}],
            model          : {
                fields: [
                    {name: 'id',     type: 'Integer'},
                    {name: 'active', type: 'Boolean'},
                    {name: 'name',   type: 'String'},
                    {name: 'score',  type: 'Integer'}
                ]
            },
            data: [
                {id: 1, active: true,  name: 'Alpha', score: 10},
                {id: 2, active: false, name: 'Beta',  score: 5},
                {id: 3, active: true,  name: 'Gamma', score: 20}
            ]
        });

        await store.ready();

        grid = Neo.create(GridContainer, {
            appName,
            bufferRowRange: 0,
            height        : 240,
            rowHeight     : 40,
            store,
            width         : 400,
            columns       : [{
                dataField: 'name',
                text     : 'Name',
                width    : 150
            }, {
                dataField  : 'score',
                text       : 'Score',
                type       : 'component',
                useBindings: true,
                width      : 200,
                component  : ({record}) => ({
                    module: BoundCell,
                    score : record.score,
                    bind  : {
                        boundScore: 'row2.score',
                        badgeText : data => {
                            const value = `${data.prefix}:${data['row1.score']}:${data['row2.score']}:${store.count}`;

                            bindingRuns.push({
                                ids           : store.items.map(item => item.id),
                                isUpdatingRows: store.isUpdatingRows,
                                value
                            });

                            return value
                        }
                    }
                })
            }]
        });

        provider = Neo.create(StateProvider, {
            appName,
            parent: grid.body,
            data  : {
                prefix: 'LIVE',
                row1  : store.get(1),
                row2  : store.allItems.get(2)
            }
        });

        grid.body.stateProvider = provider;

        await grid.ready();
        await grid.initVnode();
        grid.mounted = true;

        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([
            {dataField: 'name',  width: 150, x: 0},
            {dataField: 'score', width: 200, x: 150}
        ]);
        grid.body.set({availableWidth: 400, containerWidth: 400});
        grid.view.availableHeight = 200;
        await expect.poll(() => grid.body.items.length).toBe(2);
        await settle()
    };

    const capturePaintBatches = async fn => {
        const original    = VdomHelper.updateBatch,
              deltas      = [],
              scrollbarId = grid.verticalScrollbar?.id;
        let   viewBatches = 0;

        VdomHelper.updateBatch = function(data) {
            const result = original.call(this, data);

            if (result.deltas?.length > 0) {
                const roots = Object.keys(data.updates || {});

                if (roots.some(id => id !== scrollbarId)) {
                    viewBatches++;
                    deltas.push(...result.deltas)
                }
            }

            return result
        };

        try {
            fn();
            await settle()
        } finally {
            VdomHelper.updateBatch = original
        }

        return {deltas, viewBatches}
    };

    const resetCellCounters = () => {
        bindingRuns.length = 0;

        grid.body.items.forEach(row => {
            const cell = row.components?.score;

            if (cell) {
                cell.badgeWrites.length      = 0;
                cell.boundScoreWrites.length = 0;
                cell.scoreWrites.length      = 0
            }
        })
    };

    test.beforeEach(() => {
        Neo.main ??= {};
        Neo.main.DomAccess = {...Neo.main.DomAccess, applyBodyCls() {}, focus() {}, async scrollTo() {}, async setBodyCls() {}}
    });

    test.afterEach(async () => {
        grid && !grid.isDestroyed && await settle();
        provider?.destroy();
        grid?.destroy();
        store?.destroy()
    });

    test('row entering view under filter+sort (pool growth) settles bound component once without double-drawing', async () => {
        await mountGrid();

        expect(store.items.map(item => item.id)).toEqual([3, 1]);
        expect(grid.body.items).toHaveLength(2);
        expect(rowOf(3).components.score.badgeText).toBe('LIVE:10:5:2');
        expect(rowOf(3).components.score.boundScore).toBe(5);
        expect(rowOf(1).components.score.badgeText).toBe('LIVE:10:5:2');
        expect(rowOf(1).components.score.boundScore).toBe(5);

        resetCellCounters();

        const {deltas, viewBatches} = await capturePaintBatches(() => {
            store.updateRows([
                {key: 1, values: {score: 50}},
                {key: 2, values: {active: true, score: 99}}
            ]);

            // Immediately after updateRows returns, all 3 visible rows (including the newly created pool row
            // whose binding Effect was queued during filter/load inside the pause) hold their settled values.
            expect(EffectManager.pauseCounter).toBe(0);
            expect(store.isUpdatingRows).toBe(false);
            expect(store.items.map(item => item.id)).toEqual([2, 1, 3]);
            expect(grid.body.items).toHaveLength(3);

            expect(rowOf(2).rowIndex).toBe(0);
            expect(rowOf(1).rowIndex).toBe(1);
            expect(rowOf(3).rowIndex).toBe(2);

            expect(rowOf(2).components.score.score).toBe(99);
            expect(rowOf(2).components.score.boundScore).toBe(99);
            expect(rowOf(2).components.score.badgeText).toBe('LIVE:50:99:3');

            expect(rowOf(1).components.score.score).toBe(50);
            expect(rowOf(1).components.score.boundScore).toBe(99);
            expect(rowOf(1).components.score.badgeText).toBe('LIVE:50:99:3');

            expect(rowOf(3).components.score.score).toBe(20);
            expect(rowOf(3).components.score.boundScore).toBe(99);
            expect(rowOf(3).components.score.badgeText).toBe('LIVE:50:99:3')
        });

        // Each of the 3 bound cells (2 recycled + 1 newly created inside the pause) evaluated its binding once
        expect(bindingRuns, 'every bound cell evaluated once with settled order and isUpdatingRows=false').toEqual([
            {ids: [2, 1, 3], isUpdatingRows: false, value: 'LIVE:50:99:3'},
            {ids: [2, 1, 3], isUpdatingRows: false, value: 'LIVE:50:99:3'},
            {ids: [2, 1, 3], isUpdatingRows: false, value: 'LIVE:50:99:3'}
        ]);

        // Reactive configs on every cell settled in one write each (no torn intermediate value, no double write)
        expect(rowOf(2).components.score.scoreWrites).toEqual([99]);
        expect(rowOf(2).components.score.boundScoreWrites).toEqual([99]);
        expect(rowOf(2).components.score.badgeWrites).toEqual(['LIVE:50:99:3']);

        expect(rowOf(1).components.score.scoreWrites).toEqual([50]);
        expect(rowOf(1).components.score.boundScoreWrites).toEqual([99]);
        expect(rowOf(1).components.score.badgeWrites).toEqual(['LIVE:50:99:3']);

        expect(rowOf(3).components.score.scoreWrites).toEqual([]);
        expect(rowOf(3).components.score.boundScoreWrites).toEqual([99]);
        expect(rowOf(3).components.score.badgeWrites).toEqual(['LIVE:50:99:3']);

        expect(viewBatches, 'grid view painted the batch in a single VDOM delta batch').toBe(1);
        expect(deltas.filter(d => d.id === rowOf(2).components.score.id)).toHaveLength(1);
        expect(deltas.filter(d => d.id === rowOf(1).components.score.id)).toHaveLength(1);
        expect(deltas.filter(d => d.id === rowOf(3).components.score.id), 'inserted row cell needs no follow-up patch').toHaveLength(0);
        expect(
            JSON.stringify(deltas.find(d => d.action === 'insertNode' && d.parentId === grid.body.id)),
            'newly inserted row already carries settled bound text on first paint'
        ).toContain('LIVE:50:99:3|99|20');
        expect(rowOf(2).components.score.vnode.textContent).toBe('LIVE:50:99:3|99|99');
        expect(rowOf(1).components.score.vnode.textContent).toBe('LIVE:50:99:3|99|50');
        expect(rowOf(3).components.score.vnode.textContent).toBe('LIVE:50:99:3|99|20')
    });

    test('row entering view (pool reuse) and subsequent sort-only reorder settle bound components once in one paint', async () => {
        await mountGrid();

        // 1. Row 2 enters view while row 3 filters out (pool size stays 2, recycling existing bound components)
        resetCellCounters();

        const {deltas: filterDeltas, viewBatches: filterBatches} = await capturePaintBatches(() => {
            store.updateRows([
                {key: 3, values: {active: false}},
                {key: 2, values: {active: true, score: 80}},
                {key: 1, values: {score: 40}}
            ]);

            expect(store.items.map(item => item.id)).toEqual([2, 1]);
            expect(rowOf(2).components.score.score).toBe(80);
            expect(rowOf(2).components.score.boundScore).toBe(80);
            expect(rowOf(2).components.score.badgeText).toBe('LIVE:40:80:2');
            expect(rowOf(1).components.score.score).toBe(40);
            expect(rowOf(1).components.score.boundScore).toBe(80);
            expect(rowOf(1).components.score.badgeText).toBe('LIVE:40:80:2')
        });

        expect(bindingRuns).toEqual([
            {ids: [2, 1], isUpdatingRows: false, value: 'LIVE:40:80:2'},
            {ids: [2, 1], isUpdatingRows: false, value: 'LIVE:40:80:2'}
        ]);
        expect(rowOf(2).components.score.scoreWrites).toEqual([80]);
        expect(rowOf(2).components.score.boundScoreWrites).toEqual([80]);
        expect(rowOf(2).components.score.badgeWrites).toEqual(['LIVE:40:80:2']);
        expect(rowOf(1).components.score.scoreWrites).toEqual([40]);
        expect(rowOf(1).components.score.boundScoreWrites).toEqual([80]);
        expect(rowOf(1).components.score.badgeWrites).toEqual(['LIVE:40:80:2']);
        expect(filterBatches, 'filter+sort reuse painted in one VDOM delta batch').toBe(1);
        expect(filterDeltas.filter(d => d.id === rowOf(2).components.score.id)).toHaveLength(1);
        expect(filterDeltas.filter(d => d.id === rowOf(1).components.score.id)).toHaveLength(1);
        expect(rowOf(2).components.score.vnode.textContent).toBe('LIVE:40:80:2|80|80');
        expect(rowOf(1).components.score.vnode.textContent).toBe('LIVE:40:80:2|80|40');

        // 2. Sort-only reorder (store fires load with isSort inside the pause; row 1 overtakes row 2)
        resetCellCounters();

        const {deltas: sortDeltas, viewBatches: sortBatches} = await capturePaintBatches(() => {
            store.updateRows([
                {key: 1, values: {score: 120}}
            ]);

            expect(store.items.map(item => item.id)).toEqual([1, 2]);
            expect(rowOf(1).rowIndex).toBe(0);
            expect(rowOf(2).rowIndex).toBe(1);
            expect(rowOf(1).components.score.score).toBe(120);
            expect(rowOf(1).components.score.boundScore).toBe(80);
            expect(rowOf(1).components.score.badgeText).toBe('LIVE:120:80:2');
            expect(rowOf(2).components.score.score).toBe(80);
            expect(rowOf(2).components.score.boundScore).toBe(80);
            expect(rowOf(2).components.score.badgeText).toBe('LIVE:120:80:2')
        });

        expect(bindingRuns).toEqual([
            {ids: [1, 2], isUpdatingRows: false, value: 'LIVE:120:80:2'},
            {ids: [1, 2], isUpdatingRows: false, value: 'LIVE:120:80:2'}
        ]);
        expect(rowOf(1).components.score.scoreWrites).toEqual([120]);
        expect(rowOf(1).components.score.badgeWrites).toEqual(['LIVE:120:80:2']);
        expect(rowOf(2).components.score.scoreWrites).toEqual([80]);
        expect(rowOf(2).components.score.badgeWrites).toEqual(['LIVE:120:80:2']);
        expect(sortBatches, 'sort-only reorder painted in one VDOM delta batch').toBe(1);
        expect(sortDeltas.filter(d => d.id === rowOf(1).components.score.id)).toHaveLength(1);
        expect(sortDeltas.filter(d => d.id === rowOf(2).components.score.id)).toHaveLength(1);
        expect(rowOf(1).components.score.vnode.textContent).toBe('LIVE:120:80:2|80|120');
        expect(rowOf(2).components.score.vnode.textContent).toBe('LIVE:120:80:2|80|80')
    })
});
