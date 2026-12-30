import {test, expect}  from '@playwright/test';
import {execFile}      from 'node:child_process';
import path            from 'node:path';
import {promisify}     from 'node:util';
import {fileURLToPath} from 'node:url';

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      execute = promisify(execFile);

// A fresh process matters here. Importing the Client in any earlier test removes the cold-open race.
test('a document can close during the first App worker import or registration', async () => {
    const script = `
        import {setup}   from './test/playwright/setup.mjs';
        import assert    from 'node:assert/strict';
        import Neo       from './src/Neo.mjs';
        import './src/core/_export.mjs';
        import './src/manager/Instance.mjs';
        import './src/manager/Window.mjs';
        import './src/state/Provider.mjs';
        import Container from './src/container/Base.mjs';
        import Store     from './src/data/Store.mjs';

        const appName = 'AppWebMcpFixture', windowId = 1;
        setup({appConfig: {name: appName}, neoConfig: {allowAiClientInTests: false, useAiClient: false, windowId}});
        delete Neo.worker.App;
        Neo.overwrites = {Neo: {worker: {App: {singleton: false}}}};

        const {default: App} = await import('./src/worker/App.mjs'),
              port = {windowId, id: 'tab'},
              replies = [], registered = [], removed = [],
              worker = Object.assign(Object.create(App.prototype), {
                  isSharedWorker: true, ports: [port], departedWindowIds: new Set(), webMcpOpenings: new WeakMap(),
                  resolve: (route, result) => replies.push({route, result})
              }),
              send = (phase, data = {}, source = port) => worker.onWebMcp({phase, windowId, ...data}, source),
              config = {},
              root = Neo.create(Container, {
                  appName, windowId,
                  items: [{module: Container, reference: 'child'}],
                  stateProvider: {stores: {here: {module: Store, autoInitRecords: false, data: [{id: 1}, {id: 2}]}}}
              });

        root.down({}, false).forEach(item => item.mounted = true);
        Neo.apps[windowId].mainView = root;
        Neo.windowConfigs = {[windowId]: config};
        Object.assign(Neo.currentWorker, {
            ports: worker.ports, isSharedWorker: true, isCurrentPort: worker.isCurrentPort,
            departedWindowIds: worker.departedWindowIds, isWindowDeparted: worker.isWindowDeparted
        });

        const entered = Promise.withResolvers(), release = Promise.withResolvers();
        let pause = false;
        Neo.main.addon.WebMcp = {
            async register(offer) {
                registered.push(offer);
                if (pause) {
                    pause = false;
                    entered.resolve(offer);
                    return release.promise
                }
                return true
            },
            async unregister({visitId}) {removed.push(visitId)}
        };

        for (const mode of [undefined, false, true, 'invalid']) {
            config.webMcp = mode;
            await send('open')
        }
        config.webMcp = 'read';
        await send('open', {windowId: 2});
        await send('open', {}, {...port});
        assert.equal(Neo.ai?.Client, undefined);
        const opening = send('open');
        await send('close');
        await opening;
        const client = Neo.ai.Client;
        assert.equal(client.socket, null);
        assert.equal(registered.length, 0);
        assert.equal(client.webMcpVisits.size, 0);

        pause = true;
        const pending = send('open'), first = await entered.promise;
        await send('close', {visitId: first.visitId});
        await send('open');
        const live = client.webMcpVisits.get(windowId), {visitId} = live;
        assert.notEqual(first.visitId, visitId);
        release.resolve(true);
        await pending;
        assert.deepEqual(removed, [first.visitId]);
        assert.equal(client.webMcpVisits.get(windowId), live);
        assert.equal(live.ready, true);
        assert(client.isWriterPair(live.writer));
        assert.deepEqual(registered[1].tools.map(t => t.name).sort(),
            ['get_component_tree', 'inspect_store', 'list_stores', 'query_component']);

        const invoke = async (name, input = {}, extra = {}) => {
            const id = replies.length + 1;
            await send('execute', {id, visitId, name, input, ...extra});
            assert.equal(replies.length, id);
            const {route, result} = replies.at(-1);
            assert.deepEqual(route, {id, origin: 'main', port: port.id, windowId});
            return result
        };

        for (const name of ['set_instance_properties', 'undo', 'redo', 'create_instance', 'remove_component', 'call_method']) {
            assert((await invoke(name)).error)
        }
        assert((await invoke('list_stores', {agentId: 'other'})).error);
        assert((await invoke('list_stores', {}, {visitId: first.visitId})).error);
        const listed = await invoke('list_stores'), storeId = listed.stores[0].id;
        assert.equal(listed.rootId, root.id);
        assert.equal(listed.count, 1);
        assert.equal((await invoke('inspect_store', {storeId, offset: 1, limit: 1})).items[0].id, 2);
        assert.equal((await invoke('get_component_tree')).nodes[1].parentId, root.id);
        assert.equal((await invoke('query_component', {selector: {reference: 'child'}})).count, 1);
        assert((await invoke('query_component', {selector: {reference: 'child'}, returnProperties: ['text']})).error);
        const outstanding = invoke('list_stores');
        await send('close', {visitId});
        assert((await outstanding).error);
        assert.deepEqual(removed, [first.visitId]);
        assert.equal(client.webMcpVisits.size, 0);
        assert.equal(Neo.ai.client.BrowserWriter, undefined);
        config.webMcp = 'write';
        await send('open');
        assert.equal(registered.at(-1).tools.length, 4);
        assert(client.webMcpVisits.get(windowId).writer.sessionId !== live.writer.sessionId);
        root.destroy();
        assert.equal(client.webMcpVisits.size, 0);
        console.log('retired')
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root, encoding: 'utf8', timeout: 15000
    });
    expect(stdout.trim().split('\n').at(-1)).toBe('retired')
});
