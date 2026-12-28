import {setup} from '../../setup.mjs';

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Action             from '../../../../src/manager/Action.mjs';
import Button             from '../../../../src/button/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import DealButton         from '../../../../examples/grid/dealActions/DealButton.mjs';
import DealStore          from '../../../../examples/board/salesPipeline/DealStore.mjs';
import InstanceService    from '../../../../src/ai/client/InstanceService.mjs';
import Provider           from '../../../../src/state/Provider.mjs';
import StoreHistory       from '../../../../src/data/StoreHistory.mjs';
import TransactionService from '../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../src/ai/WriteGuard.mjs';

const appName = 'ManagerActionTest';

setup({appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

test.describe('A saved action belongs to its current application', () => {
    let app, host, provider, root, store;

    const run = (action, options={}) => Action.run({action, host, writer: 'person', ...options});

    test.beforeEach(() => {
        app  = Neo.appsByName[appName][0];
        root = Neo.create(Container, {
            appName, windowId: app.windowId,
            items: [
                {module: Button, windowId: app.windowId, reference: 'change', text: 'Change'},
                {module: Container, reference: 'box', items: [{module: Button, reference: 'output', text: 'Before'}]}
            ],
            stateProvider: {
                module: Provider,
                data  : {phase: 'ready', nested: {value: 0}},
                stores: {deals: {module: DealStore, history: {module: StoreHistory}}}
            }
        });
        app.mainView = root;
        host         = root.getReference('change');
        provider     = host.getStateProvider();
        store        = provider.getStore('deals');
        host.store   = store;
        host.record  = store.get('cedar-library')
    });

    test.afterEach(() => {
        delete app.actionGrants;
        delete app.mainView;
        root.destroy()
    });

    test('a typed result feeds the next step, without writing the alias into state', async () => {
        let action = [
            {on: 'state', set: {nested: {value: 5}}, if: "phase === 'ready'"},
            {on: 'record', set: {amount: '{nested.value + 3}'}, as: 'saved'},
            {on: 'output', set: {text: 'Amount {saved.amount}'}},
            {on: 'output', set: {text: 'Skipped'}, if: 'false'}
        ];
        expect(await run(action)).toMatchObject({status: 'committed'});
        expect(host.record.amount).toBe(8);
        expect(root.getReference('output').text).toBe('Amount 8');
        expect(provider.getData('saved')).toBeUndefined();
        expect(action[1].set.amount).toBe('{nested.value + 3}')
    });

    test('one record edit uses StoreHistory, and a later click rechecks the application grant', async () => {
        host.handler = {set: {status: 'won'}, on: 'record'};
        expect(await host.callHandler({})).toMatchObject({results: [{reversible: true, value: {status: 'won'}}]});
        expect(store.history.undo().status).toBe('committed');
        expect(host.record.status).toBe('discovery');
        expect(store.history.canUndo).toBe(false);
        app.actionGrants = {person: []};
        expect(await host.callHandler({})).toMatchObject({status: 'refused', message: expect.stringContaining(appName)});
        expect(host.record.status).toBe('discovery');
        expect(store.history.canRedo).toBe(true)
    });

    test('a missing third target, invalid verb, config, condition, template or method prevents every write', async () => {
        app.actionGrants = {person: ['set', 'call']};
        for (let last of [
            {set: {text: 'bad'}, on: 'missing'},
            {edit: 'output'},
            {set: {wrong: 2}},
            {set: {text: 'bad'}, if: 'phase ==='},
            {set: {text: '{bad + }'}},
            {call: 'unknown', on: 'output'},
            {set: {text: 'bad'}, author: 'person'}
        ]) {
            let result = await run([{set: {text: 'Changed'}}, {set: {status: 'won'}, on: 'record'}, last]);
            expect(result).toMatchObject({status: 'refused', results: []});
            expect(host.text).toBe('Change');
            expect(host.record.status).toBe('discovery');
            expect(store.history.canUndo).toBe(false)
        }
    });

    test('one undo cannot span two owners, and an ungranted method is refused even behind a condition', async () => {
        let steps = [{set: {text: 'Changed'}}, {on: 'record', set: {status: 'won'}}];
        expect(await run(steps, {reversible: true})).toMatchObject({status: 'refused'});
        expect(await run([...steps, {if: 'false', on: 'state', call: 'getData'}])).toMatchObject({status: 'refused'});
        expect(host.text).toBe('Change');
        expect(store.history.canUndo).toBe(false)
    });

    test('native creation, removal and method calls report which effects have no inverse', async () => {
        app.actionGrants = {person: ['set', 'create', 'remove', 'call']};
        let result = await run([
            {set: {autoInitRecords: false}, on: 'stores.deals'},
            {create: {title: 'New deal'}, in: 'stores.deals'},
            {create: {ntype: 'button', text: 'Added', reference: 'extra'}, in: 'box'},
            {call: 'getData', on: 'state', args: ['phase']},
            {remove: 'output'},
            {remove: 'record'}
        ]);
        expect(result.status).toBe('committed');
        expect(result.results.every(step => !step.reversible)).toBe(true);
        expect(store.autoInitRecords).toBe(false);
        expect(result.results[1].value.title).toBe('New deal');
        expect(result.results[3].value).toBe('ready');
        expect(root.getReference('extra').text).toBe('Added');
        expect(root.getReference('output')).toBeNull();
        expect(store.getRow('cedar-library')).toBeUndefined()
    });

    test('two roots with the same name in one window keep separate grants through retirement', async () => {
        let otherRoot = Neo.create(Container, {
                appName, windowId: app.windowId,
                items: [{module: Button, windowId: app.windowId, reference: 'change', text: 'Change'}]
            }),
            otherHost = otherRoot.getReference('change'),
            otherApp  = {...app, mainView: otherRoot, actionGrants: {person: ['set']}},
            descriptor = {set: {text: 'Saved'}};

        app.actionGrants = {person: []};
        Neo.appsByName[appName].push(otherApp);
        Neo.apps[app.windowId] = otherApp;
        try {
            expect(host.windowId).toBe(app.windowId);
            expect(host.app === otherApp).toBe(true);
            host.handler = otherHost.handler = descriptor;
            expect((await host.callHandler({})).status).toBe('refused');
            expect((await otherHost.callHandler({})).status).toBe('committed');
            expect(host.text).toBe('Change');
            expect(otherHost.text).toBe('Saved');

            otherRoot.destroy();
            expect((await run(descriptor, {host: otherHost})).status).toBe('refused');
            app.actionGrants = {person: ['set']};
            expect((await host.callHandler({})).status).toBe('committed');
            expect(host.text).toBe('Saved')
        } finally {
            Neo.appsByName[appName].pop();
            Neo.apps[app.windowId] = app;
            if (!otherRoot.isDestroyed) otherRoot.destroy()
        }
    });

    test('a previously allowed method loses its grant before the next click', async () => {
        app.actionGrants = {person: ['call']};
        host.handler = {call: 'getData', on: 'state', args: ['phase']};
        expect((await host.callHandler({})).results[0].value).toBe('ready');
        app.actionGrants = {person: ['set']};
        expect(await host.callHandler({})).toMatchObject({status: 'refused', results: []});
        for (let writer of ['agent', 'remote']) {
            expect((await run({set: {text: 'Changed'}}, {writer})).status).toBe('refused')
        }
        expect(host.text).toBe('Change')
    });

    test('generated row keys skip saved and planned deals without consuming the preview', async () => {
        store.add([{id: -1, title: 'Ann'}, {id: -3, title: 'Bea'}]);

        const result = await run([
            {create: {title: 'Col'}, in: 'stores.deals'},
            {create: {id: -4, title: 'Dee'}, in: 'stores.deals'},
            {create: {title: 'Eva'}, in: 'stores.deals'}
        ]);

        expect(result.status).toBe('committed');
        expect(result.results.map(step => step.value.id)).toEqual([-2, -4, -5])
    });

    test('skipped steps neither consume a generated key nor retire a live target', async () => {
        let start  = store.keyPropertyIndex;
        let result = await run([
            {create: {title: 'Skipped'}, in: 'stores.deals', if: 'false'},
            {create: {title: 'New deal'}, in: 'stores.deals', as: 'created'},
            {remove: 'output', if: 'false'},
            {on: 'output', set: {text: 'Created {created.title} #{created.id}'}}
        ]);
        expect(result.status).toBe('committed');
        expect(result.results).toHaveLength(2);
        expect(store.getRow(start).title).toBe('New deal');
        expect(root.getReference('output').text).toBe('Created New deal #' + start)
    });

    test('a skipped component creation leaves its id available, but two unconditional creates collide before any write', async () => {
        const step = {create: {ntype: 'button', id: 'manager-action-extra', reference: 'extra'}, in: 'box'};

        expect(await run([{set: {text: 'Early'}}, step, step])).toMatchObject({status: 'refused', results: []});
        expect(host.text).toBe('Change');
        expect(root.getReference('extra')).toBeNull();
        expect(await run([{...step, if: 'false'}, step])).toMatchObject({status: 'committed'});
        expect(root.getReference('extra').id).toBe('manager-action-extra')
    });

    test('revocation during a method preserves the completed result and explains the interrupted click', async () => {
        const gate   = Promise.withResolvers(),
              button = root.add({module: DealButton, handler: [{call: 'prepare'}, {on: 'output', set: {text: 'Changed'}}]});

        app.actionGrants = {person: ['call', 'set']};
        button.prepare   = () => gate.promise;
        const pending = button.callHandler({});

        app.actionGrants = {person: ['call']};
        gate.resolve('Ready');
        expect(await pending).toMatchObject({status: 'interrupted', results: [{value: 'Ready', reversible: false}]});
        expect(root.getReference('output').text).toBe('Before');
        expect(provider.getData('notice')).toContain('does not allow set');

        app.actionGrants = {person: ['call', 'set']};
        expect((await button.callHandler({})).status).toBe('committed');
        expect(root.getReference('output').text).toBe('Changed');
        expect(provider.getData('notice')).toBe('')
    });

    test('a method result can supply a key for creation', async () => {
        app.actionGrants = {person: ['call', 'create']};
        const result = await run([
            {call: 'getData', on: 'state', args: ['phase'], as: 'key'},
            {create: {id: '{key}', title: 'Ready to inspect'}, in: 'stores.deals'}
        ]);
        expect(result.status).toBe('committed');
        expect(store.getRow('ready').title).toBe('Ready to inspect')
    });

    test('a record edit during Undo cannot claim an older step for itself', async () => {
        let pending;

        await run({set: {title: 'Edited'}, on: 'record'});
        await run({set: {status: 'won'}, on: 'record'});
        store.on('rowsChange', {once: true, fn: () => {pending = run({set: {status: 'proposal'}, on: 'record'})}});
        expect(store.history.undo().status).toBe('committed');
        expect(await pending).toMatchObject({status: 'refused', results: []});
        expect(host.record.status).toBe('discovery');
        expect(store.history.undo().status).toBe('committed');
        expect(host.record.title).toBe('Cedar Library');
        expect(store.history.redo().status).toBe('committed');
        expect(store.history.redo().status).toBe('committed');
        expect(host.record.status).toBe('won')
    });

    test('a second edit during ordinary publication has its own undo', async () => {
        let pending;

        store.on('rowsChange', {once: true, fn: () => {pending = run({set: {status: 'proposal'}, on: 'record'})}});
        await run({set: {title: 'Edited'}, on: 'record'});
        expect(await pending).toMatchObject({status: 'committed', results: [{reversible: true}]});
        expect(store.history.undo().status).toBe('committed');
        expect(host.record.title).toBe('Edited');
        expect(host.record.status).toBe('discovery');
        expect(store.history.undo().status).toBe('committed');
        expect(host.record.title).toBe('Cedar Library')
    });

    test('a removed record cannot act on a same-key replacement', async () => {
        store.resetDeals();
        let replacement = store.getRow('cedar-library');

        expect(replacement).not.toBe(host.record);
        expect(await run({remove: 'record'})).toMatchObject({status: 'refused'});
        expect(store.getRow('cedar-library')).toBe(replacement)
    });

    test('an agent needs the saved handler verb before construction or assignment', async () => {
        let client  = {transactionService: Neo.create(TransactionService), writeGuard: Neo.create(WriteGuard)},
            service = Neo.create(InstanceService, {client}),
            writer  = {agentId: 'writer', sessionId: 'case'},
            config  = {handler: {call: 'getData', on: 'state', args: ['phase']}},
            prior   = host.handler,
            write   = () => service.setInstanceProperties({id: host.id, properties: config}, writer);

        try {
            app.actionGrants = {person: ['call'], agent: ['set', 'create']};
            expect(write).toThrow(/call/);
            expect(() => service.createInstance({parentId: root.id, ntype: 'button', config}, writer)).toThrow(/call/);
            await expect(service.callMethod({id: root.id, method: 'add', args: [{ntype: 'button', ...config}]}, writer)).rejects.toThrow(/call/);
            expect(root.items.length).toBe(2);
            expect(host.handler).toBe(prior);
            expect(client.transactionService.stackOf({id: writer}).committed).toHaveLength(0);
            app.actionGrants = {person: ['call'], agent: ['call', 'set']};
            expect(write().success).toBe(true);
            expect((await host.callHandler({})).results[0].value).toBe('ready')
        } finally {
            service.destroy();
            client.transactionService.destroy();
            client.writeGuard.destroy()
        }
    })
});
