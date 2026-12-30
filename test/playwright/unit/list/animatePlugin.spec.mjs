import {setup} from '../../setup.mjs';

const appName = 'AnimatePluginTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Animate            from '../../../../src/list/plugin/Animate.mjs';
import BaseList           from '../../../../src/list/Base.mjs';
import ComponentList      from '../../../../src/list/Component.mjs';
import Component          from '../../../../src/component/Base.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Model              from '../../../../src/data/Model.mjs';
import Plugin             from '../../../../src/plugin/Base.mjs';
import Store              from '../../../../src/data/Store.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

// setup() carries production-shaped no-op Stylesheet methods for composition specs. Replacing them
// here makes the plugin's inserted/deleted rule payloads the witness surface for the containing-block
// + transition rules. Installed in beforeAll and restored in afterAll, so nothing leaks past this file.
const
    insertedRules = [],
    deletedRules  = [];

let priorInsertCssRules, priorDeleteCssRules, priorGetAddon;

test.beforeAll(() => {
    Neo.ns('Neo.main.addon.Stylesheet', true);

    priorInsertCssRules = Neo.main.addon.Stylesheet.insertCssRules;
    priorDeleteCssRules = Neo.main.addon.Stylesheet.deleteCssRules;
    priorGetAddon       = Neo.currentWorker.getAddon;

    Neo.main.addon.Stylesheet.insertCssRules = ({rules}) => insertedRules.push(...rules);
    Neo.main.addon.Stylesheet.deleteCssRules = ({rules}) => deletedRules.push(...rules)
});

test.afterAll(() => {
    Neo.main.addon.Stylesheet.insertCssRules = priorInsertCssRules;
    Neo.main.addon.Stylesheet.deleteCssRules = priorDeleteCssRules;
    Neo.currentWorker.getAddon               = priorGetAddon
});

class RosterModel extends Model {
    static config = {
        className: 'Test.Unit.List.AnimatePlugin.RosterModel',
        fields   : [
            {name: 'id',     type: 'Integer'},
            {name: 'name',   type: 'String'},
            {name: 'online', type: 'Boolean'}
        ]
    }
}
RosterModel = Neo.setupClass(RosterModel);

class RosterStore extends Store {
    static config = {
        className  : 'Test.Unit.List.AnimatePlugin.RosterStore',
        keyProperty: 'id',
        model      : RosterModel
    }
}
RosterStore = Neo.setupClass(RosterStore);

class PlainList extends BaseList {
    static config = {
        className  : 'Test.Unit.List.AnimatePlugin.PlainList',
        itemHeight : 126,
        itemTagName: 'div'
    }
}
PlainList = Neo.setupClass(PlainList);

class MarkerPlugin extends Plugin {
    static config = {
        className: 'Test.Unit.List.AnimatePlugin.MarkerPlugin',
        ntype    : 'plugin-test-marker',
        marker   : null
    }
}
MarkerPlugin = Neo.setupClass(MarkerPlugin);

class CardItem extends Component {
    static config = {
        className: 'Test.Unit.List.AnimatePlugin.CardItem',
        cls      : ['test-animate-card']
    }
}
CardItem = Neo.setupClass(CardItem);

class CardList extends ComponentList {
    static config = {
        className  : 'Test.Unit.List.AnimatePlugin.CardList',
        itemHeight : 126,
        itemTagName: 'div',
        // key-stable item ids (the FM roster consumer shape: durable agentId keys)
        useInternalId: false
    }

    /**
     * The calendar-List sibling pattern: create once, reuse by index on later passes.
     * @param {Object} record
     * @param {Number} index
     * @returns {Object[]}
     */
    createItemContent(record, index) {
        let me    = this,
            items = me.items || [],
            comp  = items[index],

        config = {
            id  : me.getComponentId(index),
            text: record.name
        };

        if (comp) {
            comp.setSilent(config)
        } else {
            items[index] = comp = Neo.create({
                module  : CardItem,
                appName : me.appName,
                parentId: me.id,
                windowId: me.windowId,
                ...config
            })
        }

        me.items       = items;
        me.updateDepth = 2;

        return [comp.createVdomReference()]
    }
}
CardList = Neo.setupClass(CardList);

// neutral fixture identities — never real maintainer names or statuses
const rosterData = () => [
    {id: 1, name: 'alpha',   online: true},
    {id: 2, name: 'bravo',   online: true},
    {id: 3, name: 'charlie', online: false},
    {id: 4, name: 'delta',   online: true},
    {id: 5, name: 'echo',    online: false}
];

let runId = 0;

/**
 * One constructed fixture: a store-fed list carrying the Animate plugin with deterministic
 * geometry (applyGeometry replaces the mount-time getDomRect pass — mount never runs here unless
 * `mounted` asks for it: an update's promise parks until the owner is mounted, and the measured
 * mode settles on that promise).
 */
async function createFixture({listClass = PlainList, listConfig = {}, mounted = false, pluginConfig = {}, storeConfig = {}, rect = {width: 935, height: 400}}) {
    runId++;

    const store = Neo.create(RosterStore, {
        autoInitRecords: true,
        ...storeConfig,
        data           : rosterData()
    });

    const list = Neo.create(listClass, {
        appName,
        id     : `test-animate-list-${runId}`,
        store,
        plugins: [{module: Animate, itemMargin: 10, transitionDuration: 50, ...pluginConfig}],
        ...listConfig
    });

    const plugin = list.getPlugin('list-animate');

    await list.initVnode();

    plugin.applyGeometry(rect);
    list.createItems();
    await list.timeout(60);

    if (mounted) {
        list.mounted = true;
        await list.timeout(60)
    }

    return {list, plugin, store}
}

function itemNodes(list) {
    return list.getVdomRoot().cn.filter(Boolean)
}

function transformOf(list, recordId) {
    const
        record = list.store.get(recordId),
        node   = itemNodes(list).find(node => node.id === list.getItemId(record));

    return node?.style?.transform
}

test.describe('Neo.list.plugin.Animate', () => {

    test('fixed-mode geometry matches the shipped formula', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});

        expect(plugin.hasFixedItemWidth).toBe(true);
        expect(plugin.columns).toBe(3);            // floor(935 / 300)
        expect(plugin.rows).toBe(3);               // floor(400 / 126)
        expect(list.itemWidth).toBe(300);          // fixed mode never rewrites the owner width

        list.destroy()
    });

    test('fluid mode derives columns and writes the owner width — the measured cockpit fixture', async () => {
        const {list, plugin} = await createFixture({
            pluginConfig: {itemMargin: 9, minItemWidth: 420},
            rect        : {width: 903, height: 275}
        });

        expect(plugin.hasFixedItemWidth).toBe(false);
        expect(plugin.columns).toBe(2);            // floor((903 - 9) / (420 + 9))
        expect(list.itemWidth).toBe(438);          // floor((903 - 3 * 9) / 2) — outer margins included
        expect(plugin.rows).toBe(2);

        // a narrow pane floors at one column, never zero
        plugin.applyGeometry({width: 200, height: 275});
        expect(plugin.columns).toBe(1);
        expect(list.itemWidth).toBe(182);          // floor((200 - 2 * 9) / 1)

        // a wide pane earns the third column
        plugin.applyGeometry({width: 1400, height: 275});
        expect(plugin.columns).toBe(3);            // floor((1400 - 9) / 429)
        expect(list.itemWidth).toBe(454);          // floor((1400 - 4 * 9) / 3)

        list.destroy()
    });

    test('construct inserts the containing-block + transition rules and marks the owner', async () => {
        insertedRules.length = 0;

        const {list} = await createFixture({listConfig: {itemWidth: 300}});

        expect(list.cls).toContain('neo-animated-list');
        expect(insertedRules).toContain(`#${list.id} {position:relative}`);
        expect(insertedRules).toContain(`#${list.id} .neo-list-item {transition: opacity 50ms ease-in-out, transform 50ms ease-in-out}`);

        deletedRules.length = 0;
        const {id} = list;
        list.destroy();

        expect(deletedRules).toContain(`#${id}`);
        expect(deletedRules).toContain(`#${id} .neo-list-item`)
    });

    test('items render absolutely positioned at their grid slots', async () => {
        const {list} = await createFixture({listConfig: {itemWidth: 300}});

        // columns = 3, margin 10: index 0 → (10, 10) · index 1 → (320, 10) · index 3 → (10, 146)
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 4)).toBe('translate(10px, 146px)');

        const node = itemNodes(list)[0];
        expect(node.style.position).toBe('absolute');
        expect(node.style.height).toBe('126px');
        expect(node.style.width).toBe('300px');

        list.destroy()
    });

    test('an owner resize delivery reflows every rendered item — no rebuild', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});

        const nodesBefore = itemNodes(list);
        expect(nodesBefore).toHaveLength(5);
        expect(plugin.columns).toBe(3);

        // shrink: 620px only fits two 300px columns → index 2 wraps to row 1
        plugin.onOwnerResize({rect: {width: 620, height: 400}});

        expect(plugin.columns).toBe(2);
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 3)).toBe('translate(10px, 146px)');

        // the same vdom nodes were moved, not recreated
        expect(itemNodes(list)).toHaveLength(5);
        itemNodes(list).forEach((node, index) => expect(node).toBe(nodesBefore[index]));

        list.destroy()
    });

    test('a fluid resize rewrites the owner width onto every item', async () => {
        const {list, plugin} = await createFixture({
            pluginConfig: {minItemWidth: 300},
            rect        : {width: 935, height: 400}
        });

        expect(plugin.columns).toBe(2);            // floor((935 - 10) / 310)
        expect(list.itemWidth).toBe(452);          // floor((935 - 3 * 10) / 2)

        plugin.onOwnerResize({rect: {width: 1300, height: 400}});

        expect(plugin.columns).toBe(4);            // floor((1300 - 10) / 310)
        expect(list.itemWidth).toBe(312);          // floor((1300 - 5 * 10) / 4)
        itemNodes(list).forEach(node => expect(node.style.width).toBe('312px'));

        list.destroy()
    });

    test('a rect-less resize delivery is a no-op', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});
        const columns        = plugin.columns;

        plugin.onOwnerResize({});
        plugin.onOwnerResize(null);

        expect(plugin.columns).toBe(columns);
        list.destroy()
    });

    test('component-list sort keeps the component instances and translates them', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}});

        const instancesBefore = new Set(list.items);
        expect(instancesBefore.size).toBe(5);

        // component-list item ids are index-coupled (`${listId}__${index}`) and mid-transition
        // they still carry the PRE-sort order — the settle pass re-normalizes them afterwards.
        // vdom node OBJECTS are disposable descriptors in Neo (update passes may recreate them),
        // so the witnesses anchor on the stable li ids, and component continuity is asserted on
        // the instances below.
        const byId = index => itemNodes(list).find(node => node.id === `${list.id}__${index}`);

        store.sorters = [{property: 'name', direction: 'DESC'}];
        await list.timeout(20);

        // geometry mid-transition (columns = 3, margin 10): Vega's li (created at index 4) now
        // targets slot 0; Ada's li (index 0) dropped to the last slot (column 1, row 1)
        expect(byId(4).style.transform).toBe('translate(10px, 10px)');
        expect(byId(0).style.transform).toBe('translate(320px, 146px)');

        // identity: the exact same component instances survive the sort
        expect(list.items).toHaveLength(5);
        list.items.forEach(item => expect(instancesBefore.has(item)).toBe(true));

        // after the settle pass (transitionDuration → createItems), id-based lookups agree with
        // the same geometry against the re-normalized vdom
        await list.timeout(150);
        expect(transformOf(list, 5)).toBe('translate(10px, 10px)');

        list.destroy()
    });

    test('filtering fades removed items out and re-entering items in', async () => {
        const {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}});

        store.filters = [{property: 'online', operator: '===', value: true}];
        await list.timeout(55);

        // during the transition the filtered-out nodes fade (opacity 0), then the settle pass
        // (triggerTransitionCallback → createItems) drops them from the vdom
        await list.timeout(120);
        expect(itemNodes(list)).toHaveLength(3);

        // clearing the filter re-enters the two offline records
        store.getFilter('online').disabled = true;
        await list.timeout(200);
        expect(itemNodes(list)).toHaveLength(5);

        list.destroy()
    });

    test('mount registers the owner with the ResizeObserver addon, destroy unregisters', async () => {
        const
            calls = [],
            prior = Neo.currentWorker.getAddon;

        try {
            Neo.currentWorker.getAddon = async () => ({
                register  : data => calls.push({op: 'register',   ...data}),
                unregister: data => calls.push({op: 'unregister', ...data})
            });

            const {list} = await createFixture({listConfig: {itemWidth: 300}});

            list.mounted = true;
            await list.timeout(20);

            expect(calls.some(call => call.op === 'register' && call.id === list.id && call.componentId === list.id)).toBe(true);

            const {id} = list;
            list.destroy();
            await expect.poll(() => calls.some(call => call.op === 'unregister' && call.id === id && call.componentId === id)).toBe(true)
        } finally {
            Neo.currentWorker.getAddon = prior
        }
    });

    test('a missing ResizeObserver addon degrades to mount-time geometry without throwing', async () => {
        const prior = Neo.currentWorker.getAddon;

        try {
            Neo.currentWorker.getAddon = async () => {
                throw new Error('addon unavailable')
            };

            const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});

            await expect(plugin.addResizeObserver(true)).resolves.toBeUndefined();
            expect(plugin.columns).toBe(3);

            list.destroy()
        } finally {
            Neo.currentWorker.getAddon = prior
        }
    });

    test('a narrow fixed rect floors at one column — positions stay finite', async () => {
        const {list, plugin} = await createFixture({
            listConfig: {itemWidth: 300},
            rect      : {width: 200, height: 400}
        });

        expect(plugin.columns).toBe(1);                       // never floor(200/300) = 0
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(10px, 146px)');
        itemNodes(list).forEach(node => expect(node.style.transform).not.toContain('NaN'));

        list.destroy()
    });

    test('a tiny fluid rect floors both the column count and the item width', async () => {
        const {list, plugin} = await createFixture({
            pluginConfig: {itemMargin: 9, minItemWidth: 420},
            rect        : {width: 10, height: 400}
        });

        expect(plugin.columns).toBe(1);
        expect(list.itemWidth).toBe(1);                       // floor((10 - 18) / 1) would be negative
        itemNodes(list).forEach(node => {
            expect(node.style.width).toBe('1px');
            expect(node.style.transform).not.toContain('NaN')
        });

        list.destroy()
    });

    test('invalid minItemWidth values are refused and the previous value survives', async () => {
        const {list, plugin} = await createFixture({
            pluginConfig: {minItemWidth: 300},
            rect        : {width: 935, height: 400}
        });

        for (const bad of [-5, 0, NaN, Infinity, 'wide']) {
            plugin.minItemWidth = bad;
            expect(plugin.minItemWidth).toBe(300)
        }

        plugin.minItemWidth = null;                           // fixed-mode opt-out stays legal
        expect(plugin.minItemWidth).toBeNull();

        list.destroy()
    });

    test('outerMargin: 0 aligns edge items flush to both rails while keeping internal itemMargin gutters', async () => {
        // 2 columns at minItemWidth 410 + 10px internal gutter = 830px exact fit with outerMargin: 0
        const {list, plugin} = await createFixture({
            pluginConfig: {itemMargin: 10, minItemWidth: 410, outerMargin: 0},
            rect        : {width: 830, height: 400}
        });

        expect(plugin.columns).toBe(2);
        expect(list.itemWidth).toBe(410);

        const nodes = itemNodes(list);

        expect(nodes[0].style.transform).toBe('translate(0px, 0px)');       // col 0, row 0 flush
        expect(nodes[1].style.transform).toBe('translate(420px, 0px)');     // 410 + 10 gutter; right edge = 830
        expect(nodes[2].style.transform).toBe('translate(0px, 136px)');     // 126 + 10 row gutter
        expect(nodes[3].style.transform).toBe('translate(420px, 136px)');
        expect(nodes[0].style.width).toBe('410px');

        // Narrower by 1px (829) drops to 1 full-width column (829px) flush on both edges
        plugin.onOwnerResize({rect: {width: 829, height: 400}});
        expect(plugin.columns).toBe(1);
        expect(list.itemWidth).toBe(829);
        expect(itemNodes(list)[0].style.transform).toBe('translate(0px, 0px)');

        list.destroy()
    });

    test('outerMargin supports custom positive edges, runtime reflow, reset to null, narrow clamping, and rejects invalid values', async () => {
        const {list, plugin} = await createFixture({
            pluginConfig: {itemMargin: 10, minItemWidth: 400, outerMargin: 3},
            rect        : {width: 816, height: 400}
        });

        // 816 - 2*3 - 10 = 800 / 2 = 400
        expect(plugin.columns).toBe(2);
        expect(list.itemWidth).toBe(400);
        expect(itemNodes(list)[0].style.transform).toBe('translate(3px, 3px)');
        expect(itemNodes(list)[1].style.transform).toBe('translate(413px, 3px)');   // 3 + 400 + 10; right = 813 = 816 - 3

        // Runtime reset to null restores itemMargin (10) on outer edges: 816 < 400*2 + 30 -> 1 col of 796
        plugin.outerMargin = null;
        expect(plugin.outerMargin).toBeNull();
        expect(plugin.columns).toBe(1);
        expect(list.itemWidth).toBe(796);
        expect(itemNodes(list)[0].style.transform).toBe('translate(10px, 10px)');

        // Runtime switch to 0 re-expands to 2 columns flush to the rail
        plugin.outerMargin = 0;
        expect(plugin.columns).toBe(2);
        expect(list.itemWidth).toBe(403);
        expect(itemNodes(list)[0].style.transform).toBe('translate(0px, 0px)');

        // Invalid values are refused and previous valid value (0) survives
        const priorError = console.error;
        console.error = () => {};

        try {
            for (const bad of [-1, -10, NaN, Infinity, '0']) {
                plugin.outerMargin = bad;
                expect(plugin.outerMargin).toBe(0)
            }
        } finally {
            console.error = priorError
        }

        // Narrow pane with large outerMargin clamps cleanly without NaN or <= 0 width
        plugin.outerMargin = 20;
        plugin.onOwnerResize({rect: {width: 10, height: 400}});
        expect(plugin.columns).toBe(1);
        expect(list.itemWidth).toBe(1);
        expect(itemNodes(list)[0].style.transform).toBe('translate(20px, 20px)');

        list.destroy()
    });

    test('raw-record stores (autoInitRecords: false) reflow exactly like records', async () => {
        const {list, plugin} = await createFixture({
            listConfig : {itemWidth: 300},
            storeConfig: {autoInitRecords: false}
        });

        expect(itemNodes(list)).toHaveLength(5);

        plugin.onOwnerResize({rect: {width: 620, height: 400}});

        expect(plugin.columns).toBe(2);
        // every node was re-addressed through getRecordId → getItemId — none silently skipped
        const transforms = itemNodes(list).map(node => node.style.transform);
        expect(transforms[2]).toBe('translate(10px, 146px)'); // index 2 wrapped to row 1
        transforms.forEach(t => expect(t).toMatch(/^translate\(\d+px, \d+px\)$/));

        list.destroy()
    });

    test('component-list filtering settles the component rows against the correct records', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}});

        store.filters = [{property: 'online', operator: '===', value: true}];
        await list.timeout(200);                              // fade + settle (transitionDuration 50)

        expect(itemNodes(list)).toHaveLength(3);
        expect(list.items.slice(0, 3).map(item => item.text)).toEqual(['alpha', 'bravo', 'delta']);

        store.getFilter('online').disabled = true;
        await list.timeout(250);

        expect(itemNodes(list)).toHaveLength(5);
        expect(list.items.map(item => item.text)).toEqual(['alpha', 'bravo', 'charlie', 'delta', 'echo']);

        list.destroy()
    });

    test('a filter pass that swaps the visible set fades the leaving rows and shows the entering ones', async () => {
        const
            {list, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 300}}),
            nodeIds       = Object.fromEntries(store.items.map(record => [record.id, list.getItemId(record)])),
            opacityOf     = id => itemNodes(list).find(node => node.id === nodeIds[id])?.style?.opacity;

        store.filters = [{property: 'online', operator: '===', value: true}];
        await list.timeout(450);                              // fade + settle
        expect(itemNodes(list)).toHaveLength(3);

        // online → offline: alpha, bravo, delta leave while charlie, echo enter — the entering rows
        // are already in the vdom when the leaving ones fade, so an old index names the wrong row
        store.getFilter('online').value = false;
        await list.timeout(120);                              // past the 50ms frame, inside the transition

        expect([1, 2, 4].map(opacityOf)).toEqual([0, 0, 0]);
        expect([3, 5].map(opacityOf)).toEqual([1, 1]);

        list.destroy()
    });

    test('a list rebuilt before the fade frame lands fades no surviving row', async () => {
        const
            {list, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 300}}),
            nodeIds       = Object.fromEntries(store.items.map(record => [record.id, list.getItemId(record)])),
            opacityOf     = id => itemNodes(list).find(node => node.id === nodeIds[id])?.style?.opacity;

        store.filters = [{property: 'online', operator: '===', value: true}];
        list.createItems();                                   // a load or a sort landing inside the 50ms frame
        await list.timeout(120);

        // charlie and echo are gone from the vdom: their old indexes 2 and 4 name delta and nothing
        expect(itemNodes(list)).toHaveLength(3);
        expect([1, 2, 4].map(opacityOf)).not.toContain(0);

        list.destroy()
    });

    test('repeated component sorts target the records actually displayed and settle only the latest intent', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 200}});
        const originalItems = [...list.items], before = [...itemNodes(list)];
        let   settlements   = 0;
        const createItems   = list.createItems.bind(list);
        list.createItems = (...args) => { settlements++; return createItems(...args) };

        store.sorters = [{property: 'name', direction: 'DESC'}];
        await list.timeout(20);
        store.sorters = [{property: 'name', direction: 'ASC'}];
        await list.timeout(20);
        expect(before[0].style.transform).toBe('translate(10px, 10px)');
        expect(before[4].style.transform).toBe('translate(320px, 146px)');
        expect(list.items).toEqual(originalItems);
        await list.timeout(240);
        expect(settlements).toBe(1);
        expect(store.items.map(record => record.id)).toEqual([1, 2, 3, 4, 5]);
        list.destroy()
    });

    test('a replacement load followed by a sort admits current content and newly joined records', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}});
        store.data = [{id: 1, name: 'updated', online: true}, {id: 6, name: 'joined', online: false}];
        store.sorters = [{property: 'name', direction: 'ASC'}];
        await list.timeout(120);
        expect(itemNodes(list)).toHaveLength(2);
        expect(list.items.slice(0, 2).map(item => item.text)).toEqual(['joined', 'updated']);
        list.destroy()
    });

    test('index-pooled addresses resolve the displayed records and components throughout a sort', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 200}});
        store.sorters = [{property: 'name', direction: 'DESC'}];
        await list.timeout(20);
        itemNodes(list).forEach((node, index) => {
            expect(list.getItemRecordId(node.id)).toBe(store.getKey(store.getAt(index)));
            expect(node.cn[0].componentId).toBe(list.getComponentId(index));
            expect(Neo.get(node.cn[0].componentId)).toBe(list.items[index])
        });
        list.destroy()
    });

    for (const [operation, mutate, ids] of [
        ['add', store => store.add({id: 6, name: 'foxtrot', online: true}), [1, 2, 3, 4, 5, 6]],
        ['remove', store => store.remove(3), [1, 2, 4, 5]],
        ['clear', store => store.clear(), []],
        ['replacement', store => { store.data = [{id: 1, name: 'updated', online: true}, {id: 6, name: 'joined', online: false}] }, [1, 6]]
    ]) {
        test(`ordinary ${operation} updates animated component descriptors before the mutation returns`, async () => {
            const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}}),
                slots           = [...list.items];

            try {
                mutate(store);

                const nodes = itemNodes(list);
                expect(nodes, 'membership is current synchronously, before any microtask or frame').toHaveLength(ids.length);
                expect(nodes.map(node => list.getItemRecordId(node.id))).toEqual(ids);
                expect(nodes.map(node => Neo.get(node.cn[0].componentId).text)).toEqual(store.items.map(record => record.name));
                nodes.forEach((node, index) => expect(Neo.get(node.cn[0].componentId)).toBe(list.items[index]));
                // This consumer pools by index: it keeps usable slots, not a record-to-component map.
                nodes.slice(0, Math.min(2, slots.length)).forEach((node, index) => {
                    expect(Neo.get(node.cn[0].componentId)).toBe(slots[index])
                })
            } finally {
                list.destroy()
            }
        })
    }

    for (const listClass of [PlainList, CardList]) {
        test(`${listClass.config.className} publishes record-address metadata with synchronous current membership`, async () => {
            const {list, plugin, store} = await createFixture({listClass, mounted: true, listConfig: {itemWidth: 300}}),
                pool                    = list.items?.slice();

            try {
                store.insert(0, {id: 6, name: 'joined', online: true});
                const nodes = itemNodes(list);
                expect(nodes.map(node => node.id)).toEqual([6, 1, 2, 3, 4, 5].map(key => list.getItemId(list.getRecordId(store.get(key)))));
                const meta = plugin.getMotionMeta();
                expect(meta.rootId).toBe(list.getVdomRoot().id);
                expect(nodes.map(node => node['data-neo-list-record'])).toEqual(store.items.map(record => store.getInternalKey(record)));
                expect(plugin.getMotionMeta()).toEqual(meta);
                if (pool) {
                    pool.forEach((item, index) => expect(list.items[index]).toBe(item));
                    expect(list.items[0].text).toBe('joined')
                }
                expect(nodes.every(node => node.style.opacity !== 0 && node.style.transition !== 'none')).toBe(true);
                expect(nodes[1].style.transform).toBe('translate(320px, 10px)');
                expect(plugin.pendingFilter).toBe(false)
            } finally {
                list.destroy()
            }
        })
    }

    test('an unchanged mutation does no work, while an unmarked same-record load still repaints', async () => {
        const {list, store} = await createFixture({mounted: true, listConfig: {itemWidth: 300}});
        let   rebuilds      = 0, updates = 0;
        const createItems   = list.createItems.bind(list), update = list.update.bind(list);
        list.createItems = (...args) => { rebuilds++; return createItems(...args) };
        list.update = (...args) => { updates++; return update(...args) };
        try {
            store.remove('missing');
            expect({rebuilds, updates}).toEqual({rebuilds: 0, updates: 0});
            store.fire('load', {items: store.items});
            expect(rebuilds).toBe(1)
        } finally {
            list.destroy()
        }
    });

    test('batched same-key replacement publishes new component content when endUpdate returns', async () => {
        const {list, store} = await createFixture({listClass: CardList, mounted: true, listConfig: {itemWidth: 300}}),
            oldRecords      = [...store.items], pool = [...list.items];
        try {
            store.startUpdate();
            store.clear();
            store.add(rosterData().map(row => ({...row, name: `${row.name} replaced`})));
            store.endUpdate();
            expect(itemNodes(list)).toHaveLength(5);
            store.items.forEach((record, index) => {
                expect(record).not.toBe(oldRecords[index]);
                expect(list.items[index]).toBe(pool[index]);
                expect(list.items[index].text).toBe(`${rosterData()[index].name} replaced`)
            })
        } finally {
            list.destroy()
        }
    });

    test('sorting retains spare pooled components for the next membership change and owner teardown', async () => {
        const {list, store} = await createFixture({listClass: CardList, mounted: true, listConfig: {itemWidth: 300}});
        let spare;
        try {
            store.add({id: 6, name: 'spare', online: true});
            spare = list.items[5];
            store.remove(6);
            store.sorters = [{property: 'name', direction: 'DESC'}];
            expect(list.items, 'sorting cannot orphan an unused owned pool slot').toContain(spare);
            store.add({id: 7, name: 'joined', online: true});
            expect(list.items).toContain(spare);
            expect(list.items.slice(0, store.count).map(item => item.text)).toEqual(store.items.map(record => record.name))
        } finally {
            list.destroy()
        }
        expect(spare.isDestroyed).toBe(true)
    });

    test('destroying an owner during entry prevents deferred repaint', async () => {
        const {list, store} = await createFixture({mounted: true, listConfig: {itemWidth: 300}});
        store.add({id: 6, name: 'joined', online: true});
        list.destroy();
        let updates = 0;
        list.update = () => { updates++ };
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(updates).toBe(0)
    });

    test('native metadata composes the owner hook and plugin destruction restores it', async () => {
        const original     = function () { return {consumerId: this.id} },
            {list, plugin} = await createFixture({listConfig: {itemWidth: 300, getVdomUpdateMeta: original}}),
            released       = [];
        try {
            expect(list.getVdomUpdateMeta()).toEqual({consumerId: list.id, listMotion: plugin.getMotionMeta()});
            plugin.motionAddon = {unregister: data => released.push(data)};
            plugin.motionToken = 'owned-registration';
            plugin.motionWindowId = 1;
            plugin.destroy();
            expect(list.getVdomUpdateMeta).toBe(original);
            expect(released).toEqual([{id: list.id, token: 'owned-registration', windowId: 1}])
        } finally {
            list.destroy()
        }
    });

    for (const outcome of ['destroyed', 'departed', 'unreachable', 'failure']) {
        test(`native retirement handles ${outcome} without losing unexpected failures`, async () => {
            const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}}),
                worker           = Neo.currentWorker, windowId = `motion-retire-${outcome}`,
                reason           = outcome === 'destroyed' ? Neo.isDestroyed : Object.assign(new Error(outcome), {
                    code: outcome === 'failure' ? 'TEST_FAILURE' : 'NEO_DEAD_PORT'
                }),
                originalError = console.error, originalDeparture = worker.isDeparture, errors = [];
            console.error = (...args) => errors.push(args);
            worker.isDeparture = (error, id) => error === reason && id === windowId && outcome === 'departed';
            try {
                plugin.motionAddon = {unregister: () => Promise.reject(reason)};
                plugin.motionToken = 'retiring';
                plugin.motionWindowId = windowId;
                const retirement = plugin.disconnectMotion();
                plugin.motionWindowId = 'next-window';
                plugin.destroy();
                await retirement;
                expect(errors).toEqual(['destroyed', 'departed'].includes(outcome) ? [] : [['Unable to release list motion', reason]])
            } finally {
                console.error = originalError;
                worker.isDeparture = originalDeparture;
                list.destroy()
            }
        })
    }

    test('native registration follows window changes and unmount/remount through owner configs', async () => {
        const {list, plugin} = await createFixture({mounted: true, listConfig: {itemWidth: 300}}),
            events           = [];
        plugin.connectMotion = () => events.push(`connect:${list.windowId}`);
        plugin.disconnectMotion = () => events.push('disconnect');
        try {
            list.windowId = 'motion-window-a';
            expect(events.at(-1)).toBe('connect:motion-window-a');
            list.mounted = false;
            expect(events.at(-1)).toBe('disconnect');
            list.windowId = 'motion-window-b';
            expect(events.at(-1)).toBe('disconnect');
            list.mounted = true;
            expect(events.at(-1)).toBe('connect:motion-window-b')
        } finally {
            list.destroy()
        }
    });

    test('a later metadata wrapper can keep calling its predecessor after Animate is removed', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300, getVdomUpdateMeta() { return {consumerId: this.id} }}}),
            predecessor      = list.getVdomUpdateMeta;
        list.getVdomUpdateMeta = () => ({...predecessor(), laterConsumer: true});
        try {
            plugin.destroy();
            expect(list.getVdomUpdateMeta()).toEqual({consumerId: list.id, laterConsumer: true})
        } finally {
            list.destroy()
        }
    });

    for (const [operation, interrupt] of [
        ['sort', ({store}) => { store.sorters = [{property: 'name', direction: 'DESC'}] }],
        ['filter', ({store}) => { store.filters = [{property: 'online', value: true}] }],
        ['resize', ({plugin}) => plugin.onOwnerResize({rect: {width: 600, height: 400}})],
        ['record edit', ({store}) => { store.get(6).name = 'edited' }]
    ]) {
        test(`${operation} after a mutation keeps current descriptors and geometry for native presentation`, async () => {
            const fixture             = await createFixture({mounted: true, listConfig: {itemWidth: 300}}),
                {list, store, plugin} = fixture;
            try {
                store.add({id: 6, name: 'joined', online: true});
                interrupt(fixture);
                await list.timeout(180);
                expect(itemNodes(list)).toHaveLength(store.count);
                itemNodes(list).forEach((node, index) => {
                    const {x, y} = plugin.getItemPosition(store.getAt(index), index);
                    expect(node.style.opacity).not.toBe(0);
                    expect(node.style.transition).not.toBe('none');
                    expect(node.style.transform).toBe(`translate(${x}px, ${y}px)`)
                })
            } finally {
                list.destroy()
            }
        })
    }

    test('an ordinary component load rebuilds synchronously and leaves no queued rebuild after destroy', async () => {
        const {list, store} = await createFixture({listClass: CardList, listConfig: {itemWidth: 300}});
        let   rebuilds      = 0;
        list.createItems = () => { rebuilds++ };
        store.data = [{id: 1, name: 'replacement', online: true}];
        const beforeDestroy = rebuilds;
        list.destroy();
        await Promise.resolve();
        expect(beforeDestroy, 'replacement reaches the original owner synchronously').toBeGreaterThan(0);
        expect(rebuilds, 'destroy is followed by no deferred coarse-load work').toBe(beforeDestroy)
    });

    test('a list destroyed inside a transition takes its settle timer with it', async () => {
        const {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 300}});

        store.filters = [{property: 'online', operator: '===', value: true}];
        await list.timeout(120);                              // the settle timer is armed, the transition runs

        const
            armed   = plugin.transitionTimeoutId,
            cleared = [],
            prior   = globalThis.clearTimeout;

        expect(armed).toBeTruthy();

        // left armed, it fires on a plugin without an owner — inside whichever test runs next
        globalThis.clearTimeout = id => {cleared.push(id); prior(id)};

        try {
            list.destroy()
        } finally {
            globalThis.clearTimeout = prior
        }

        expect(cleared).toContain(armed)
    });

    test('base-list sort translates items to their sorted slots and settles the vdom order after transitionDuration (#2814)', async () => {
        const {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 150}});

        store.sorters = [{property: 'name', direction: 'DESC'}];
        await list.timeout(80);                               // past the 50ms frame, inside transitionDuration

        // echo (id 5) moves to slot 0 (10, 10); alpha (id 1) moves to slot 4 (320, 146)
        expect(transformOf(list, 5)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 1)).toBe('translate(320px, 146px)');

        // after transitionDuration settles via createItems(), vdom.cn order matches sorted store order
        await list.timeout(160);
        expect(itemNodes(list).map(node => plugin.renderedRecords.get(node).id)).toEqual([5, 4, 3, 2, 1]);
        expect(transformOf(list, 5)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 1)).toBe('translate(320px, 146px)');

        list.destroy()
    });

    test('sorting a base list while a filter transition is in flight preserves leaving fade-outs and settles once to the filtered+sorted set (#2814)', async () => {
        const
            {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 200}}),
            nodeIds               = Object.fromEntries(store.items.map(record => [record.id, list.getItemId(record)])),
            opacityOf             = id => itemNodes(list).find(node => node.id === nodeIds[id])?.style?.opacity;

        let   settlements = 0;
        const createItems = list.createItems.bind(list);
        list.createItems = (...args) => { settlements++; return createItems(...args) };

        // Start a filter (keeps id 1, 2, 4; removes 3, 5)
        store.filters = [{property: 'online', operator: '===', value: true}];
        await list.timeout(80);                               // filter's 50ms frame has fired; transitionTimeoutId is armed

        expect(plugin.transitionTimeoutId).toBeTruthy();
        expect([3, 5].map(opacityOf)).toEqual([0, 0]);

        // Trigger a sort while the filter transition is still in flight
        store.sorters = [{property: 'name', direction: 'DESC'}];
        await list.timeout(80);                               // sort's 50ms frame has fired

        // Leaving items (3, 5) stay at opacity 0 while surviving items (4, 2, 1) translate to sorted slots
        expect([3, 5].map(opacityOf)).toEqual([0, 0]);
        expect([4, 2, 1].map(opacityOf)).toEqual([1, 1, 1]);
        expect(transformOf(list, 4)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 1)).toBe('translate(630px, 10px)');

        // Wait for settle pass: only one createItems() runs and vdom.cn settles to [4, 2, 1]
        await list.timeout(260);
        expect(settlements).toBe(1);
        expect(itemNodes(list).map(node => plugin.renderedRecords.get(node).id)).toEqual([4, 2, 1]);

        list.destroy()
    });

    test('sorting a base list inside the first 50ms window of a filter coalesces into a single frame and settle pass (#2814)', async () => {
        const
            {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 150}}),
            nodeIds               = Object.fromEntries(store.items.map(record => [record.id, list.getItemId(record)])),
            opacityOf             = id => itemNodes(list).find(node => node.id === nodeIds[id])?.style?.opacity;

        let   settlements = 0;
        const createItems = list.createItems.bind(list);
        list.createItems = (...args) => { settlements++; return createItems(...args) };

        // Trigger filter and sort back-to-back within the same tick (before the 50ms frame)
        store.filters = [{property: 'online', operator: '===', value: true}];
        store.sorters = [{property: 'name', direction: 'DESC'}];

        await list.timeout(80);
        expect([3, 5].map(opacityOf)).toEqual([0, 0]);
        expect(transformOf(list, 4)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 1)).toBe('translate(630px, 10px)');

        await list.timeout(200);
        expect(settlements).toBe(1);
        expect(itemNodes(list).map(node => plugin.renderedRecords.get(node).id)).toEqual([4, 2, 1]);

        list.destroy()
    });

    test('a no-op base-list sort when no filter transition is in flight triggers no update() and no createItems() (#2814)', async () => {
        const {list, plugin, store} = await createFixture({listConfig: {itemWidth: 300}, pluginConfig: {transitionDuration: 150}});

        let   updates     = 0,
              settlements = 0;
        const update      = list.update.bind(list),
              createItems = list.createItems.bind(list);

        list.update      = (...args) => { updates++;     return update(...args) };
        list.createItems = (...args) => { settlements++; return createItems(...args) };

        // Store is already ordered by id ASC [1, 2, 3, 4, 5]
        store.sorters = [{property: 'id', direction: 'ASC'}];
        await list.timeout(250);

        expect(updates).toBe(0);
        expect(settlements).toBe(0);
        expect(plugin.transitionTimeoutId).toBeNull();
        expect(itemNodes(list).map(node => plugin.renderedRecords.get(node).id)).toEqual([1, 2, 3, 4, 5]);

        list.destroy()
    })
});

// The measured mode reads the items through the owner's getNaturalRect — their inline height released; the
// harness answers it from this map, keyed by record id, 78px for every record it does not name. Installed
// as the list's own method, so `this` is the list and an item id resolves back to its record.
const measuredHeights = new Map();

const measuredRects = async function(ids) {
    const list = this;

    // the single-id read is the owner's own rect (the mount-time geometry pass)
    if (!Array.isArray(ids)) {
        return {height: 400, width: 935}
    }

    return ids.map(id => {
        const record = list.store.items.find(item => list.getItemId(list.getRecordId(item)) === id);

        return {height: measuredHeights.get(record?.id) ?? 78, width: 300}
    })
};

// A plain rect read, as a real DOM answers it: an item that carries an inline height reports that height,
// never its content's. Installed as getDomRect, so a plugin that measured through it would be answered with
// its own last write and the row would never change again — the grow-and-shrink arm then stops at 78.
const writtenRects = async function(ids) {
    const list    = this,
          natural = await measuredRects.call(list, ids);

    if (!Array.isArray(ids)) {
        return natural
    }

    return ids.map((id, index) => {
        const written = parseFloat(itemNodes(list).find(node => node.id === id)?.style?.height);

        return Number.isFinite(written) ? {height: written, width: 300} : natural[index]
    })
};

const measuredConfig = () => ({listConfig: {getDomRect: writtenRects, getNaturalRect: measuredRects, itemHeight: null, itemWidth: 300}, mounted: true, pluginConfig: {measureItemHeight: true}});

// A rect read that does not answer until the test says so — the controlled interleavings: every item
// read parks its resolver here (the owner's own rect still answers at once), and `answer(i, height)`
// lets read `i` land with one height for every item, in whatever order the arm chooses.
const pendingReads = [];

const deferredRects = function(ids) {
    if (!Array.isArray(ids)) {
        return Promise.resolve({height: 400, width: 935})
    }

    return new Promise(resolve => pendingReads.push({count: ids.length, resolve}))
};

const answer = (index, height) => {
    const read = pendingReads.at(index);
    read.resolve(Array.from({length: read.count}, () => ({height, width: 300})))
};

const deferredConfig = () => ({listConfig: {getDomRect: deferredRects, getNaturalRect: deferredRects, itemHeight: null, itemWidth: 300}, mounted: true, pluginConfig: {measureItemHeight: true}});

test.describe('Neo.list.plugin.Animate — measured row height', () => {
    test.beforeEach(() => measuredHeights.clear());

    /**
     * @summary Runs `fn` and returns what the Animate guard complained about while it ran.
     *
     * `console.error` is the whole process's, and one worker runs many spec files, so the capture sees messages
     * this arm never caused — a wedge watchdog is a five-second timer armed by whichever component was updating
     * when it started. Only the guard's own messages decide a question about the guard.
     * @param {Function} fn
     * @returns {Promise<String[]>}
     */
    async function captureGuardErrors(fn) {
        const captured = [],
              prior    = console.error;

        console.error = (...args) => captured.push(String(args[0]));

        try {
            await fn()
        } finally {
            console.error = prior
        }

        // The guard names itself; a blacklist of everything else would grow with every new logger in the process
        return captured.filter(message => message.includes('list.plugin.Animate'))
    }

    test('the guard admits itemHeight null with measureItemHeight, and refuses it without', async () => {
        const admitted = await captureGuardErrors(async () => {
            const {list} = await createFixture(measuredConfig());
            list.destroy()
        });

        expect(admitted, 'a measured config draws no complaint').toEqual([]);

        const refused = await captureGuardErrors(async () => {
            const {list: bare} = await createFixture({listConfig: {getDomRect: measuredRects, itemHeight: null, itemWidth: 300}});
            bare.destroy()
        });

        expect(refused.some(message => message.includes('measureItemHeight')), 'itemHeight null without it is refused').toBe(true)
    });

    test('an error from elsewhere in the process does not decide this guard', async () => {
        const admitted = await captureGuardErrors(async () => {
            const {list} = await createFixture(measuredConfig());

            // What another spec file's wedge watchdog looks like from inside this window
            console.error('vdom update wedged: "a-component-from-another-spec" has been in-flight for over 5000ms.');

            list.destroy()
        });

        expect(admitted, 'only the guard\'s own messages decide it').toEqual([])
    });

    test('the settle pass measures the tallest item into rowHeight, positions by it, sizes every item to it and reveals; the first pass was hidden and height-less', async () => {
        measuredHeights.set(2, 110);                        // one taller card decides the row

        const {list, plugin} = await createFixture(measuredConfig());

        expect(plugin.hasFixedItemHeight).toBe(false);
        expect(plugin.measuresItemHeight).toBe(true);
        expect(plugin.rowHeight).toBe(110);
        expect(plugin.rows).toBe(3);                        // floor(400 / 110)

        // columns = 3, margin 10: row 1 sits at y = 10 + 110 + 10
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 4)).toBe('translate(10px, 130px)');

        itemNodes(list).forEach(node => {
            expect(node.style.height,     'every item takes the row height, the short ones too').toBe('110px');
            expect(node.style.visibility, 'the measurement revealed it').toBeUndefined()
        });

        // a rebuild after the measurement: the new item is born with the row height, and visible
        const rebuilt = list.createItem(list.store.getAt(0), 0);
        expect(rebuilt.style.height).toBe('110px');
        expect(rebuilt.style.visibility).toBeUndefined();

        // the first pass, replayed: no row height yet → hidden, and no height
        plugin.measuredRowHeight = null;
        const item = list.createItem(list.store.getAt(0), 0);
        expect(item.style.visibility).toBe('hidden');
        expect(item.style.height).toBeUndefined();

        list.destroy()
    });

    test('a record change that wraps grows the row as a reposition; an equal measurement repositions nothing; a resize that unwraps shrinks it back', async () => {
        const {list, plugin, store} = await createFixture(measuredConfig());

        let   repositions = 0;
        const reposition  = plugin.repositionItems;
        plugin.repositionItems = function(...args) { repositions++; return reposition.apply(this, args) };

        expect(plugin.rowHeight).toBe(78);

        await plugin.measureRows();
        expect(repositions, 'an equal measurement repositions nothing').toBe(0);

        measuredHeights.set(2, 140);
        store.get(2).name = 'charlie, wrapping onto a second line';
        await list.timeout(60);

        expect(plugin.rowHeight).toBe(140);
        expect(repositions).toBe(1);
        expect(transformOf(list, 4)).toBe('translate(10px, 160px)');
        expect(itemNodes(list)).toHaveLength(5);
        itemNodes(list).forEach(node => expect(node.style.height, 'every item grows with the row').toBe('140px'));

        measuredHeights.clear();                            // wider items unwrap
        plugin.onOwnerResize({rect: {width: 935, height: 400}});
        await list.timeout(60);

        expect(plugin.rowHeight, 'the row shrinks back — the read released the 140px the plugin wrote').toBe(78);
        expect(repositions, 'the resize reflow and the measurement').toBe(3);
        expect(transformOf(list, 4)).toBe('translate(10px, 98px)');
        itemNodes(list).forEach(node => expect(node.style.height, 'every item shrinks with the row').toBe('78px'));

        list.destroy()
    });

    test('fixed mode never measures: rowHeight is the owner itemHeight and the items carry it inline', async () => {
        let reads = 0;

        const countedRects = async function(ids) { Array.isArray(ids) && reads++; return measuredRects.call(this, ids) };

        const {list, plugin} = await createFixture({
            listConfig: {getDomRect: countedRects, getNaturalRect: countedRects, itemWidth: 300},
            mounted   : true
        });

        expect(plugin.hasFixedItemHeight).toBe(true);
        expect(plugin.measuresItemHeight).toBe(false);
        expect(plugin.rowHeight).toBe(126);
        expect(reads, 'no item rect was ever read').toBe(0);
        itemNodes(list).forEach(node => expect(node.style.height).toBe('126px'));

        list.destroy()
    });

    test('a runtime switch: itemHeight null + measureItemHeight true measures and sizes the items; a fixed itemHeight again restores the fixed heights', async () => {
        measuredHeights.set(3, 96);

        const {list, plugin} = await createFixture({listConfig: {getDomRect: writtenRects, getNaturalRect: measuredRects, itemWidth: 300}, mounted: true});

        list.itemHeight          = null;
        plugin.measureItemHeight = true;
        await list.timeout(60);

        expect(plugin.rowHeight).toBe(96);
        itemNodes(list).forEach(node => expect(node.style.height).toBe('96px'));

        list.itemHeight          = 126;
        plugin.measureItemHeight = false;
        await list.timeout(60);

        expect(plugin.rowHeight).toBe(126);
        itemNodes(list).forEach(node => expect(node.style.height).toBe('126px'));

        list.destroy()
    });

    test('fixed mode follows a live itemHeight change: 126 → 200 rebuilds 200px items spaced as 200px rows, no mode toggle involved', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});

        expect(transformOf(list, 4)).toBe('translate(10px, 146px)');

        list.itemHeight = 200;
        list.createItems();
        await list.timeout(20);

        expect(plugin.rowHeight, 'the row height is the owner\'s live height').toBe(200);
        itemNodes(list).forEach(node => expect(node.style.height).toBe('200px'));
        expect(transformOf(list, 4), 'row 1 sits at 10 + 200 + 10').toBe('translate(10px, 220px)');

        plugin.onOwnerResize({rect: {width: 935, height: 400}});

        expect(plugin.rows, 'floor(400 / 200)').toBe(2);
        expect(transformOf(list, 4)).toBe('translate(10px, 220px)');

        list.destroy()
    });

    test('a read still pending across a switch to fixed mode publishes nothing when it lands', async () => {
        pendingReads.length = 0;

        const {list, plugin} = await createFixture(deferredConfig());

        expect(pendingReads.length, 'the settle pass asked for a read').toBeGreaterThan(0);
        expect(plugin.rowHeight, 'no answer yet').toBeNull();

        list.itemHeight          = 126;
        plugin.measureItemHeight = false;
        await list.timeout(60);

        expect(plugin.rowHeight).toBe(126);
        expect(transformOf(list, 4)).toBe('translate(10px, 146px)');

        pendingReads.forEach((read, index) => answer(index, 180));
        await list.timeout(30);

        expect(plugin.rowHeight, 'the stale measured answer did not overwrite the fixed height').toBe(126);
        expect(plugin.measuredRowHeight).toBeNull();
        expect(transformOf(list, 4), 'row 1 never moved').toBe('translate(10px, 146px)');
        itemNodes(list).forEach(node => expect(node.style.height).toBe('126px'));

        list.destroy()
    });

    test('two reads resolving in reverse order: the newer request wins, the older answer is dropped', async () => {
        pendingReads.length = 0;

        const {list, plugin} = await createFixture(deferredConfig());

        pendingReads.forEach((read, index) => answer(index, 78));
        await list.timeout(30);
        expect(plugin.rowHeight, 'the settle reads landed').toBe(78);

        pendingReads.length = 0;

        const older = plugin.measureRows(),
              newer = plugin.measureRows();

        await list.timeout(10);
        expect(pendingReads.length).toBe(2);

        answer(1, 180);                                     // the newer read answers first
        await newer;
        expect(plugin.rowHeight).toBe(180);
        expect(transformOf(list, 4)).toBe('translate(10px, 200px)');

        answer(0, 78);                                      // the older read lands late
        await older;
        expect(plugin.rowHeight, 'the older answer did not win').toBe(180);
        expect(transformOf(list, 4)).toBe('translate(10px, 200px)');

        list.destroy()
    });

    test('orderByRow: false places items column-by-column and floors rows at 1 when container height is shorter than rowHeight', async () => {
        const {list, plugin} = await createFixture({
            listConfig  : {itemWidth: 300},
            pluginConfig: {orderByRow: false},
            rect        : {width: 935, height: 400}
        });

        // rows = floor(400 / 126) = 3, itemWidth = 300, rowHeight = 126, margin = 10
        // index 0 → col 0, row 0 (10, 10)
        // index 1 → col 0, row 1 (10, 146)
        // index 2 → col 0, row 2 (10, 282)
        // index 3 → col 1, row 0 (320, 10)
        // index 4 → col 1, row 1 (320, 146)
        expect(plugin.orderByRow).toBe(false);
        expect(plugin.rows).toBe(3);
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(10px, 146px)');
        expect(transformOf(list, 3)).toBe('translate(10px, 282px)');
        expect(transformOf(list, 4)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 5)).toBe('translate(320px, 146px)');

        // A container shorter than rowHeight (e.g. 80px < 126px) floors rows at 1 — never 0 / NaN
        plugin.onOwnerResize({rect: {width: 935, height: 80}});
        expect(plugin.rows).toBe(1);
        expect(transformOf(list, 1)).toBe('translate(10px, 10px)');
        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 3)).toBe('translate(630px, 10px)');

        list.destroy()
    });

    test('toggling orderByRow at runtime repositions existing rendered items without rebuilding the DOM', async () => {
        const {list, plugin} = await createFixture({listConfig: {itemWidth: 300}});

        const nodesBefore = itemNodes(list);
        expect(plugin.orderByRow).toBe(true);
        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 4)).toBe('translate(10px, 146px)');

        // Switch to column-major (orderByRow: false)
        plugin.orderByRow = false;

        expect(transformOf(list, 2)).toBe('translate(10px, 146px)');
        expect(transformOf(list, 4)).toBe('translate(320px, 10px)');
        itemNodes(list).forEach((node, index) => expect(node).toBe(nodesBefore[index]));

        // Switch back to row-major (orderByRow: true)
        plugin.orderByRow = true;

        expect(transformOf(list, 2)).toBe('translate(320px, 10px)');
        expect(transformOf(list, 4)).toBe('translate(10px, 146px)');
        itemNodes(list).forEach((node, index) => expect(node).toBe(nodesBefore[index]));

        list.destroy()
    })
});

test.describe('Neo.list.plugin.Animate: what a list says about it in toConfig()', () => {
    const lists = [];

    const createList = config => {
        const list = Neo.create(PlainList, {
            appName,
            itemWidth: 300,
            store    : {module: RosterStore, data: rosterData()},
            ...config
        });

        lists.push(list);
        return list
    };

    const read = list => {
        const missing = [],
              data    = JSON.parse(JSON.stringify(list.toConfig({missing})));

        return {data, missing}
    };

    const settle = async list => {
        await expect.poll(() => list.getPlugin('list-animate')).not.toBeNull();

        const plugin = list.getPlugin('list-animate');

        plugin.applyGeometry({width: 935, height: 400});
        return plugin
    };

    test.afterEach(() => {
        lists.splice(0).forEach(list => list.destroy())
    });

    test('animate says the same before its plugin arrives and after the layout', async () => {
        const list   = createList({animate: true, pluginAnimateConfig: {outerMargin: 7}}),
              before = read(list);

        expect(before.data).toMatchObject({animate: true, pluginAnimateConfig: {outerMargin: 7}});
        expect(before.data.plugins).toBeUndefined();

        const plugin    = await settle(list),
              listeners = [...list.domListeners];

        expect(plugin.outerMargin).toBe(7);
        expect(read(list)).toEqual(before);

        // Reading takes nothing away from the live list
        expect(list.plugins).toHaveLength(1);
        expect(list.plugins[0]).toBe(plugin);
        expect(plugin.columns).toBe(3);
        expect(list.domListeners).toEqual(listeners)
    });

    test('a list reopened twice has one plugin of its own each time', async () => {
        const source = createList({animate: true, pluginAnimateConfig: {outerMargin: 7}});

        await settle(source);

        const saved = read(source);
        let   data  = saved.data;

        for (let i = 0; i < 2; i++) {
            const copy   = createList(data),
                  plugin = await settle(copy);

            expect(copy.plugins).toEqual([plugin]);
            expect(plugin.owner).toBe(copy);
            expect(plugin.outerMargin).toBe(7);
            expect(read(copy)).toEqual(saved);

            data = read(copy).data
        }
    });

    test('a plugin somebody wrote keeps its options, without geometry or callbacks of its owner', async () => {
        const list   = createList({plugins: [{module: Animate, outerMargin: 7}]}),
              plugin = await settle(list),
              saved  = read(list);

        plugin.transitionTimeoutId = 1;

        expect(read(list)).toEqual(saved);
        expect(saved.missing).toEqual([]);
        expect(saved.data.animate).toBeUndefined();
        expect(saved.data.plugins).toEqual([{className: 'Neo.list.plugin.Animate', outerMargin: 7}]);

        const copy       = createList(saved.data),
              copyPlugin = await settle(copy);

        expect(copy.plugins).toEqual([copyPlugin]);
        expect(copyPlugin.owner).toBe(copy);
        copy.createItems();
        expect(transformOf(copy, 1)).toBe('translate(7px, 7px)')
    });

    test('a plugin somebody wrote wins over animate and stays in the data', async () => {
        const list = createList({animate: true, plugins: [{module: Animate, outerMargin: 7}]});

        await list.timeout(50);

        expect(list.plugins).toHaveLength(1);
        expect(read(list).data).toMatchObject({
            animate: true,
            plugins: [{className: 'Neo.list.plugin.Animate', outerMargin: 7}]
        })
    });

    test('other plugins stay in their order around the one of animate', async () => {
        const list    = createList({animate: true, plugins: [{module: MarkerPlugin, marker: 'a'}]}),
              animate = await settle(list);

        list.plugins = [...list.plugins, {module: MarkerPlugin, marker: 'b'}];

        expect(list.plugins.indexOf(animate)).toBe(1);
        expect(read(list).data.plugins.map(plugin => plugin.marker)).toEqual(['a', 'b'])
    });

    test('a list without animation names no plugin', () => {
        const {data, missing} = read(createList());

        expect(missing).toEqual([]);
        expect(data.animate).toBeUndefined();
        expect(data.plugins).toBeUndefined()
    });

    test('an item width which the plugin derived is not one somebody chose', async () => {
        const fluid = createList({animate: true, itemWidth: null, pluginAnimateConfig: {minItemWidth: 200}}),
              fixed = createList({animate: true, pluginAnimateConfig: {minItemWidth: 200}});

        await settle(fluid);
        await settle(fixed);

        expect(fluid.itemWidth).toBeGreaterThan(0);
        expect(read(fluid).data.itemWidth).toBeUndefined();
        expect(read(fixed).data.itemWidth).toBe(300)
    });

    test('the plugin stays away from a list which was destroyed or stopped animating meanwhile', async () => {
        const destroyed = createList({animate: true}),
              stopped   = createList({animate: true});

        lists.splice(lists.indexOf(destroyed), 1);
        destroyed.destroy();
        stopped.animate = false;

        await stopped.timeout(50);

        expect(stopped.plugins).toBeNull();
        expect(destroyed.plugins).toBeNull()
    })
});
