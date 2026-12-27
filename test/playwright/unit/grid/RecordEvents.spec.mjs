import {setup} from '../../setup.mjs';

const appName = 'GridRecordEventsTest';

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
import Button             from '../../../../src/button/Base.mjs';
import Component          from '../../../../src/component/Base.mjs';
import ComponentManager   from '../../../../src/manager/Component.mjs';
import Container          from '../../../../src/container/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import DomEventManager    from '../../../../src/manager/DomEvent.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary A cell component that reports a key press.
 */
class KeyCell extends Component {
    static config = {
        className: 'Test.Unit.Grid.RecordEvents.KeyCell',
        onPress  : null
    }

    construct(config) {
        super.construct(config);
        this.addDomListeners([{keydown: () => this.onPress(), scope: this}])
    }
}

KeyCell = Neo.setupClass(KeyCell);

test.describe('An event in a grid row belongs to the record that the page showed', () => {
    let calls, events, grid, store;

    const settle = async () => {
        while (grid.view.isVdomUpdating || grid.view.needsVdomUpdate) {
            await grid.view.promiseUpdate()
        }
    };

    /**
     * @summary The row that shows a record now.
     * @param {Number} id
     * @param {Neo.grid.Body} [body=grid.body]
     * @returns {Neo.grid.Row|undefined}
     */
    const rowOf = (id, body=grid.body) => body.items.find(({record}) => record?.id === id);

    /**
     * @summary What Main sends for an event on the component in a cell: every node from there up to the grid, with the
     * record id that the page shows at this moment.
     * @param {Neo.grid.Row}       row
     * @param {String}             dataField
     * @param {Neo.component.Base} [target] The component itself, unless it is a child of it
     * @returns {Object}
     */
    const eventOn = (row, dataField, target=row.components[dataField]) => {
        const
            toNode = ({cls, data, id}) => ({cls: [...cls || []], data: Object.fromEntries(Object.entries(data || {}).map(([key, value]) => [key, String(value)])), id}),
            path   = [{cls: [], data: {}, id: `${target.id}__text`}];

        for (; target !== row; target = target.parent) {
            path.push(toNode(target))
        }

        path.push(toNode(row.vdom.cn.find(({data}) => data?.field === dataField)), toNode({cls: row.vdom.cls, data: row.vdom.data, id: row.id}));

        for (target = row.parent; target; target = target.parent) {
            path.push(toNode(target))
        }

        return {path, target: path[0]}
    };

    const fire = (eventName, data) => DomEventManager.fire({data, eventName, windowId: grid.windowId});

    const createGrid = async (columns, rows=12, config={}) => {
        calls  = [];
        events = [];
        store  = Neo.create(Store, {
            data : Array.from({length: rows}, (_, id) => ({id, name: `Row ${id}`, price: id})),
            model: {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}, {name: 'price', type: 'Float'}]}
        });
        grid   = Neo.create(GridContainer, {appName, bufferRowRange: 2, columns, height: 400, rowHeight: 40, store, width: 600, ...config});

        grid.on({
            cellClick: ({dataField, record}) => events.push(['cellClick', record?.id, dataField]),
            rowClick : ({record}) => events.push(['rowClick', record?.id])
        });

        await grid.initVnode();
        await grid.timeout(50);

        // The bodies render their rows once they know their size
        grid.mounted = true;
        await Promise.all(grid.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));
        [grid.bodyStart, grid.body].filter(Boolean).forEach(body => body.set({containerWidth: 600}));
        grid.view.availableHeight = 360;
        await grid.timeout(50);
        await settle()
    };

    const buyColumn = {
        component: ({record}) => ({module: Button, handler() {calls.push(record.id)}, text: `Buy ${record.id}`}),
        dataField: 'price',
        text     : 'Buy',
        width    : 100
    };

    const nameColumn = {dataField: 'name', text: 'Name', width: 100};

    test.beforeEach(() => {
        Neo.main ??= {};
        Neo.main.DomAccess = {...Neo.main.DomAccess, applyBodyCls() {}, focus() {}, async setBodyCls() {}}
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid.destroy();
        store.destroy()
    });

    Object.entries({
        'a sort'                : () => {store.sorters = [{direction: 'DESC', property: 'price'}]},
        'a filter'              : () => {store.filters = [{operator: '>', property: 'price', value: 2}]},
        'new records above it'  : () => {store.insert(0, [{id: 100, name: 'New', price: 0}, {id: 101, name: 'Newer', price: 0}])},
        'a scroll of three rows': () => {grid.view.syncBodies(120)}
    }).forEach(([name, change]) => {
        test(`a click that arrives after ${name} runs the handler of the record that was pressed`, async () => {
            await createGrid([nameColumn, buyColumn], name.includes('scroll') ? 200 : 12);

            const [before, click] = [rowOf(5), eventOn(rowOf(5), 'price')];

            change();
            await settle();
            fire('click', click);

            expect(calls).toEqual([5]);
            expect(events).toEqual([['cellClick', 5, 'price'], ['rowClick', 5]]);

            // The control: the slot really went to another record, unless the scroll left the row alone
            !name.includes('scroll') && expect(before.record.id).not.toBe(5)
        })
    });

    test('without a row for the record, no handler runs, and the grid still names the right record', async () => {
        await createGrid([nameColumn, buyColumn], 200);

        const row = rowOf(5), click = eventOn(row, 'price');

        grid.view.syncBodies(4000);
        await settle();

        expect(row.record.id).toBeGreaterThan(50);
        fire('click', click);

        expect(calls).toEqual([]);
        expect(events).toEqual([['cellClick', 5, 'price'], ['rowClick', 5]])
    });

    test('a click on a record that is gone reaches nobody', async () => {
        await createGrid([nameColumn, buyColumn]);

        const click = eventOn(rowOf(5), 'price');

        store.remove(5);
        await settle();
        fire('click', click);

        expect(calls).toEqual([]);
        expect(events).toEqual([])
    });

    test('a new record with the key of the pressed one does not get its click', async () => {
        await createGrid([nameColumn, buyColumn]);

        const click = eventOn(rowOf(5), 'price');

        store.remove(5);
        store.insert(5, {id: 5, name: 'Robin', price: 5});
        await settle();

        expect(rowOf(5).record.name).toBe('Robin');
        fire('click', click);

        expect(calls).toEqual([]);
        expect(events).toEqual([])
    });

    test('where an app makes the key the identity, a click survives a reload', async () => {
        await createGrid([nameColumn, buyColumn], 12, {useInternalId: false});

        const {record} = rowOf(5), click = eventOn(rowOf(5), 'price');

        store.data = Array.from({length: 12}, (_, index) => ({id: 11 - index, name: 'Reloaded', price: index}));
        await settle();

        expect(rowOf(5).record).not.toBe(record);
        fire('click', click);

        expect(calls).toEqual([5]);
        expect(events).toEqual([['cellClick', 5, 'price'], ['rowClick', 5]])
    });

    test('of two buttons in a cell, the pressed one of the right record gets the click', async () => {
        await createGrid([nameColumn, {
            component: ({record}) => ({module: Container, items: ['edit', 'delete'].map(text => ({module: Button, handler() {calls.push([text, this.up().record.id])}, text}))}),
            dataField: 'price',
            text     : 'Actions',
            width    : 200
        }]);

        const row = rowOf(5), click = eventOn(row, 'price', row.components.price.items[1]);

        store.sorters = [{direction: 'DESC', property: 'price'}];
        await settle();
        fire('click', click);

        expect(calls).toEqual([['delete', 5]])
    });

    test('a cell that holds something else in the other row gets nothing', async () => {
        await createGrid([nameColumn, {
            component: () => ({module: Container, items: [{module: Button, handler() {calls.push(this.up().record.id)}, text: 'edit'}]}),
            dataField: 'price',
            text     : 'Actions',
            width    : 200
        }]);

        const row = rowOf(5), click = eventOn(row, 'price', row.components.price.items[0]);

        store.sorters = [{direction: 'DESC', property: 'price'}];
        await settle();

        const [button] = ComponentManager.getDirectChildren(rowOf(5).components.price.id);

        button.destroy(true);
        fire('click', click);

        expect(calls).toEqual([]);
        expect(events).toEqual([['cellClick', 5, 'price'], ['rowClick', 5]])
    });

    ['disabled', 'hidden'].forEach(state => ['another', 'the same'].forEach(slot => {
        test(`a button that is ${state} for its record by now runs nothing in ${slot} row, alone or in a container`, async () => {
            await createGrid([nameColumn, {
                component: ({record}) => ({module: Button, [state]: record.name === 'Closed', handler() {calls.push(record.id)}}),
                dataField: 'price',
                text     : 'Buy',
                width    : 100
            }, {
                component: ({record}) => ({module: Container, [state]: record.name === 'Closed', items: [{module: Button, handler() {calls.push(this.up().record.id)}}]}),
                dataField: 'id',
                text     : 'Actions',
                width    : 100
            }]);

            const row = rowOf(5), clicks = [eventOn(row, 'price'), eventOn(row, 'id', row.components.id.items[0])];

            if (slot === 'another') {
                store.sorters = [{direction: 'DESC', property: 'price'}];
                await settle()
            }

            expect(rowOf(5) === row).toBe(slot === 'the same');
            clicks.forEach(click => fire('click', click));
            expect(calls).toEqual([5, 5]);

            store.get(5).name = 'Closed';
            await settle();
            clicks.forEach(click => fire('click', click));

            expect(calls).toEqual([5, 5]);
            expect(events.at(-1)).toEqual(['rowClick', 5])
        })
    }));

    test('a key press and a locked column follow the record too', async () => {
        await createGrid([{...nameColumn, locked: 'start'}, {
            component: ({record}) => ({module: KeyCell, onPress: () => calls.push(record.id)}),
            dataField: 'price',
            locked   : 'start',
            text     : 'Key',
            width    : 100
        }, {dataField: 'id', text: 'Id', width: 100}]);

        const row = rowOf(5, grid.bodyStart), key = eventOn(row, 'price');

        store.sorters = [{direction: 'DESC', property: 'price'}];
        await settle();

        expect(row.record.id).not.toBe(5);
        fire('keydown', key);
        expect(calls).toEqual([5])
    });

    test('an open editor keeps its id, since it moves with its record', async () => {
        await createGrid([nameColumn, buyColumn]);

        const
            row    = rowOf(5),
            click  = eventOn(row, 'price'),
            editor = {cls: ['neo-grid-editor'], data: {}, id: 'neo-textfield-99'};

        click.path.splice(0, 2, editor);
        store.sorters = [{direction: 'DESC', property: 'price'}];
        await settle();

        const {path} = ComponentManager.followRecord('keydown', click);

        expect(path[0]).toEqual(editor);
        expect(path[2].id).toBe(rowOf(5).id)
    });

    test('hover, focus and everything outside of a moved row stay as they are', async () => {
        await createGrid([nameColumn, buyColumn]);

        const data = eventOn(rowOf(5), 'price'), outside = {path: [{cls: [], data: {}, id: grid.id}]};

        expect(ComponentManager.followRecord('click', data)).toBe(data);
        expect(ComponentManager.followRecord('click', outside)).toBe(outside);

        store.sorters = [{direction: 'DESC', property: 'price'}];
        await settle();

        ['focusin', 'mouseenter', 'wheel'].forEach(name => expect(ComponentManager.followRecord(name, data)).toBe(data));
        expect(ComponentManager.followRecord('click', data)).not.toBe(data)
    })
});
