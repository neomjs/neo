import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxStoreFilterTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import ComboBox           from '../../../../../src/form/field/ComboBox.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import Model              from '../../../../../src/data/Model.mjs';

const RECORDS = [{id: 'US'}, {id: 'DE'}, {id: 'FR'}];

class IdModel extends Model {
    static config = {
        className: 'Test.Unit.Combo.StoreFilter.IdModel',
        fields   : [{name: 'id', type: 'String'}]
    }
}

Neo.setupClass(IdModel);

/**
 * @summary A store the field does not own, the way an app hands one to a picker.
 * @returns {Neo.data.Store}
 */
const sourceStore = () => Neo.create(Store, {autoInitRecords: true, keyProperty: 'id', model: IdModel, data: RECORDS});

test.describe('Neo.form.field.ComboBox picker filter on a newly attached store', () => {
    for (const displayField of ['id', 'keyProperty']) {
        test(`an owned store with displayField ${displayField} starts unfiltered with every record`, async () => {
            const combo = Neo.create(ComboBox, {
                appName,
                displayField,
                store: {module: Store, model: IdModel, data: RECORDS}
            });

            try {
                await combo.ready();

                const {listStore} = combo;

                expect(listStore.getFilter(displayField, null).value, 'the picker filter starts empty').toBe(null);
                expect(listStore.getCount(), 'every record is offered').toBe(3)
            } finally {
                combo.destroy()
            }
        })
    }

    test('a borrowed store starts unfiltered, with all records visible and the source untouched', async () => {
        const store = sourceStore(),
              combo = Neo.create(ComboBox, {appName, displayField: 'id', store});

        try {
            await combo.ready();

            expect(combo.listStore).not.toBe(store);
            expect(combo.listStore.getFilter('id', null).value).toBe(null);
            expect(combo.listStore.getCount()).toBe(3);
            expect(store.getFilter('id'), 'the picker adds no filter to the source').toBe(null);
            expect(store.getCount(), 'the source still holds every record').toBe(3)
        } finally {
            combo.destroy();
            store.destroy()
        }
    });

    test('typeahead matches a record when displayField is a store property name', async () => {
        const combo = Neo.create(ComboBox, {
            appName,
            displayField: 'id',
            store       : {module: Store, model: IdModel, data: RECORDS},
            typeAhead   : true
        });

        try {
            await combo.initVnode();

            combo.mounted = true;
            await combo.ready();

            combo.updateTypeAheadValue('U');

            expect(combo.activeRecord?.id, 'the typeahead hint offers the matching record').toBe('US')
        } finally {
            combo.destroy()
        }
    })
});
