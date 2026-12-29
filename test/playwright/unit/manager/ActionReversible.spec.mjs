import {setup} from '../../setup.mjs';

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Action             from '../../../../src/manager/Action.mjs';
import AddColumnButton    from '../../../../src/gantt/AddColumnButton.mjs';
import Button             from '../../../../src/button/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import GanttContainer     from '../../../../src/gantt/Container.mjs';
import InstanceService    from '../../../../src/ai/client/InstanceService.mjs';
import Provider           from '../../../../src/state/Provider.mjs';
import TaskStore          from '../../../../src/gantt/TaskStore.mjs';
import TransactionService from '../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../src/ai/WriteGuard.mjs';

const appName = 'ActionReversibleTest';

/**
 * @summary Button subclass whose `beforeSetText` normalizes input to uppercase.
 * @class Test.Unit.Manager.ActionReversible.UpperButton
 * @extends Neo.button.Base
 */
class UpperButton extends Button {
    static config = {
        className: 'Test.Unit.Manager.ActionReversible.UpperButton',
        ntype    : 'action-reversible-upper-button'
    }

    /**
     * @param {String|null} value
     * @returns {String|null}
     * @protected
     */
    beforeSetText(value) {
        return typeof value === 'string' ? value.toUpperCase() : value
    }
}
UpperButton = Neo.setupClass(UpperButton);

/**
 * @summary Button subclass whose `beforeSetText` expands a short string past the history payload budget.
 * @class Test.Unit.Manager.ActionReversible.ExpandingButton
 * @extends Neo.button.Base
 */
class ExpandingButton extends Button {
    static config = {
        className: 'Test.Unit.Manager.ActionReversible.ExpandingButton',
        ntype    : 'action-reversible-expanding-button'
    }

    /**
     * @param {String|null} value
     * @returns {String|null}
     * @protected
     */
    beforeSetText(value) {
        return value === 'expand' ? 'ø'.repeat(40000) : value
    }
}
ExpandingButton = Neo.setupClass(ExpandingButton);

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

test.describe('Reversible structural and property component actions (#25364)', () => {
    let app, bar, clearBtn, client, extraHost, host, provider, root, service, statusLabel, transactionService, writeGuard;

    const
        writerA = {agentId: 'visitor-a', sessionId: 'sess-a'},
        writerB = {agentId: 'visitor-b', sessionId: 'sess-b'},

        createClient = (txConfig={}) => {
            let ts = Neo.create(TransactionService, txConfig),
                wg = Neo.create(WriteGuard),
                c  = {
                    transactionService: ts,
                    writeGuard        : wg,
                    services          : {},
                    handleRequest     : (method, params, context) => c.services.instance[Neo.snakeToCamel(method)](params, context)
                };

            c.services.instance = Neo.create(InstanceService, {client: c});

            return c
        },

        runRev = (action, options={}) => Action.run({
            action,
            client,
            context   : writerA,
            host,
            reversible: true,
            writer    : 'agent',
            ...options
        });

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})};

        app    = Neo.appsByName[appName][0];
        client = createClient();
        service            = client.services.instance;
        transactionService = client.transactionService;
        writeGuard         = client.writeGuard;

        app.actionGrants = {
            agent : ['create', 'remove', 'set'],
            person: ['create', 'remove', 'set']
        };

        root = Neo.create(Container, {
            appName,
            windowId     : app.windowId,
            stateProvider: {
                module: Provider,
                data  : {approveCalls: 0, status: 'pending'}
            },
            items: [{
                module   : Container,
                reference: 'bar',
                items    : [
                    {module: Button, reference: 'clear-btn',    text: 'Clear decision', handler: {set: {status: 'pending'}, on: 'state'}},
                    {module: Button, reference: 'status-label', text: 'Status', bind: {text: data => data.status}}
                ]
            }, {
                module   : Container,
                reference: 'other-box',
                items    : []
            }]
        });

        root.onApprove = () => {
            let sp = root.getStateProvider();
            sp.setData('approveCalls', sp.getData('approveCalls') + 1);
            sp.setData('status', 'approved-by-callback')
        };

        app.mainView = root;
        bar          = root.getReference('bar');
        clearBtn     = root.getReference('clear-btn');
        statusLabel  = root.getReference('status-label');
        extraHost    = root.getReference('other-box');
        host         = bar;
        provider     = root.getStateProvider()
    });

    test.afterEach(() => {
        delete app.actionGrants;
        delete app.mainView;
        root?.destroy();
        service?.destroy();
        transactionService?.destroy();
        writeGuard?.destroy()
    });

    test('middle-slot create and remove restore exact id, order, neighbors and working state-action click across two Undo/Redo cycles', async () => {
        const created = await runRev({
            create: {
                ntype    : 'button',
                reference: 'approve',
                text     : 'Approve',
                handler  : {set: {status: 'approved'}, on: 'state'}
            },
            in: 'bar'
        }, {index: 1});

        expect(created.status).toBe('committed');
        expect(created.results).toHaveLength(1);
        expect(created.results[0].reversible).toBe(true);
        expect(created.results[0].value instanceof Neo.core.Base).toBe(false);

        const generatedId = created.results[0].value.id;
        expect(typeof generatedId).toBe('string');
        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, generatedId, statusLabel.id]);
        expect(bar.items[0]).toBe(clearBtn);
        expect(bar.items[2]).toBe(statusLabel);

        // Click before removal
        await bar.items[1].callHandler({});
        expect(provider.getData('status')).toBe('approved');
        provider.setData('status', 'pending');

        const removed = await runRev({remove: 'approve'});
        expect(removed.status).toBe('committed');
        expect(removed.results[0].reversible).toBe(true);
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(Neo.get(generatedId)).toBeNull();

        for (let cycle = 1; cycle <= 2; cycle++) {
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, generatedId, statusLabel.id]);
            expect(bar.items[0]).toBe(clearBtn);
            expect(bar.items[2]).toBe(statusLabel);
            expect(Neo.getComponent(generatedId)).toBe(bar.items[1]);

            provider.setData('status', 'pending');
            await bar.items[1].callHandler({});
            expect(provider.getData('status')).toBe('approved');

            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(generatedId)).toBeNull()
        }
    });

    test('middle-slot button with named up.onApprove callback clicked before removal survives two Undo/Redo cycles', async () => {
        const created = await runRev({
            create: {
                ntype    : 'button',
                reference: 'approve',
                text     : 'Approve',
                handler  : 'up.onApprove'
            },
            in: 'bar'
        }, {index: 1});

        expect(created.status).toBe('committed');
        const generatedId = created.results[0].value.id;

        // Click BEFORE removal so bindCallback replaces string handler with bound function
        bar.items[1].onClick({});
        expect(provider.getData('approveCalls')).toBe(1);
        expect(provider.getData('status')).toBe('approved-by-callback');

        const removed = await runRev({remove: 'approve'});
        expect(removed.status).toBe('committed');
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        for (let cycle = 1; cycle <= 2; cycle++) {
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, generatedId, statusLabel.id]);
            expect(Neo.getComponent(generatedId)).toBe(bar.items[1]);

            provider.setData('status', 'pending');
            bar.items[1].onClick({});
            expect(provider.getData('approveCalls')).toBe(1 + cycle);
            expect(provider.getData('status')).toBe('approved-by-callback');

            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel])
        }
    });

    test('create -> edit text -> remove replays every step cleanly across two full Undo/Redo cycles', async () => {
        const created = await runRev({
            create: {
                ntype    : 'button',
                reference: 'approve',
                text     : 'Approve',
                handler  : {set: {status: 'approved'}, on: 'state'}
            },
            in: 'bar'
        }, {index: 1});

        expect(created.status).toBe('committed');
        const generatedId = created.results[0].value.id;

        const renamed = await runRev({on: 'approve', set: {text: 'Ship it'}});
        expect(renamed.status).toBe('committed');
        expect(renamed.results[0]).toEqual({reversible: true, value: {text: 'Ship it'}});
        expect(bar.items[1].text).toBe('Ship it');

        const removed = await runRev({remove: 'approve'});
        expect(removed.status).toBe('committed');
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        for (let cycle = 1; cycle <= 2; cycle++) {
            // Undo remove -> restored with 'Ship it'
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, generatedId, statusLabel.id]);
            expect(bar.items[1].text).toBe('Ship it');

            // Undo rename -> restored to 'Approve'
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items[1].text).toBe('Approve');

            // Undo create -> removed
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(generatedId)).toBeNull();

            // Redo create -> restored with 'Approve'
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, generatedId, statusLabel.id]);
            expect(bar.items[1].text).toBe('Approve');
            provider.setData('status', 'pending');
            await bar.items[1].callHandler({});
            expect(provider.getData('status')).toBe('approved');

            // Redo rename -> 'Ship it'
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items[1].text).toBe('Ship it');

            // Redo remove -> gone
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel])
        }

        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(3);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0)
    });

    test('uppercasing Button subclass preserves adopted declaration on accept and leaves zero orphans on refusal', async () => {
        const accepted = await runRev({
            create: {
                ntype    : 'action-reversible-upper-button',
                reference: 'upper-ok',
                text     : 'approve',
                handler  : 'up.onApprove'
            },
            in: 'bar'
        }, {index: 1});

        expect(accepted.status).toBe('committed');
        const id = accepted.results[0].value.id;
        expect(bar.items[1].text).toBe('APPROVE');
        expect(transactionService.stackOf({id: writerA}).committed[0].ops[0].forward.args.config.text).toBe('APPROVE');

        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(await service.redo({}, writerA)).toMatchObject({redone: true});
        expect(bar.items[1].id).toBe(id);
        expect(bar.items[1].text).toBe('APPROVE');

        // Refusal with tight history budget must leave zero orphan in parent, registry, or history
        const
            smallClient = createClient({maxOpPayloadBytes: 60}),
            beforeCount = Neo.manager.Instance.count;

        try {
            const refused = await Action.run({
                action    : {
                    create: {
                        ntype    : 'action-reversible-upper-button',
                        reference: 'upper-refused',
                        text     : 'approved',
                        handler  : 'up.onApprove'
                    },
                    in: 'bar'
                },
                client    : smallClient,
                context   : writerB,
                host,
                index     : 1,
                reversible: true,
                writer    : 'agent'
            });

            expect(refused.status).toBe('refused');
            expect(refused.results).toEqual([]);
            expect(bar.items.some(item => item.text === 'APPROVED' || item.reference === 'upper-refused')).toBe(false);
            expect(Neo.manager.Instance.count).toBe(beforeCount);
            expect(smallClient.transactionService.stackOf({id: writerB}).committed).toHaveLength(0)
        } finally {
            smallClient.services.instance.destroy();
            smallClient.transactionService.destroy();
            smallClient.writeGuard.destroy()
        }
    });

    test('refused over-budget beforeSetText expansion publishes neither insert nor remove events and leaves zero orphans', async () => {
        const events          = [],
              beforeInstances = Neo.manager.Instance.count;

        bar.on('insert', data => events.push({type: 'insert', data}));
        bar.on('remove', data => events.push({type: 'remove', data}));

        const refused = await runRev({
            create: {
                ntype    : 'action-reversible-expanding-button',
                reference: 'too-big',
                text     : 'expand'
            },
            in: 'bar'
        }, {index: 1});

        await bar.promiseUpdate();
        await Promise.resolve();

        expect(refused.status).toBe('refused');
        expect(refused.results).toEqual([]);
        expect(events).toEqual([]);
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(bar.getReference('too-big')).toBeNull();
        expect(Neo.manager.Instance.count).toBe(beforeInstances);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(0)
    });

    test('missing blueprint value, missing forward/reverse grant, and missing runtime context all refuse before mutation', async () => {
        // 1. Inline function handler on create (unrepresentable)
        const fnCreate = await runRev({
            create: {ntype: 'button', reference: 'fn-btn', text: 'Fn', handler: () => {}},
            in    : 'bar'
        }, {index: 1});
        expect(fnCreate.status).toBe('refused');
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        // 2. Existing button with inline function handler refused on reversible remove
        const fnBtn    = bar.insert(1, {module: Button, reference: 'fn-live', text: 'LiveFn', handler: () => {}});
        const fnRemove = await runRev({remove: 'fn-live'});
        expect(fnRemove.status).toBe('refused');
        expect(bar.items[1]).toBe(fnBtn);
        bar.remove(fnBtn);

        // 3. Missing reverse grant (create without remove, remove without create)
        app.actionGrants = {agent: ['create'], person: ['set']};
        const noRemoveGrant = await runRev({create: {ntype: 'button', reference: 'no-rev', text: 'NoRev'}, in: 'bar'});
        expect(noRemoveGrant.status).toBe('refused');
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        // 4. Missing installed handler verb grant
        app.actionGrants = {agent: ['create', 'remove'], person: ['set']};
        const noHandlerVerb = await runRev({
            create: {ntype: 'button', reference: 'bad-h', text: 'BadH', handler: {set: {status: 'x'}, on: 'state'}},
            in    : 'bar'
        });
        expect(noHandlerVerb.status).toBe('refused');
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        // 5. Missing runtime context or client
        app.actionGrants = {agent: ['create', 'remove', 'set'], person: ['set']};
        expect((await Action.run({
            action    : {create: {ntype: 'button', text: 'NoCtx'}, in: 'bar'},
            client,
            host,
            reversible: true,
            writer    : 'agent'
        })).status).toBe('refused');
        expect((await Action.run({
            action    : {create: {ntype: 'button', text: 'NoClient'}, in: 'bar'},
            context   : writerA,
            host,
            reversible: true,
            writer    : 'agent'
        })).status).toBe('refused');

        // 6. Action data cannot supply writer or context
        expect((await runRev({create: {ntype: 'button', text: 'Bad'}, in: 'bar', context: writerA})).status).toBe('refused');
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(0)
    });

    test('stock AddColumnButton distinguishes explicit Add column, omitted label, and custom text across Gantt rebinding and reversible undo', async () => {
        const
            columns = () => [
                {type: 'tree', dataField: 'title', text: 'Task',  width: 200, locked: 'start'},
                {dataField: 'owner',               text: 'Owner', width: 120, locked: 'start'}
            ],
            makeGantt = (id, labels) => Neo.create(GanttContainer, {
                appName,
                id,
                labels,
                store      : Neo.create(TaskStore, {data: [{
                    id: 'survey', title: 'Survey', startDate: '2027-05-17T00:00:00Z', endDate: '2027-05-20T00:00:00Z'
                }]}),
                taskColumns: columns(),
                timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
            }),
            ganttEn = makeGantt('action-rev-gantt-en', {addColumn: 'Add column'}),
            ganttDe = makeGantt('action-rev-gantt-de', {addColumn: 'Spalte hinzufügen'});

        try {
            const cases = [
                {name: 'explicit Add column', config: {text: 'Add column'},     onEn: 'Add column',     onDe: 'Add column'},
                {name: 'omitted label',       config: {},                        onEn: 'Add column',     onDe: 'Spalte hinzufügen'},
                {name: 'custom label',        config: {text: 'Choose columns'},  onEn: 'Choose columns', onDe: 'Choose columns'}
            ];

            for (const direction of [
                {first: ganttEn, second: ganttDe, firstKey: 'onEn', secondKey: 'onDe'},
                {first: ganttDe, second: ganttEn, firstKey: 'onDe', secondKey: 'onEn'}
            ]) {
                for (const item of cases) {
                    const orig = Neo.create(AddColumnButton, {appName, gantt: direction.first.id, ...item.config});
                    expect(orig.text, `${item.name} initial`).toBe(item[direction.firstKey]);

                    const missing1 = [],
                          saved1   = JSON.parse(JSON.stringify(orig.toConfig({missing: missing1})));
                    expect(missing1).toEqual([]);

                    const copy1 = Neo.create({...saved1, appName});
                    expect(copy1.text, `${item.name} copy1 initial`).toBe(item[direction.firstKey]);

                    // Switch both to second Gantt
                    orig.gantt  = direction.second.id;
                    copy1.gantt = direction.second.id;
                    expect(orig.text,  `${item.name} orig switched`).toBe(item[direction.secondKey]);
                    expect(copy1.text, `${item.name} copy1 switched`).toBe(item[direction.secondKey]);

                    // Second save after switching
                    const missing2 = [],
                          saved2   = JSON.parse(JSON.stringify(copy1.toConfig({missing: missing2})));
                    expect(missing2).toEqual([]);

                    const copy2 = Neo.create({...saved2, appName});
                    expect(copy2.text, `${item.name} copy2 initial`).toBe(item[direction.secondKey]);

                    copy2.gantt = direction.first.id;
                    expect(copy2.text, `${item.name} copy2 switched back`).toBe(item[direction.firstKey]);

                    orig.destroy();
                    copy1.destroy();
                    copy2.destroy()
                }
            }

            // Reversible remove/undo through Action.run preserves explicit vs omitted vs custom on rebinding
            for (const item of cases) {
                const ref     = `gantt-btn-${item.name.replace(/\s+/g, '-')}`,
                      created = await runRev({
                          create: {ntype: 'gantt-add-column-button', gantt: ganttEn.id, reference: ref, ...item.config},
                          in    : 'bar'
                      }, {index: 1});

                expect(created.status).toBe('committed');
                expect(bar.items[1].text).toBe(item.onEn);

                expect((await runRev({remove: ref})).status).toBe('committed');
                expect(await service.undo({}, writerA)).toMatchObject({undone: true});

                const restored = bar.items[1];
                expect(restored.text).toBe(item.onEn);
                restored.gantt = ganttDe.id;
                expect(restored.text).toBe(item.onDe);

                // Clean up button for next iteration
                bar.remove(restored);
                transactionService.sweep({id: writerA})
            }
        } finally {
            ganttEn.destroy();
            ganttDe.destroy()
        }
    });

    test('refuses same-id replacement, replaceAt, new parent, moved slot, changed text, withdrawn grant and occupied slot while retaining exact cursor', async () => {
        const created = await runRev({
            create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
            in    : 'bar'
        }, {index: 1});

        const id = created.results[0].value.id;
        await runRev({on: 'approve', set: {text: 'Ship it'}});

        // 1. Externally changed text blocks property Undo and retains cursor
        bar.items[1].text = 'Mutated';
        const beforeText = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1].text).toBe('Mutated');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeText);
        bar.items[1].text = 'Ship it';

        // 2. Withdrawn set grant blocks property Undo, restoring grant lets exact entry work
        app.actionGrants = {agent: ['create', 'remove'], person: ['set']};
        const beforeGrant = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1].text).toBe('Ship it');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeGrant);

        app.actionGrants = {agent: ['create', 'remove', 'set'], person: ['set']};
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].text).toBe('Approve');

        // 3. Moved slot blocks create Undo and retains cursor
        bar.switchItems(0, 1);
        const beforeSlot = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeSlot);
        bar.switchItems(0, 1);

        // 4. Moved to new parent blocks create Undo and retains cursor
        const approve = bar.items[1];
        extraHost.add(approve);
        const beforeParent = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(extraHost.items).toEqual([approve]);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeParent);
        bar.insert(1, approve);

        // 5. Withdrawn remove grant blocks create Undo; restoring grant lets it work
        app.actionGrants = {agent: ['create', 'set'], person: ['set']};
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1]).toBe(approve);
        app.actionGrants = {agent: ['create', 'remove', 'set'], person: ['set']};

        // 6. Redo rename, then remove, then occupy slot -> refuses Undo remove until occupant is cleared
        expect((await service.redo({}, writerA)).redone).toBe(true);
        expect((await runRev({remove: 'approve'})).status).toBe('committed');

        const occupant  = bar.insert(1, {module: Button, text: 'Occupant'});
        const beforeOcc = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items).toEqual([clearBtn, occupant, statusLabel]);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeOcc);

        // Withdrawn create grant also blocks Undo remove
        bar.remove(occupant);
        app.actionGrants = {agent: ['remove', 'set'], person: ['set']};
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        // Restoring grant lets the very same Undo entry work
        app.actionGrants = {agent: ['create', 'remove', 'set'], person: ['set']};
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].id).toBe(id);

        // 7. replaceAt with identical id & JSON refuses Undo of rename
        bar.replaceAt(1, {module: Button, id, reference: 'approve', text: 'Ship it', handler: 'up.onApprove'});
        const replacement   = bar.items[1];
        const beforeReplace = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1]).toBe(replacement);
        expect(replacement.text).toBe('Ship it');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeReplace);
        expect(bar.items[0]).toBe(clearBtn);
        expect(bar.items[2]).toBe(statusLabel);

        // 8. Manual destroy + same-id recreate in same slot also refuses Undo
        bar.remove(replacement);
        const recreated = bar.insert(1, {module: Button, id, reference: 'approve', text: 'Ship it', handler: 'up.onApprove'});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1]).toBe(recreated);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeReplace)
    });

    test('mixed Action.run structural ops with direct set_instance_properties rebind cleanly across two Undo/Redo cycles', async () => {
        const created = await runRev({
            create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
            in    : 'bar'
        }, {index: 1});
        const id = created.results[0].value.id;

        expect(service.setInstanceProperties({id, properties: {text: 'Direct Edit'}}, writerA).success).toBe(true);
        expect((await runRev({remove: 'approve'})).status).toBe('committed');

        for (let cycle = 1; cycle <= 2; cycle++) {
            expect((await service.undo({}, writerA)).undone).toBe(true);
            expect(bar.items[1].id).toBe(id);
            expect(bar.items[1].text).toBe('Direct Edit');

            expect((await service.undo({}, writerA)).undone).toBe(true);
            expect(bar.items[1].text).toBe('Approve');

            expect((await service.undo({}, writerA)).undone).toBe(true);
            expect(bar.items).toEqual([clearBtn, statusLabel]);

            expect((await service.redo({}, writerA)).redone).toBe(true);
            expect(bar.items[1].id).toBe(id);
            expect(bar.items[1].text).toBe('Approve');

            expect((await service.redo({}, writerA)).redone).toBe(true);
            expect(bar.items[1].text).toBe('Direct Edit');

            expect((await service.redo({}, writerA)).redone).toBe(true);
            expect(bar.items).toEqual([clearBtn, statusLabel])
        }
    });

    test('visitor changes their mind: committing a new rename clears Redo yet both older and newer renames undo cleanly', async () => {
        await runRev({
            create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
            in    : 'bar'
        }, {index: 1});
        await runRev({on: 'approve', set: {text: 'Ship it'}});
        await runRev({remove: 'approve'});

        // Undo remove -> restores button
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].text).toBe('Ship it');
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(1);

        // Rename again -> commits and clears Redo
        expect((await runRev({on: 'approve', set: {text: 'Confirm'}})).status).toBe('committed');
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);
        expect(bar.items[1].text).toBe('Confirm');

        // Undo both renames AND original creation
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].text).toBe('Ship it');

        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].text).toBe('Approve');

        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items).toEqual([clearBtn, statusLabel])
    });

    test('writer isolation: A old rename stays refused after B removes and restores the button, even after A restores B copy', async () => {
        // Create initial button
        const created = await runRev({
            create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
            in    : 'bar'
        }, {index: 1});
        const id = created.results[0].value.id;

        // A changes the name
        expect((await runRev({on: 'approve', set: {text: 'Named by A'}})).status).toBe('committed');
        expect(bar.items[1].text).toBe('Named by A');

        // A's lease expires / releases
        writeGuard.releaseAgent(writerA);

        // B removes and restores that button, then disconnects
        expect((await runRev({remove: 'approve'}, {context: writerB})).status).toBe('committed');
        expect((await service.undo({}, writerB)).undone).toBe(true);
        expect(bar.items[1].id).toBe(id);
        expect(bar.items[1].text).toBe('Named by A');

        writeGuard.releaseAgent(writerB);
        transactionService.sweep({id: writerB});

        // A removes and restores B's copy
        expect((await runRev({remove: 'approve'})).status).toBe('committed');
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].id).toBe(id);

        // A gives the restored button a new rename and undoes it successfully
        expect((await runRev({on: 'approve', set: {text: 'New A Name'}})).status).toBe('committed');
        expect(bar.items[1].text).toBe('New A Name');
        expect((await service.undo({}, writerA)).undone).toBe(true);
        expect(bar.items[1].text).toBe('Named by A');

        // A's OLD rename from before B's restore must still be refused and leave B's copy alone
        const beforeOldUndo = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items[1].text).toBe('Named by A');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeOldUndo)
    });

    test('undo of a retained rename still works when the creation has aged out of history', async () => {
        const boundedClient = createClient({maxStackDepth: 3}),
              boundedSvc    = boundedClient.services.instance,
              boundedTx     = boundedClient.transactionService;

        try {
            const runBounded = (action, options={}) => Action.run({
                action,
                client    : boundedClient,
                context   : writerA,
                host,
                reversible: true,
                writer    : 'agent',
                ...options
            });

            // 1. Create approve (tx 1)
            await runBounded({
                create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
                in    : 'bar'
            }, {index: 1});
            // 2. Rename approve (tx 2)
            await runBounded({on: 'approve', set: {text: 'Renamed'}});
            // 3. Edit clear button (tx 3)
            await runBounded({on: 'clear-btn', set: {text: 'Reset'}});
            // 4. Remove approve (tx 4 -> evicts tx 1 creation!)
            await runBounded({remove: 'approve'});

            expect(boundedTx.stackOf({id: writerA}).committed).toHaveLength(3);

            // Undo remove (restores approve and rebinds retained rename tx 2)
            expect((await boundedSvc.undo({}, writerA)).undone).toBe(true);
            expect(bar.items[1].text).toBe('Renamed');

            // Undo clear button edit (tx 3)
            expect((await boundedSvc.undo({}, writerA)).undone).toBe(true);
            expect(clearBtn.text).toBe('Clear decision');

            // Undo retained rename (tx 2) still works even though tx 1 aged out!
            expect((await boundedSvc.undo({}, writerA)).undone).toBe(true);
            expect(bar.items[1].text).toBe('Approve');

            // Creation aged out -> nothing left to undo
            expect(await boundedSvc.undo({}, writerA)).toEqual({undone: false, reason: 'nothing-to-undo'})
        } finally {
            boundedSvc.destroy();
            boundedTx.destroy();
            boundedClient.writeGuard.destroy()
        }
    });

    test('disconnect release, bounded eviction, and export hygiene expose no live instance, callback, or endpoint token', async () => {
        const created = await runRev({
            create: {
                ntype    : 'button',
                reference: 'approve',
                text     : 'Approve',
                handler  : 'up.onApprove'
            },
            in: 'bar'
        }, {index: 1});

        // Receipt is plain data only
        expect(JSON.parse(JSON.stringify(created))).toEqual(created);

        const stack = transactionService.stackOf({id: writerA}),
              txId  = stack.committed[0].txId,
              saved = await service.saveTransaction({txId}, writerA),
              list  = await service.listTransactions({}, writerA);

        expect(saved.saved).toBe(true);
        expect(saved.transaction.ops[0]).not.toHaveProperty('endpoint');
        expect(stack.committed[0].ops[0]).not.toHaveProperty('endpoint');
        expect(JSON.stringify(saved)).not.toContain('property-target');
        expect(JSON.stringify(stack)).not.toContain('property-target');
        expect(JSON.stringify(list)).not.toContain('property-target');
        expect(JSON.stringify([...transactionService.sessions.values()])).not.toContain('property-target');

        // Disconnect sweeps both locks and history
        expect(writeGuard.heldLocks().length).toBeGreaterThan(0);
        writeGuard.releaseAgent(writerA);
        expect(transactionService.sweep({id: writerA})).toEqual({swept: true});
        expect(writeGuard.heldLocks()).toEqual([]);
        expect(transactionService.stackOf({id: writerA})).toEqual({open: null, committed: [], redo: []})
    })
});
