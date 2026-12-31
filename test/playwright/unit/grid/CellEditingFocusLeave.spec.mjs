import {setup} from '../../setup.mjs';

const appName = 'GridCellEditingFocusLeaveTest';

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
import * as core      from '../../../../src/core/_export.mjs';
import Store          from '../../../../src/data/Store.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';

test('a delayed leave preserves the draft until the projected editor mounts', async () => {
    const domEvents = Neo.main?.DomEvents,
          store     = Neo.create(Store, {data: [{name: 'Saved'}], model: {fields: [{name: 'name', type: 'String'}]}}),
          grid      = Neo.create(GridContainer, {
              appName,
              cellEditing: true,
              columns    : [{dataField: 'name', editable: true, text: 'Name', width: 150}],
              height     : 200,
              store,
              width      : 300
          });

    Neo.ns('Neo.main', true).DomEvents = {
        registerPreventDefaultKeys() {},
        unregisterPreventDefaultKeys() {},
        ...domEvents
    };

    try {
        await grid.initVnode();
        grid.mounted = true;
        await grid.cellEditingReady;

        const {body, view} = grid;

        body.columnPositions.clear();
        body.columnPositions.add([{dataField: 'name', width: 150, x: 0}]);
        body.containerWidth  = 300;
        view.availableHeight = 160;

        while (view.isVdomUpdating || view.needsVdomUpdate || body.isVdomUpdating || body.needsVdomUpdate) {
            await (view.isVdomUpdating || view.needsVdomUpdate ? view.promiseUpdate() : body.promiseUpdate())
        }

        const plugin = grid.getPlugin('grid-cell-editing'),
              record = store.getAt(0);

        expect(plugin.startEdit(record, 'name')).toBe(true);

        const {session} = plugin,
              {editor}  = session;

        editor.selectText = Neo.emptyFn;
        editor.value      = 'Draft';
        editor.mounted    = false;

        expect(plugin.isEmbodied(session), 'the cell is back in the row pool').toBe(true);
        expect(editor.isDirty, 'a valid exit would write the draft').toBe(true);

        editor.fire('focusLeave');

        expect(plugin.session).toBe(session);
        expect(record.get('name')).toBe('Saved');
        expect(editor.value).toBe('Draft');
        expect(session.refocus).toBe(true);

        editor.mounted = true;
        expect(session.refocus).toBe(false);

        editor.fire('focusLeave');

        expect(plugin.session).toBeNull();
        expect(record.get('name')).toBe('Draft')
    } finally {
        grid.destroy();
        store.destroy();
        domEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = domEvents)
    }
});
