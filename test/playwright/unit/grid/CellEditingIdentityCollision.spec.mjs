/**
 * @file test/playwright/unit/grid/CellEditingIdentityCollision.spec.mjs
 * @summary Pins grid record lookups to the identity mode that produced each record id.
 *
 * A logical cell id and an edit session both carry the id `View#getRecordId` wrote: the store's internal id while
 * `useInternalId` is on, the business key otherwise. The Store's general lookup checks the business key first, so a
 * record whose key happens to equal a live internal id used to receive the edit meant for the record the id names.
 */

import {setup} from '../../setup.mjs';

const appName = 'GridCellEditingIdentityCollisionTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {name: appName, vnodeInitialising: false}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';

/**
 * Builds the grid the issue reproduces with: an in-memory store keyed by a String id, one editable text column
 * and internal ids (the grid default).
 * @returns {{grid: Neo.grid.Container, store: Neo.data.Store}}
 */
function createGrid() {
    const store = Neo.create(Store, {
        keyProperty: 'id',
        data       : [
            {id: 'A', name: 'Alpha'},
            {id: 'B', name: 'Beta'}
        ],
        model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
    });

    const grid = Neo.create(GridContainer, {
        appName,
        cellEditing: true,
        height     : 200,
        width      : 300,
        rowHeight  : 40,
        store,
        columns    : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
    });

    return {grid, store}
}

/**
 * Gives the grid the layout facts a unit run has no real viewport for, and drains the pending VDOM updates, so an
 * edit can open on a row the body actually drew (the setup CellEditingFocusLeave.spec.mjs uses).
 * @param {Neo.grid.Container} grid
 * @returns {Promise<void>}
 */
async function prepareEditing(grid) {
    const {body, view} = grid;

    body.columnPositions.clear();
    body.columnPositions.add([{dataField: 'name', width: 150, x: 0}]);
    body.containerWidth  = 300;
    view.availableHeight = 160;

    while (view.isVdomUpdating || view.needsVdomUpdate || body.isVdomUpdating || body.needsVdomUpdate) {
        await (view.isVdomUpdating || view.needsVdomUpdate ? view.promiseUpdate() : body.promiseUpdate())
    }
}

test.describe('Grid cell editing under a business-key collision', () => {
    let grid, store, domEvents;

    test.beforeEach(() => {
        ({grid, store} = createGrid());
        // A unit run has no main-thread DomEvents; the editor registers its keys on it (the stub
        // CellEditingFocusLeave.spec.mjs uses).
        domEvents = Neo.main?.DomEvents;
        Neo.ns('Neo.main', true).DomEvents = {
            registerPreventDefaultKeys  () {},
            unregisterPreventDefaultKeys() {},
            ...domEvents
        }
    });

    test.afterEach(() => {
        // A session left open would run its editor teardown against a grid already going away.
        grid?.getPlugin('grid-cell-editing')?.cancelEdit?.('test');
        grid?.destroy();
        store?.destroy();
        domEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = domEvents)
    });

    test('a logical cell id resolves its own record, not a namesake business key', async () => {
        await grid.initVnode();
        grid.mounted = true;
        await grid.cellEditingReady;

        const alpha    = store.getAt(0),
              recordId = grid.view.getRecordId(alpha),
              cellId   = grid.body.getLogicalCellId(alpha, 'name');

        // The collision: a new record whose business key equals Alpha's live internal id.
        store.add({id: recordId, name: 'Gamma'});

        expect(grid.view.getRecordFromLogicalId(cellId), 'the cell id still names Alpha').toBe(alpha);
        expect(store.get(recordId), 'the general lookup keeps answering the business key').not.toBe(alpha)
    });

    test('committing an edit writes the draft to the edited record, never to the namesake', async () => {
        await grid.initVnode();
        grid.mounted = true;
        await grid.cellEditingReady;
        await prepareEditing(grid);

        const plugin = grid.getPlugin('grid-cell-editing'),
              alpha  = store.getAt(0),
              gamma  = store.add({id: grid.view.getRecordId(alpha), name: 'Gamma'})[0];

        expect(plugin.startEdit(alpha, 'name')).toBe(true);

        const {editor} = plugin.session;

        editor.selectText = Neo.emptyFn;
        editor.value      = 'Renamed';

        expect(plugin.completeEdit()).toBe(true);
        expect(alpha.get('name'), 'Alpha receives the edit').toBe('Renamed');
        expect(gamma.get('name'), 'Gamma is untouched').toBe('Gamma')
    });

    test('key mode keeps resolving a business-key cell id through the general lookup', async () => {
        const keyedStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [{id: 'K1', name: 'One'}],
            model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
        }),
              keyed   = Neo.create(GridContainer, {
            appName,
            cellEditing  : true,
            height       : 200,
            width        : 300,
            rowHeight    : 40,
            useInternalId: false,
            store        : keyedStore,
            columns      : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
        });

        try {
            await keyed.initVnode();
            keyed.mounted = true;
            await keyed.cellEditingReady;
            await prepareEditing(keyed);

            const one    = keyed.store.getAt(0),
                  cellId = keyed.body.getLogicalCellId(one, 'name');

            expect(keyed.view.getRecordFromLogicalId(cellId)).toBe(one);
            expect(keyed.getRecordById('K1'), 'the key mode keeps the general lookup').toBe(one)
        } finally {
            keyed.destroy();
            keyedStore?.destroy()
        }
    });

    test('an integer-keyed store keeps its string id retry in key mode', async () => {
        const keyedStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [{id: 7, name: 'Seven'}],
            model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
        }),
              keyed   = Neo.create(GridContainer, {
            appName,
            cellEditing  : true,
            height       : 200,
            width        : 300,
            rowHeight    : 40,
            useInternalId: false,
            store        : keyedStore,
            columns      : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
        });

        try {
            await keyed.initVnode();
            keyed.mounted = true;
            await keyed.cellEditingReady;
            await prepareEditing(keyed);

            const seven  = keyed.store.getAt(0),
                  cellId = keyed.body.getLogicalCellId(seven, 'name');

            // A DOM dataset delivers the integer key as a string; the key-mode lookup keeps the retry.
            expect(keyed.view.getRecordFromLogicalId(cellId)).toBe(seven);
            expect(keyed.getRecordById('7')).toBe(seven)
        } finally {
            keyed.destroy();
            keyedStore?.destroy()
        }
    });

    test('key mode never answers an absent business key through the internal id map', async () => {
        const keyedStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [{id: 'R1', name: 'Rev'}],
            model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
        }),
              keyed   = Neo.create(GridContainer, {
            appName,
            cellEditing  : true,
            height       : 200,
            width        : 300,
            rowHeight    : 40,
            useInternalId: false,
            store        : keyedStore,
            columns      : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
        });

        try {
            await keyed.initVnode();
            keyed.mounted = true;
            await keyed.cellEditingReady;

            const rev = keyedStore.getAt(0),
                  // The reverse collision: a business key equal to Rev's live internal id is taken and then
                  // removed; looking that id up again must not fall through to Rev via the internal id map.
                  taken    = keyedStore.getInternalId(rev),
                  claimed  = keyedStore.add({id: taken, name: 'Claim'})[0];

            expect(keyed.getRecordById(taken), 'the live business key resolves its own record').toBe(claimed);

            keyedStore.remove(claimed);

            expect(keyed.getRecordById(taken), 'the removed business key stays gone').toBeNull()
        } finally {
            keyed.destroy();
            keyedStore?.destroy()
        }
    });

    test('a Turbo Mode raw row resolves through its internal id and hydrates', async () => {
        const rawStore = Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            data           : [{id: 'T1', name: 'Raw One'}],
            model          : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
        }),
              raw       = Neo.create(GridContainer, {
            appName,
            cellEditing: true,
            height     : 200,
            width      : 300,
            rowHeight  : 40,
            store      : rawStore,
            columns    : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
        });

        try {
            await raw.initVnode();
            raw.mounted = true;
            await raw.cellEditingReady;
            await prepareEditing(raw);

            const one      = raw.store.getAt(0),
                  recordId = raw.view.getRecordId(one),
                  cellId   = raw.body.getLogicalCellId(one, 'name');

            // The namesake is kept OFF the rendered rows on purpose: a row the grid renders gets hydrated by the
            // render, which would defeat the isolation this arm proves. A filter the namesake fails leaves it in
            // the store's own map (`getRow` answers from it) while the View never touches it.
            raw.store.filters = [{ownerRole: 'spec', property: 'name', value: 'Raw One'}];

            // The collision: a raw business key equal to the live internal id.
            raw.store.add({id: recordId, name: 'Namesake'}, false);

            const namesake = raw.store.getRow(recordId);

            expect(RecordFactory.isRecord(namesake), 'the filtered namesake arrives raw').toBe(false);

            expect(raw.view.getRecordFromLogicalId(cellId), 'the cell id still names its own row').toBe(one);
            expect(raw.getRecordById(recordId), 'the internal lookup hydrates the raw row it names').toBe(one);
            expect(raw.store.getRow(recordId), 'the lookup left the namesake row untouched').toBe(namesake);
            expect(RecordFactory.isRecord(raw.store.getRow(recordId)), 'the namesake is still raw after the lookups').toBe(false)
        } finally {
            raw.destroy();
            rawStore?.destroy()
        }
    });

    test('removing the edited record leaves no draft for a namesake to receive', async () => {
        await grid.initVnode();
        grid.mounted = true;
        await grid.cellEditingReady;
        await prepareEditing(grid);

        const plugin = grid.getPlugin('grid-cell-editing'),
              alpha  = store.getAt(0);

        expect(plugin.startEdit(alpha, 'name')).toBe(true);

        const {editor} = plugin.session,
              // The ticket's row 3: Gamma carries Alpha's live internal id as its business key, so a lookup that
              // falls back to the general store.get after Alpha is gone would receive the abandoned draft.
              gamma   = store.add({id: grid.view.getRecordId(alpha), name: 'Gamma'})[0];

        editor.selectText = Neo.emptyFn;
        editor.value      = 'Abandoned';

        store.remove(alpha);

        expect(plugin.completeEdit()).toBe(true);
        expect(store.items.some(item => item.get('name') === 'Abandoned'), 'no record received the draft').toBe(false);
        expect(gamma.get('name'), 'Gamma is untouched').toBe('Gamma');

        // The removal's rows change settles like the browser would settle it, so Beta is in the pool again.
        await prepareEditing(grid);

        // A fresh edit works without losing the normal offscreen suspension of a record that still exists.
        const beta = store.getAt(0);

        expect(plugin.startEdit(beta, 'name', !plugin.getRow(beta, grid.columns.get('name')))).toBe(true);
        expect(plugin.session.recordId, 'the new session tracks Beta').toBe(grid.view.getRecordId(beta));
        expect(plugin.getRecord(plugin.session), 'the fresh edit resolves Beta').toBe(beta)
    })
});
