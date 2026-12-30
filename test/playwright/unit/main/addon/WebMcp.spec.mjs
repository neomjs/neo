import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'WebMcpTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import WebMcp         from '../../../../../src/main/addon/WebMcp.mjs';
import DefaultConfig  from '../../../../../src/DefaultConfig.mjs';

const windowId = 'document-a',
      visitId  = 'first',
      reader   = {name: 'list_stores', description: 'List shared stores.', inputSchema: {type: 'object', properties: {}}},
      visit    = {windowId, visitId, tools: [reader]};

test.describe('WebMCP registration belongs to one document visit', () => {
    let addon, manager, messages, originals, tools;

    test.beforeEach(() => {
        originals = {manager: Neo.worker.Manager, webMcp: Neo.config.webMcp, document: globalThis.document, window: globalThis.window};
        messages = [];
        tools = new Map();
        manager = Neo.worker.Manager = {
            windowId,
            sendMessage(destination, data) {
                messages.push({destination, ...data})
            },
            async promiseMessage(destination, data) {
                messages.push({destination, ...data});
                return {stores: [], count: 0, truncated: false}
            }
        };
        globalThis.window = new EventTarget();
        globalThis.document = {modelContext: {
            async registerTool(tool, {signal}) {
                if (tools.has(tool.name)) throw new Error('Duplicate tool name');
                tools.set(tool.name, tool);
                signal.addEventListener('abort', () => tools.delete(tool.name), {once: true})
            }
        }};
        Neo.config.webMcp = 'read';
        addon = Neo.create(WebMcp)
    });

    test.afterEach(() => {
        if (!addon.isDestroyed) addon.destroy();
        Neo.worker.Manager = originals.manager;
        Neo.config.webMcp = originals.webMcp;
        for (const key of ['document', 'window']) {
            if (originals[key] === undefined) delete globalThis[key];
            else globalThis[key] = originals[key]
        }
    });

    test('only opt-in with a registration API announces the document', async () => {
        expect(DefaultConfig.webMcp).toBe(false);
        for (const mode of [undefined, false, true, 'all']) {
            Neo.config.webMcp = mode;
            addon.open();
            expect(await addon.register(visit)).toBe(false)
        }
        Neo.config.webMcp = 'read';
        delete document.modelContext;
        addon.open();
        expect(messages).toEqual([]);
        expect(tools.size).toBe(0)
    });

    test('the worker owns the schema, browser data cannot replace the route or tool name', async () => {
        addon.open();
        addon.open();
        expect(await addon.register({...visit, windowId: 'other'})).toBe(false);
        expect(await addon.register({...visit, tools: [reader, {...reader, name: 'inspect_store'}]})).toBe(true);
        const list = tools.get('list_stores'), input = {name: 'undo', windowId: 'other', visitId: 'spoofed'};
        expect(list.annotations.readOnlyHint).toBe(true);
        expect(list.inputSchema).toEqual(reader.inputSchema);
        expect(tools.get('inspect_store').annotations.untrustedContentHint).toBe(true);
        expect(JSON.parse(await list.execute(input))).toEqual({stores: [], count: 0, truncated: false});
        expect(messages).toEqual([
            {destination: 'app', action: 'webMcp', phase: 'open', windowId},
            {destination: 'app', action: 'webMcp', phase: 'execute', windowId, visitId, name: reader.name, input}
        ])
    });

    test('read mode refuses all mutations, general methods and runtime settings', async () => {
        addon.open();
        const offer = name => addon.register({...visit, tools: [reader, {...reader, name}]});

        for (const name of ['create_instance', 'set_instance_properties', 'remove_component', 'undo', 'redo']) {
            expect(await offer(name)).toBe(false);
            expect(tools.size).toBe(0)
        }
        for (const name of ['call_method', 'patch_code', 'set_neo_config', 'get_instance_properties']) {
            expect(await offer(name)).toBe(false);
            expect(tools.size).toBe(0)
        }
        expect(await addon.register(visit)).toBe(true)
    });

    test('write mode keeps the name boundary and rolls back partial publication', async () => {
        Neo.config.webMcp = 'write';
        addon.open();
        const edit = {...reader, name: 'undo', annotations: {readOnlyHint: true}};
        for (const name of ['call_method', 'patch_code', 'set_neo_config']) {
            expect(await addon.register({...visit, tools: [reader, edit, {...edit, name}]})).toBe(false);
            expect(tools.size).toBe(0)
        }
        expect(await addon.register({...visit, tools: [reader, edit]})).toBe(true);
        expect(tools.get('undo').annotations.readOnlyHint).toBe(false);
        expect(tools.get(reader.name).annotations.readOnlyHint).toBe(true)
    });

    test('a rejected duplicate rolls back this attempt and leaves the existing tool intact', async () => {
        addon.open();
        const foreign = {name: 'inspect_store'};
        tools.set(foreign.name, foreign);
        expect(await addon.register({...visit, tools: [reader, {...reader, name: foreign.name}]})).toBe(false);
        expect([...tools.values()]).toEqual([foreign]);
        expect(await addon.register(visit)).toBe(true);
        expect(addon.unregister(visit)).toBe(true);
        expect([...tools.values()]).toEqual([foreign])
    });

    test('boundaries are inclusive and internal errors never become tool responses', async () => {
        addon.open();
        const register = n => addon.register({...visit, tools: [{...reader, description: 'x'.repeat(n)}]});
        expect(await register(501)).toBe(false);
        expect(await register(500)).toBe(true);
        const execute = () => tools.get(reader.name).execute({}),
              result  = JSON.stringify({text: 'x'.repeat(1489)});
        expect(result.length).toBe(1500);
        manager.promiseMessage = async () => result;
        expect(await execute()).toBe(result);
        manager.promiseMessage = async () => ({text: 'x'.repeat(1490)});
        expect(JSON.parse(await execute())).toEqual({error: 'Result too large'});
        manager.promiseMessage = async () => {throw new Error('worker detail')};
        expect(JSON.parse(await execute())).toEqual({error: 'Tool unavailable'});
        manager.promiseMessage = async () => 'worker detail';
        expect(JSON.parse(await execute())).toEqual({error: 'Tool unavailable'})
    });

    test('an old callback, reply or delayed teardown cannot act on a restored page', async () => {
        addon.open();
        await addon.register(visit);
        const old = tools.get(reader.name), pending = Promise.withResolvers();
        manager.promiseMessage = () => pending.promise;
        const late = old.execute({});
        window.dispatchEvent(new Event('pagehide'));
        expect(tools.size).toBe(0);
        expect(await addon.register(visit)).toBe(false);
        window.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
        expect(await addon.register({...visit, visitId: 'second'})).toBe(true);
        expect(addon.unregister(visit)).toBe(false);
        expect(tools.size).toBe(1);
        pending.resolve({text: 'old answer'});
        expect(JSON.parse(await late)).toEqual({error: 'Tool unavailable'});
        expect(JSON.parse(await old.execute({}))).toEqual({error: 'Invalid request'});
        addon.destroy();
        window.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
        expect(tools.size).toBe(0);
        expect(messages.map(m => [m.phase, m.visitId])).toEqual([
            ['open', undefined], ['close', 'first'], ['open', undefined], ['close', 'second']
        ])
    });

    test('a pending registration cannot remove the next visit after it resumes', async () => {
        addon.open();
        const gate = Promise.withResolvers(), api = document.modelContext, register = api.registerTool;
        api.registerTool = async (...args) => {await register(...args); await gate.promise};
        const first = addon.register(visit);
        expect(addon.unregister(visit)).toBe(true);
        api.registerTool = register;
        expect(await addon.register({...visit, visitId: 'second'})).toBe(true);
        gate.resolve();
        expect(await first).toBe(false);
        expect(tools.size).toBe(1);
        expect(JSON.parse(await tools.get(reader.name).execute({})).count).toBe(0)
    })
});
