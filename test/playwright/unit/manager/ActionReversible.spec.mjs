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
 * @summary Button subclass whose `beforeSetText` appends `'!'` on every non-empty string assignment.
 * @class Test.Unit.Manager.ActionReversible.DecoratingButton
 * @extends Neo.button.Base
 */
class DecoratingButton extends Button {
    static config = {
        className: 'Test.Unit.Manager.ActionReversible.DecoratingButton',
        ntype    : 'action-reversible-decorating-button'
    }

    /**
     * @member {Number} beforeSetTextCalls=0
     */
    beforeSetTextCalls = 0

    /**
     * @param {String|null} value
     * @returns {String|null}
     * @protected
     */
    beforeSetText(value) {
        this.beforeSetTextCalls++;
        return typeof value === 'string' ? value + '!' : value
    }
}
DecoratingButton = Neo.setupClass(DecoratingButton);

/**
 * @summary Button subclass whose text decoration can be toggled after admission to verify replay-time divergence refusal.
 * @class Test.Unit.Manager.ActionReversible.ToggleDecoratingButton
 * @extends Neo.button.Base
 */
class ToggleDecoratingButton extends Button {
    /**
     * @member {Boolean} decorate=false
     * @static
     */
    static decorate = false

    static config = {
        className: 'Test.Unit.Manager.ActionReversible.ToggleDecoratingButton',
        ntype    : 'action-reversible-toggle-decorating-button'
    }

    /**
     * @param {String|null} value
     * @returns {String|null}
     * @protected
     */
    beforeSetText(value) {
        return ToggleDecoratingButton.decorate && typeof value === 'string' ? value + '!' : value
    }
}
ToggleDecoratingButton = Neo.setupClass(ToggleDecoratingButton);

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
    });

    test('RA-1: distinguishes an absent tail neighbor from an untracked person-added occupant on Undo and Redo', async () => {
        // Install a button whose person-click appends a new untracked button to the tail of bar
        const personAdder = bar.insert(0, {
            module   : Button,
            reference: 'person-adder',
            text     : 'Add note',
            handler  : {create: {ntype: 'button', text: 'Person note'}, in: 'bar'}
        });

        // Create Approve at the tail (afterTarget === null), click it, then remove it
        const created = await runRev({
            create: {
                ntype    : 'button',
                reference: 'approve',
                text     : 'Approve',
                handler  : {set: {status: 'approved'}, on: 'state'}
            },
            in: 'bar'
        });

        expect(created.status).toBe('committed');
        const id = created.results[0].value.id;
        expect(bar.items.at(-1).id).toBe(id);

        await bar.items.at(-1).callHandler({});
        expect(provider.getData('status')).toBe('approved');
        provider.setData('status', 'pending');

        expect((await runRev({remove: 'approve'})).status).toBe('committed');
        expect(bar.items.map(i => i.id)).toEqual([personAdder.id, clearBtn.id, statusLabel.id]);

        // Person clicks personAdder, appending an untracked button into the tail slot
        await personAdder.callHandler({});
        expect(bar.items).toHaveLength(4);
        const personBtn = bar.items[3];
        expect(personBtn.text).toBe('Person note');

        // Undo of remove MUST refuse because the tail slot is now occupied by an untracked sibling
        const beforeUndo = transactionService.stackOf({id: writerA});
        expect(await service.undo({}, writerA)).toMatchObject({undone: false, reason: expect.stringMatching(/^stale-slot:/)});
        expect(bar.items).toEqual([personAdder, clearBtn, statusLabel, personBtn]);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeUndo);

        // Removing the person obstruction lets the exact same Undo cursor succeed cleanly
        bar.remove(personBtn);
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(bar.items.map(i => i.id)).toEqual([personAdder.id, clearBtn.id, statusLabel.id, id]);

        // Undo create (Approve removed again; stacks 0/2), then occupy tail before Redo of create
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(bar.items).toEqual([personAdder, clearBtn, statusLabel]);

        await personAdder.callHandler({});
        const personBtn2 = bar.items[3];
        const beforeRedo = transactionService.stackOf({id: writerA});
        expect(await service.redo({}, writerA)).toMatchObject({redone: false, reason: expect.stringMatching(/^stale-slot:/)});
        expect(bar.items).toEqual([personAdder, clearBtn, statusLabel, personBtn2]);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeRedo);

        // Clearing the obstruction lets Redo of create succeed at the tail
        bar.remove(personBtn2);
        expect(await service.redo({}, writerA)).toMatchObject({redone: true});
        expect(bar.items.map(i => i.id)).toEqual([personAdder.id, clearBtn.id, statusLabel.id, id])
    });

    test('RA-1: preserves checked parent and slot for a retained rename across reconstruction (moveTo and reparent)', async () => {
        const created = await runRev({
            create: {ntype: 'button', reference: 'approve', text: 'Approve', handler: 'up.onApprove'},
            in    : 'bar'
        }, {index: 1});
        expect(created.status).toBe('committed');
        const id = created.results[0].value.id;

        expect((await runRev({on: 'approve', set: {text: 'Ship it'}})).status).toBe('committed');
        expect((await runRev({remove: 'approve'})).status).toBe('committed');

        // Undo remove -> reconstructs approve at bar[1] (stacks 2/1)
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        const restored = bar.items[1];
        expect(restored.id).toBe(id);
        expect(restored.text).toBe('Ship it');

        // 1. Moving within parent via bar.moveTo(1, 0) blocks the preceding rename Undo
        bar.moveTo(1, 0);
        expect(bar.items[0]).toBe(restored);
        const beforeMove = transactionService.stackOf({id: writerA});
        expect(await service.undo({}, writerA)).toMatchObject({undone: false, reason: expect.stringMatching(/^stale-slot:/)});
        expect(restored.text).toBe('Ship it');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeMove);

        // Moving back lets the same cursor Undo cleanly
        bar.moveTo(0, 1);
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(restored.text).toBe('Approve');

        // Redo rename back to 'Ship it' (stacks 2/1)
        expect(await service.redo({}, writerA)).toMatchObject({redone: true});
        expect(restored.text).toBe('Ship it');

        // 2. Reparenting via otherBox.add(item) blocks the preceding rename Undo
        extraHost.add(restored);
        expect(extraHost.items).toEqual([restored]);
        const beforeReparent = transactionService.stackOf({id: writerA});
        expect(await service.undo({}, writerA)).toMatchObject({undone: false, reason: expect.stringMatching(/^stale-slot:/)});
        expect(restored.text).toBe('Ship it');
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeReparent);

        // Restoring to bar[1] lets the same cursor Undo cleanly
        bar.insert(1, restored);
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(restored.text).toBe('Approve')
    });

    test('RA-2: refuses non-idempotent DecoratingButton create/remove pre-mutation and verifies detached reconstruction before insertion', async () => {
        const events = [];
        bar.on('insert', data => events.push({type: 'insert', data}));
        bar.on('remove', data => events.push({type: 'remove', data}));

        // (a) DecoratingButton create refuses pre-mutation (never promises reversible: true or strands Redo at 0/1)
        const beforeCreateCount = Neo.manager.Instance.count;
        const refusedCreate     = await runRev({
            create: {ntype: 'action-reversible-decorating-button', reference: 'dec-create', text: 'Approve'},
            in    : 'bar'
        }, {index: 1});
        await bar.promiseUpdate();
        await Promise.resolve();

        expect(refusedCreate.status).toBe('refused');
        expect(refusedCreate.results).toEqual([]);
        expect(events).toEqual([]);
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(bar.getReference('dec-create')).toBeNull();
        expect(Neo.manager.Instance.count).toBe(beforeCreateCount);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(0);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);

        // (b) Mounted DecoratingButton (including explicit authored id) refuses remove pre-mutation without losing live id
        const mountedDec = bar.insert(1, {
            module   : DecoratingButton,
            id       : 'explicit-decorating-btn',
            reference: 'dec-remove',
            text     : 'Approve'
        });
        expect(mountedDec.text).toBe('Approve!');
        await bar.promiseUpdate();
        await Promise.resolve();
        events.length = 0;

        const beforeRemoveCount = Neo.manager.Instance.count;
        const refusedRemove     = await runRev({remove: 'dec-remove'});
        await bar.promiseUpdate();
        await Promise.resolve();

        expect(refusedRemove.status).toBe('refused');
        expect(refusedRemove.results).toEqual([]);
        expect(events).toEqual([]);
        expect(bar.items).toEqual([clearBtn, mountedDec, statusLabel]);
        expect(Neo.get('explicit-decorating-btn')).toBe(mountedDec);
        expect(Neo.getComponent('explicit-decorating-btn')).toBe(mountedDec);
        expect(Neo.manager.Instance.count).toBe(beforeRemoveCount);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(0);
        bar.remove(mountedDec);
        events.length = 0;

        // (c) Post-admission decorator change (ToggleDecoratingButton) refuses Undo detached before insertion
        ToggleDecoratingButton.decorate = false;
        try {
            const createdToggle = await runRev({
                create: {ntype: 'action-reversible-toggle-decorating-button', reference: 'toggle-btn', text: 'Approve'},
                in    : 'bar'
            }, {index: 1});

            expect(createdToggle.status).toBe('committed');
            const toggleId = createdToggle.results[0].value.id;
            expect(bar.items[1].text).toBe('Approve');

            expect((await runRev({remove: 'toggle-btn'})).status).toBe('committed');
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            await bar.promiseUpdate();
            await Promise.resolve();
            events.length = 0;

            ToggleDecoratingButton.decorate = true;

            const beforeToggleCount = Neo.manager.Instance.count,
                  beforeToggleStack = transactionService.stackOf({id: writerA});

            const refusedToggle = await service.undo({}, writerA);
            await bar.promiseUpdate();
            await Promise.resolve();

            expect(refusedToggle.undone).toBe(false);
            expect(events).toEqual([]);
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(toggleId)).toBeNull();
            expect(Neo.getComponent(toggleId)).toBeNull();
            expect(Neo.manager.Instance.count).toBe(beforeToggleCount);
            expect(transactionService.stackOf({id: writerA})).toEqual(beforeToggleStack);
            expect(beforeToggleStack.committed).toHaveLength(2);
            expect(beforeToggleStack.redo).toHaveLength(0);

            ToggleDecoratingButton.decorate = false;
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items[1].id).toBe(toggleId);
            expect(bar.items[1].text).toBe('Approve');
            bar.remove(bar.items[1])
        } finally {
            ToggleDecoratingButton.decorate = false
        }

        // Reset stack for (d)
        transactionService.sweep({id: writerA});

        // (d) Mutating bar.itemDefaults = {disabled: true} while button is absent refuses before insert
        const createdBtn = await runRev({
            create: {ntype: 'button', reference: 'plain-btn', text: 'Approve'},
            in    : 'bar'
        }, {index: 1});

        expect(createdBtn.status).toBe('committed');
        const plainId = createdBtn.results[0].value.id;
        expect(bar.items[1].disabled).toBe(false);

        expect((await runRev({remove: 'plain-btn'})).status).toBe('committed');
        await bar.promiseUpdate();
        await Promise.resolve();
        events.length = 0;

        bar.itemDefaults = {disabled: true};

        const beforeDefCount = Neo.manager.Instance.count,
              beforeDefStack = transactionService.stackOf({id: writerA});

        const refusedDef = await service.undo({}, writerA);
        await bar.promiseUpdate();
        await Promise.resolve();

        expect(refusedDef.undone).toBe(false);
        expect(events).toEqual([]);
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(Neo.get(plainId)).toBeNull();
        expect(Neo.getComponent(plainId)).toBeNull();
        expect(Neo.manager.Instance.count).toBe(beforeDefCount);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeDefStack);

        // Restoring bar.itemDefaults lets the exact same Undo succeed cleanly
        bar.itemDefaults = null;
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});
        expect(bar.items[1].id).toBe(plainId);
        expect(bar.items[1].disabled).toBe(false);

        // (e) Explicit override against active bar.itemDefaults + explicit authored id still admit & replay cleanly
        bar.itemDefaults = {disabled: true};
        try {
            const explicitBtn = await runRev({
                create: {ntype: 'button', id: 'explicit-enabled-btn', reference: 'enabled-override', text: 'Go', disabled: false},
                in    : 'bar'
            }, {index: 2});

            expect(explicitBtn.status).toBe('committed');
            expect(explicitBtn.results[0].reversible).toBe(true);
            expect(bar.items[2].id).toBe('explicit-enabled-btn');
            expect(bar.items[2].disabled).toBe(false);

            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(Neo.get('explicit-enabled-btn')).toBeNull();
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items[2].id).toBe('explicit-enabled-btn');
            expect(bar.items[2].disabled).toBe(false)
        } finally {
            bar.itemDefaults = null
        }
    });

    test('RA-3: refused reversible sets publish zero transient observer notifications and reject id changes before mutation', async () => {
        // (a) ExpandingButton with live observeConfig sees ZERO notifications on refused set
        const createdExp = await runRev({
            create: {ntype: 'action-reversible-expanding-button', reference: 'exp-btn', text: 'Approve'},
            in    : 'bar'
        }, {index: 1});
        expect(createdExp.status).toBe('committed');

        const expBtn = bar.items[1],
              seen   = [],
              off    = service.observeConfig(expBtn, 'text', value => seen.push(value.length));

        try {
            const refusedExp = await runRev({on: 'exp-btn', set: {text: 'expand'}});
            expect(refusedExp.status).toBe('refused');
            expect(refusedExp.results).toEqual([]);
            expect(seen).toEqual([]);
            expect(expBtn.text).toBe('Approve');

            // Ordinary edits still work and notify once
            const okExp = await runRev({on: 'exp-btn', set: {text: 'Ship it'}});
            expect(okExp.status).toBe('committed');
            expect(expBtn.text).toBe('Ship it');
            expect(seen).toEqual([7])
        } finally {
            off()
        }

        // Decorating beforeSetText runs exactly once on accepted reversible set (never double-decorates)
        const decBtn = bar.insert(2, {module: DecoratingButton, reference: 'dec-once', text: 'Start'});
        decBtn.beforeSetTextCalls = 0;

        const okDec = await runRev({on: 'dec-once', set: {text: 'Ship'}});
        expect(okDec.status).toBe('committed');
        expect(decBtn.text).toBe('Ship!');
        expect(decBtn.beforeSetTextCalls).toBe(1);

        // (b) Reversible set({id}) rejects BEFORE mutating instance.id or registries
        const originalId  = expBtn.id,
              beforeStack = transactionService.stackOf({id: writerA}),
              refusedId   = await runRev({on: 'exp-btn', set: {id: 'mutated-id'}});

        expect(refusedId.status).toBe('refused');
        expect(refusedId.results).toEqual([]);
        expect(expBtn.id).toBe(originalId);
        expect(Neo.get(originalId)).toBe(expBtn);
        expect(Neo.getComponent(originalId)).toBe(expBtn);
        expect(Neo.get('mutated-id')).toBeNull();
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeStack)
    });

    test('RA-4: preserves omitted vs explicit AddColumnButton label through rename Undo, locale rebind, and creation Undo', async () => {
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
            ganttEn = makeGantt('ra4-gantt-en', {addColumn: 'Add column'}),
            ganttDe = makeGantt('ra4-gantt-de', {addColumn: 'Spalte hinzufügen'});

        try {
            // 1. Omitted-label AddColumnButton
            expect((await runRev({
                create: {ntype: 'gantt-add-column-button', gantt: ganttEn.id, reference: 'omitted-col-btn'},
                in    : 'bar'
            }, {index: 1})).status).toBe('committed');

            const omittedBtn = bar.items[1];
            expect(omittedBtn.text).toBe('Add column');
            expect(Object.hasOwn(omittedBtn.toConfig(), 'text')).toBe(false);

            expect((await runRev({on: 'omitted-col-btn', set: {text: 'New'}})).status).toBe('committed');
            expect(omittedBtn.text).toBe('New');
            expect(omittedBtn.toConfig().text).toBe('New');

            // Undo rename -> restores omitted behavior (toConfig omits text, follows German on rebind)
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(omittedBtn.text).toBe('Add column');
            expect(Object.hasOwn(omittedBtn.toConfig(), 'text')).toBe(false);

            omittedBtn.gantt = ganttDe.id;
            expect(omittedBtn.text).toBe('Spalte hinzufügen');
            omittedBtn.gantt = ganttEn.id;
            expect(omittedBtn.text).toBe('Add column');

            // Preceding creation Undo succeeds cleanly
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel]);

            // Redo both and Undo rename again
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items[1].text).toBe('Add column');
            expect(Object.hasOwn(bar.items[1].toConfig(), 'text')).toBe(false);
            expect(await service.redo({}, writerA)).toMatchObject({redone: true});
            expect(bar.items[1].text).toBe('New');
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(Object.hasOwn(bar.items[1].toConfig(), 'text')).toBe(false);
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});

            // 2. Explicit-label AddColumnButton ('Add column')
            expect((await runRev({
                create: {ntype: 'gantt-add-column-button', gantt: ganttEn.id, reference: 'explicit-col-btn', text: 'Add column'},
                in    : 'bar'
            }, {index: 1})).status).toBe('committed');

            const explicitBtn = bar.items[1];
            expect(explicitBtn.toConfig().text).toBe('Add column');

            expect((await runRev({on: 'explicit-col-btn', set: {text: 'New'}})).status).toBe('committed');
            expect(explicitBtn.text).toBe('New');

            // Undo rename -> preserves explicit text (toConfig keeps text, German rebind keeps 'Add column')
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(explicitBtn.text).toBe('Add column');
            expect(explicitBtn.toConfig().text).toBe('Add column');

            explicitBtn.gantt = ganttDe.id;
            expect(explicitBtn.text).toBe('Add column');
            explicitBtn.gantt = ganttEn.id;

            // Preceding creation Undo succeeds cleanly
            expect(await service.undo({}, writerA)).toMatchObject({undone: true});
            expect(bar.items).toEqual([clearBtn, statusLabel])
        } finally {
            ganttEn.destroy();
            ganttDe.destroy()
        }
    });

    test('RA-5: multi-step structural named batches replay atomically and refuse stale interference before mutating', async () => {
        // 1. Two buttons inserted at index 1 in one named batch
        expect(await service.beginTransaction({name: 'two-at-index-1'}, writerA)).toMatchObject({opened: true});
        const first  = await runRev({create: {ntype: 'button', reference: 'batch-a', text: 'First'},  in: 'bar'}, {index: 1});
        const second = await runRev({create: {ntype: 'button', reference: 'batch-b', text: 'Second'}, in: 'bar'}, {index: 1});
        expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});

        const firstId  = first.results[0].value.id,
              secondId = second.results[0].value.id;

        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, secondId, firstId, statusLabel.id]);

        // Stale external interference on step 2 (first) refuses the ENTIRE batch before removing second
        bar.items[2].text = 'Mutated';
        const beforeStale = transactionService.stackOf({id: writerA});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, secondId, firstId, statusLabel.id]);
        expect(transactionService.stackOf({id: writerA})).toEqual(beforeStale);
        bar.items[2].text = 'First';

        // Two full Undo/Redo cycles preserve exact ids and order
        for (let cycle = 1; cycle <= 2; cycle++) {
            expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(firstId)).toBeNull();
            expect(Neo.get(secondId)).toBeNull();

            expect(await service.redo({}, writerA)).toMatchObject({redone: true, reapplied: 2});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, secondId, firstId, statusLabel.id]);
            expect(bar.items[1].text).toBe('Second');
            expect(bar.items[2].text).toBe('First')
        }

        // Undo back to clean bar
        expect(await service.undo({}, writerA)).toMatchObject({undone: true});

        // 2. Create then remove in one named batch
        expect(await service.beginTransaction({name: 'create-then-remove'}, writerA)).toMatchObject({opened: true});
        const ephem = await runRev({create: {ntype: 'button', reference: 'ephemeral', text: 'Temp'}, in: 'bar'}, {index: 1});
        expect(ephem.status).toBe('committed');
        expect((await runRev({remove: 'ephemeral'})).status).toBe('committed');
        expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        // Occupied slot blocks the batch before any live mutation
        const occ = bar.insert(1, {module: Button, text: 'Blocker'});
        expect((await service.undo({}, writerA)).undone).toBe(false);
        expect(bar.items).toEqual([clearBtn, occ, statusLabel]);
        bar.remove(occ);

        for (let cycle = 1; cycle <= 2; cycle++) {
            expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(ephem.results[0].value.id)).toBeNull();

            expect(await service.redo({}, writerA)).toMatchObject({redone: true, reapplied: 2});
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(ephem.results[0].value.id)).toBeNull()
        }

        // 3. Working controls: create + rename in one batch, and rename + remove in one batch
        expect(await service.beginTransaction({name: 'create-and-rename'}, writerA)).toMatchObject({opened: true});
        const cr = await runRev({create: {ntype: 'button', reference: 'ctrl-btn', text: 'Init'}, in: 'bar'}, {index: 1});
        expect((await runRev({on: 'ctrl-btn', set: {text: 'Renamed'}})).status).toBe('committed');
        expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});
        expect(bar.items[1].text).toBe('Renamed');

        expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(await service.redo({}, writerA)).toMatchObject({redone: true, reapplied: 2});
        expect(bar.items[1].id).toBe(cr.results[0].value.id);
        expect(bar.items[1].text).toBe('Renamed');

        expect(await service.beginTransaction({name: 'rename-and-remove'}, writerA)).toMatchObject({opened: true});
        expect((await runRev({on: 'ctrl-btn', set: {text: 'Final'}})).status).toBe('committed');
        expect((await runRev({remove: 'ctrl-btn'})).status).toBe('committed');
        expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel]);

        expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
        expect(bar.items[1].id).toBe(cr.results[0].value.id);
        expect(bar.items[1].text).toBe('Renamed');
        expect(await service.redo({}, writerA)).toMatchObject({redone: true, reapplied: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel])
    });

    test('RA-5: two-button structural batch Undo stays atomic on changed itemDefaults or post-admission divergence and recovers cleanly', async () => {
        const events = [];
        bar.on('insert', data => events.push({type: 'insert', data}));

        // Create two ordinary buttons at indices 1 and 2; only the second declares disabled: true
        const first  = await runRev({create: {ntype: 'button', reference: 'first-btn',  text: 'First'},                 in: 'bar'}, {index: 1});
        const second = await runRev({create: {ntype: 'button', reference: 'second-btn', text: 'Second', disabled: true}, in: 'bar'}, {index: 2});
        expect(first.status).toBe('committed');
        expect(second.status).toBe('committed');

        const firstId  = first.results[0].value.id,
              secondId = second.results[0].value.id;

        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, firstId, secondId, statusLabel.id]);
        expect(bar.items[1].disabled).toBe(false);
        expect(bar.items[2].disabled).toBe(true);

        // Transaction: remove first, remove second, commit
        expect(await service.beginTransaction({name: 'remove-two'}, writerA)).toMatchObject({opened: true});
        expect((await runRev({remove: 'first-btn'})).status).toBe('committed');
        expect((await runRev({remove: 'second-btn'})).status).toBe('committed');
        expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(3);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);

        await bar.promiseUpdate();
        await Promise.resolve();
        events.length = 0;

        // Mutate bar.itemDefaults = {disabled: true}: Undo restores second (matches) then first (diverges)
        bar.itemDefaults = {disabled: true};
        const beforeCount = Neo.manager.Instance.count;

        const refused = await service.undo({}, writerA);
        await bar.promiseUpdate();
        await Promise.resolve();

        expect(refused.undone).toBe(false);
        expect(refused.reason).toContain('diverged');
        expect(events).toEqual([]);
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(Neo.get(firstId)).toBeNull();
        expect(Neo.getComponent(firstId)).toBeNull();
        expect(Neo.get(secondId)).toBeNull();
        expect(Neo.getComponent(secondId)).toBeNull();
        expect(Neo.manager.Instance.count).toBe(beforeCount);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(3);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);

        // Reset bar.itemDefaults = null and retry Undo -> BOTH buttons return together at 2/1 with zero id-occupied error
        bar.itemDefaults = null;
        const retried = await service.undo({}, writerA);
        expect(retried).toMatchObject({undone: true, reverted: 2});
        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, firstId, secondId, statusLabel.id]);
        expect(bar.items[1].disabled).toBe(false);
        expect(bar.items[2].disabled).toBe(true);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(2);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(1);

        // Unchanged-defaults control: Redo removes both (3/0) and Undo brings both back together (2/1)
        expect(await service.redo({}, writerA)).toMatchObject({redone: true, reapplied: 2});
        expect(bar.items).toEqual([clearBtn, statusLabel]);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(3);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);

        expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
        expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, firstId, secondId, statusLabel.id]);
        expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(2);
        expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(1);

        // Clean up and verify post-admission decorator divergence on first button with unchanged defaults
        bar.remove(bar.items[1]);
        bar.remove(bar.items[1]);
        transactionService.sweep({id: writerA});

        ToggleDecoratingButton.decorate = false;
        try {
            const decFirst  = await runRev({create: {ntype: 'action-reversible-toggle-decorating-button', reference: 't-first', text: 'First'}, in: 'bar'}, {index: 1});
            const ordSecond = await runRev({create: {ntype: 'button', reference: 't-second', text: 'Second', disabled: true}, in: 'bar'}, {index: 2});
            expect(decFirst.status).toBe('committed');
            expect(ordSecond.status).toBe('committed');

            const decFirstId  = decFirst.results[0].value.id,
                  ordSecondId = ordSecond.results[0].value.id;

            expect(await service.beginTransaction({name: 'remove-toggle-pair'}, writerA)).toMatchObject({opened: true});
            expect((await runRev({remove: 't-first'})).status).toBe('committed');
            expect((await runRev({remove: 't-second'})).status).toBe('committed');
            expect(await service.commitTransaction({}, writerA)).toMatchObject({committed: true, ops: 2});

            await bar.promiseUpdate();
            await Promise.resolve();
            events.length = 0;

            ToggleDecoratingButton.decorate = true;
            const beforeToggleCount = Neo.manager.Instance.count;
            const refusedPair       = await service.undo({}, writerA);
            await bar.promiseUpdate();
            await Promise.resolve();

            expect(refusedPair.undone).toBe(false);
            expect(events).toEqual([]);
            expect(bar.items).toEqual([clearBtn, statusLabel]);
            expect(Neo.get(decFirstId)).toBeNull();
            expect(Neo.getComponent(decFirstId)).toBeNull();
            expect(Neo.get(ordSecondId)).toBeNull();
            expect(Neo.getComponent(ordSecondId)).toBeNull();
            expect(Neo.manager.Instance.count).toBe(beforeToggleCount);
            expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(3);
            expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(0);

            ToggleDecoratingButton.decorate = false;
            expect(await service.undo({}, writerA)).toMatchObject({undone: true, reverted: 2});
            expect(bar.items.map(i => i.id)).toEqual([clearBtn.id, decFirstId, ordSecondId, statusLabel.id]);
            expect(transactionService.stackOf({id: writerA}).committed).toHaveLength(2);
            expect(transactionService.stackOf({id: writerA}).redo).toHaveLength(1)
        } finally {
            ToggleDecoratingButton.decorate = false
        }
    })
});
