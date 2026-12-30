import {setup}        from '../../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import BrowserTools   from '../../../../../src/ai/client/BrowserTools.mjs';
import Button         from '../../../../../src/button/Base.mjs';
import Container      from '../../../../../src/container/Base.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import Transaction    from '../../../../../src/manager/Transaction.mjs';
import WorkspaceSet   from '../../../../../src/dashboard/dock/window/WorkspaceSet.mjs';
import '../../../../../src/manager/Instance.mjs';
import '../../../../../src/manager/Window.mjs';
import '../../../../../src/state/Provider.mjs';

const appName = 'BrowserToolsTest';
setup({appConfig: {name: appName}, neoConfig: {allowAiClientInTests: false, useAiClient: false}});

test.describe('Neo.ai.client.BrowserTools', () => {
    let client, original, roots, groupId, workspaceSet, replacement;

    test.beforeAll(async () => client = (await import('../../../../../src/ai/Client.mjs')).default);
    test.beforeEach(() => {
        const {apps, appsByName, windowConfigs, main, currentWorker} = Neo;
        original = {
            apps, appsByName, windowConfigs,
            addon   : main.addon.WebMcp,
            departed: currentWorker.isWindowDeparted,
            tools   : client.browserTools
        };
        Neo.apps = {};
        Neo.appsByName = {[appName]: []};
        Neo.windowConfigs = {};
        main.addon.WebMcp = {register: async () => true, unregister: async () => true};
        currentWorker.isWindowDeparted = () => false;
        roots = []
    });

    test.afterEach(async () => {
        for (const {windowId} of roots) await client.handleWebMcp({windowId, phase: 'close'});
        if (groupId) Transaction.retireGroup(groupId);
        workspaceSet?.destroy();
        replacement?.destroy();
        groupId = workspaceSet = replacement = null;
        roots.reverse().forEach(root => root.destroy());
        if (!original.tools) {
            client.browserTools?.destroy();
            client.browserTools = null
        }
        Neo.apps = original.apps;
        Neo.appsByName = original.appsByName;
        Neo.windowConfigs = original.windowConfigs;
        if (original.addon === undefined) delete Neo.main.addon.WebMcp;
        else Neo.main.addon.WebMcp = original.addon;
        if (original.departed === undefined) delete Neo.currentWorker.isWindowDeparted;
        else Neo.currentWorker.isWindowDeparted = original.departed
    });

    /**
     * @summary Mount an independent application with a browser reader on the same worker.
     * @param {String} windowId
     * @param {Object} [config]
     * @returns {Promise<Object>}
     */
    async function open(windowId, config = {}) {
        const app = Neo.apps[windowId] = {name: appName, windowId};
        Neo.appsByName[appName].push(app);
        Neo.windowConfigs[windowId] = {webMcp: 'read'};
        const root = app.mainView = Neo.create(Container, {appName, windowId, ...config});
        roots.push(root);
        for (const item of root.down({}, false)) item.mounted = true;
        await client.handleWebMcp({phase: 'open', windowId});
        const {visitId, ready} = client.webMcpVisits.get(windowId);
        expect(ready).toBe(true);
        expect(client.browserTools).toBeInstanceOf(BrowserTools);
        return {root, read: (name, input = {}) => client.handleWebMcp({phase: 'execute', name, input, windowId, visitId})}
    }

    /**
     * @summary Check the exact member sequence and count across whole replies.
     * @param {String} key
     * @param {Object[]} expected
     * @param {Function} readPage
     * @returns {Promise<void>}
     */
    async function expectPages(key, expected, readPage) {
        let offset = 0, count = 0;
        while (offset < expected.length) {
            const page = await readPage(offset), items = page[key];
            expect(JSON.stringify(page).length).toBeLessThanOrEqual(1500);
            expect(page.offset).toBe(offset);
            expect(page.count).toBe(expected.length);
            expect(items.length).toBeGreaterThan(0);
            expect(items).toEqual(expected.slice(offset, offset + items.length));
            offset += items.length;
            expect(page.truncated).toBe(offset < expected.length);
            count++
        }
        expect(count).toBeGreaterThan(1)
    }

    const storeConfig = data => ({module: Store, autoInitRecords: false, data}),
          withStore   = rows => ({stateProvider: {stores: {deals: storeConfig(rows)}}});

    test('pages 43 published Stores without another application’s inventory', async () => {
        const stores       = Object.fromEntries(Array.from({length: 43}, (_, i) => ['store' + i, storeConfig([{id: i}])])),
              {root, read} = await open('local', {stateProvider: {stores}}),
              foreign      = await open('foreign', withStore([{id: 42, detail: 'private'}])),
              storeId      = foreign.root.getStateProvider().getStore('deals').id,
              expected     = Object.values(root.getStateProvider().stores).map(store => ({
                  id: store.id, model: store.model.className, isLoaded: true, count: 1, rootId: root.id, windowId: 'local'
              }));

        expect(expected).toHaveLength(43);
        await expectPages('stores', expected, offset => read('list_stores', {offset}));
        expect(await read('list_stores', {offset: 43})).toMatchObject({stores: [], count: 43, truncated: false});
        for (const offset of [-1, 0.5, '1', 44]) expect(await read('list_stores', {offset})).toBeUndefined();
        expect(await read('list_stores', {windowId: 'foreign'})).toBeUndefined();
        expect(await read('inspect_store', {storeId})).toBeUndefined();
        expect((await foreign.read('inspect_store', {storeId})).items).toEqual([{id: 42, detail: 'private'}])
    });

    test('only complete rows fit, including a 1,500-character final answer', async () => {
        const rows         = Array.from({length: 5}, (_, id) => ({id, text: 'x'.repeat(330)})),
              {root, read} = await open('local', withStore(rows)),
              store        = root.getStateProvider().getStore('deals'),
              inspect      = offset => read('inspect_store', {storeId: store.id, offset, limit: 10});

        await expectPages('items', structuredClone(rows), inspect);
        for (const limit of [0, 1.5, 11]) expect(await read('inspect_store', {storeId: store.id, limit})).toBeUndefined();
        expect(await inspect(6)).toBeUndefined();
        // Size the actual answer, including its generated Store and root ids.
        const row = store.getRow(4);
        row.text = '';
        row.text = 'x'.repeat(1500 - JSON.stringify(await inspect(4)).length);
        const exact = await inspect(4);
        expect(JSON.stringify(exact)).toHaveLength(1500);
        expect(exact.items).toEqual([{id: 4, text: row.text}]);
        row.text += 'x';
        expect(await inspect(4)).toBeUndefined();
        row.text = 'x'.repeat(1600);
        expect(await inspect(4)).toBeUndefined();
        expect(await inspect(3)).toMatchObject({items: [{id: 3, text: 'x'.repeat(330)}], truncated: true})
    });

    test('a same-id replacement cannot receive or complete an earlier inspection', async () => {
        const {root, read} = await open('local', withStore([{id: 1}])),
              store        = root.getStateProvider().getStore('deals'),
              storeId      = store.id;

        expect((await read('inspect_store', {storeId})).items).toEqual([{id: 1}]);
        const pending = read('inspect_store', {storeId});
        store.destroy();
        replacement = Neo.create(Store, {id: storeId, data: [{id: 2}]});
        expect(Neo.get(storeId)).toBe(replacement);
        expect(await pending).toBeUndefined();
        expect(await read('inspect_store', {storeId})).toBeUndefined()
    });

    test('a peer exposes only its bound subtree and a rebind invalidates pending reads', async () => {
        const {root, read} = await open('home', {items: [{module: Container}]}),
              buttons      = Array.from({length: 24}, (_, i) => ({module: Button, id: 'action-' + i, text: 'private'})),
              {root: peer} = await open('peer', {items: [
                  {module: Container, items: [...buttons, {module: Button, hidden: true}]}, {module: Button}
              ]}),
              [owner] = root.items, [pane, outside] = peer.items, rootId = pane.id,
              query = offset => read('query_component', {selector: {ntype: 'button'}, offset}),
              tree = offset => read('get_component_tree', {rootId, depth: 2, offset});
        groupId = Transaction.bind({windowId: 'home'}).groupId;
        const binding = Transaction.bind({...Transaction.reserve({groupId, workspaceKey: 'popup'}), windowId: 'peer'});
        owner.workspaceSet = workspaceSet = Neo.create(WorkspaceSet, {manager: Transaction, getGroupId: () => groupId});
        pane.rootWorkspace = owner;
        for (const [view, key] of [[owner, 'main'], [pane, 'popup']]) {
            workspaceSet.register(key, {componentId: view.id, getDocument: Neo.emptyFn, setDocument: Neo.emptyFn,
                nativeWindow: {windowId: () => view.windowId}})
        }

        await expectPages('components', buttons.map(({id}) => ({
            id, className: 'Neo.button.Base', ntype: 'button', windowId: 'peer', rootId: peer.id
        })), query);
        await expectPages('nodes', [{id: rootId, parentId: null, className: pane.className},
            ...buttons.map(({id}) => ({id, parentId: rootId, className: 'Neo.button.Base'}))], tree);
        expect(await read('get_component_tree', {rootId: peer.id})).toBeUndefined();
        expect(await read('query_component', {selector: {id: outside.id}})).toMatchObject({count: 0, components: []});
        expect(await read('query_component', {selector: {ntype: 'button'}, returnProperties: ['text']})).toBeUndefined();
        const pending = Promise.all([tree(0), query(0)]);
        expect(Transaction.release('peer')).toBe(true);
        expect(Transaction.bind(binding).generation).toBe(binding.generation + 1);
        expect(await pending).toEqual([undefined, undefined]);
        expect((await tree(0)).count).toBe(25)
    })
});
