import {setup} from '../../../setup.mjs';

const appName = 'InstanceServiceComponentReplayTest';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../src/Neo.mjs';
import * as core               from '../../../../../src/core/_export.mjs';
import Button                  from '../../../../../src/button/Base.mjs';
import Container               from '../../../../../src/container/Base.mjs';
import ComponentManager        from '../../../../../src/manager/Component.mjs'; // binds Neo.getComponent + registers components
import InstanceManager         from '../../../../../src/manager/Instance.mjs';  // binds Neo.get + registers instances
import InstanceService         from '../../../../../src/ai/client/InstanceService.mjs';
import TransactionService      from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard              from '../../../../../src/ai/WriteGuard.mjs';
import {dispatchServiceMethod} from '../../../../../src/ai/client/resolveServiceMethod.mjs';
import {
    createComponentArgCases,
    removeComponentArgCases
} from '../componentToolArgFixtures.mjs';

// `create_component` and `remove_component` are recorded as their tool names, so redo and replay re-dispatch those
// names through Client#handleRequest. These tests drive the server's call_method shape through the same prefix
// resolution the Client uses, with a real container and real components: undo restores or removes the live child,
// redo repeats the tool, and a saved creation replays as one undoable transaction.

const ID = {agentId: 'agent-a', sessionId: 'sess-a'};

test.describe('Neo.ai.client.InstanceService — create_component and remove_component redo/replay', () => {
    let container, service, serviceMap, transactionService;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);
        serviceMap         = {};

        const client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            handleRequest: (method, params, context) => dispatchServiceMethod(serviceMap, method, params, context)
        };

        service = Neo.create(InstanceService, {client});
        InstanceService.registerMethods(serviceMap, service);

        container = Neo.create(Container, {appName, id: 'component-replay-container', items: []});
        container.promiseUpdate = async () => ({})
    });

    test.afterEach(() => {
        !container?.isDestroyed && container.destroy();
        service?.destroy();
        transactionService?.destroy()
    });

    const liveItems = () => container.items.filter(item => !item.isDestroyed);

    test('create_component redo re-adds the button with its class after undo', async () => {
        await dispatchServiceMethod(serviceMap, 'call_method', {
            id      : container.id,
            method  : 'add',
            args    : [{ntype: 'button', text: 'Redo create'}],
            undoKind: 'create_component'
        }, ID);

        expect(liveItems()).toHaveLength(1);
        expect(liveItems()[0]).toBeInstanceOf(Button);
        expect(liveItems()[0].className).toBe('Neo.button.Base');
        expect(liveItems()[0].text).toBe('Redo create');

        const captured = transactionService.stackOf({id: ID}).committed[0].ops[0];
        expect(captured.forward.args.config).toMatchObject({ntype: 'button', text: 'Redo create'});

        const undo = await service.undo({}, ID);
        expect(undo.undone).toBe(true);
        expect(liveItems()).toHaveLength(0);

        const redo = await service.redo({}, ID);
        expect(redo.redone).toBe(true);
        expect(liveItems()).toHaveLength(1);
        expect(liveItems()[0]).toBeInstanceOf(Button);
        expect(liveItems()[0].className).toBe('Neo.button.Base');
        expect(liveItems()[0].text).toBe('Redo create')
    });

    test('remove_component redo removes the restored button again', async () => {
        const child   = container.add({ntype: 'button', text: 'Redo remove'}),
              childId = child.id;

        expect(liveItems()).toHaveLength(1);

        await dispatchServiceMethod(serviceMap, 'call_method', {
            id      : childId,
            method  : 'destroy',
            args    : [true],
            undoKind: 'remove_component'
        }, ID);

        expect(Neo.getComponent(childId)).toBeNull();
        expect(liveItems()).toHaveLength(0);

        const undo = await service.undo({}, ID);
        expect(undo.undone).toBe(true);
        expect(Neo.getComponent(childId)).toBeInstanceOf(Button);
        expect(liveItems()).toHaveLength(1);
        expect(liveItems()[0].text).toBe('Redo remove');

        const redo = await service.redo({}, ID);
        expect(redo.redone).toBe(true);
        expect(Neo.getComponent(childId)).toBeNull();
        expect(liveItems()).toHaveLength(0);
        expect(liveItems().filter(item => item.text === 'Redo remove')).toHaveLength(0)
    });

    test('replay_transaction re-adds a saved creation and undo takes the replay back', async () => {
        await dispatchServiceMethod(serviceMap, 'call_method', {
            id      : container.id,
            method  : 'add',
            args    : [{ntype: 'button', text: 'Replay create'}],
            undoKind: 'create_component'
        }, ID);

        const savedTx = transactionService.stackOf({id: ID}).committed[0],
              saved   = await service.saveTransaction({txId: savedTx.txId}, ID);

        expect(saved.saved).toBe(true);

        const replay = await service.replayTransaction({
            archiveId: 'archive-create',
            ops      : saved.transaction.ops
        }, ID);

        expect(replay).toEqual({
            replayed       : true,
            txId           : 'replay:archive-create',
            ops            : 1,
            sourceArchiveId: 'archive-create'
        });
        expect(liveItems()).toHaveLength(2);
        expect(liveItems().filter(item => item instanceof Button && item.text === 'Replay create')).toHaveLength(2);

        const undo = await service.undo({}, ID);
        expect(undo.undone).toBe(true);
        expect(liveItems()).toHaveLength(1);
        expect(liveItems()[0]).toBeInstanceOf(Button);
        expect(liveItems()[0].text).toBe('Replay create')
    });

    test('replay_transaction refuses a saved creation with no ntype or className and leaves the parent unchanged', async () => {
        const legacyOps = [{
            sequenceId       : 'legacy-create-1',
            originWriter     : ID,
            targetSubtreePath: [container.id],
            forward          : {
                tool: 'create_component',
                args: {parentId: container.id, config: {id: 'legacy-child', text: 'Legacy'}}
            },
            reverse: {tool: 'call_method', args: {id: 'legacy-child', method: 'destroy', args: [true]}},
            label  : `create legacy child in ${container.id}`
        }];

        const result = await service.replayTransaction({
            archiveId: 'archive-legacy',
            ops      : legacyOps
        }, ID);

        expect(result.replayed).toBe(false);
        expect(result.sourceArchiveId).toBe('archive-legacy');
        expect(result.reason).toContain('replay-denied: create_component:');
        expect(result.reason).toContain('must declare a `module`, `ntype`, or `className`');
        expect(container.items).toHaveLength(0);
        expect(Neo.getComponent('legacy-child')).toBeNull();
        expect(transactionService.stackOf({id: ID})).toEqual({open: null, committed: [], redo: []})
    });

    test('replay_transaction refuses a legacy creation after a valid removal before any op touches the heap', async () => {
        const original   = container.add({ntype: 'button', id: 'legacy-pair-original', text: 'Original'}),
              originalId = original.id,
              legacyOps  = [
                  {
                      sequenceId       : 'legacy-remove-1',
                      originWriter     : ID,
                      targetSubtreePath: [container.id, originalId],
                      forward          : {tool: 'remove_component', args: {componentId: originalId}},
                      reverse          : {tool: 'call_method', args: {id: container.id, method: 'insert', args: [0, {ntype: 'button', id: originalId, text: 'Original'}]}},
                      label            : `remove ${originalId} from ${container.id}`
                  },
                  {
                      sequenceId       : 'legacy-create-2',
                      originWriter     : ID,
                      targetSubtreePath: [container.id],
                      forward          : {tool: 'create_component', args: {parentId: container.id, config: {id: 'legacy-pair-child', text: 'Replacement'}}},
                      reverse          : {tool: 'call_method', args: {id: 'legacy-pair-child', method: 'destroy', args: [true]}},
                      label            : `create legacy child in ${container.id}`
                  }
              ];

        const refused = await service.replayTransaction({archiveId: 'archive-legacy-pair', ops: legacyOps}, ID);

        expect(refused).toEqual({
            replayed       : false,
            reason         : 'replay-denied: create_component: `config` must declare a `module`, `ntype`, or `className` to instantiate.',
            sourceArchiveId: 'archive-legacy-pair'
        });
        expect(Neo.getComponent(originalId)).toBe(original);
        expect(liveItems()).toEqual([original]);
        expect(Neo.getComponent('legacy-pair-child')).toBeNull();
        expect(transactionService.stackOf({id: ID})).toEqual({open: null, committed: [], redo: []});

        const validOps = [
            {...legacyOps[0], sequenceId: 'valid-remove-1'},
            {
                ...legacyOps[1],
                sequenceId: 'valid-create-2',
                forward   : {tool: 'create_component', args: {parentId: container.id, config: {id: 'valid-pair-child', ntype: 'button', text: 'Replacement'}}},
                reverse   : {tool: 'call_method', args: {id: 'valid-pair-child', method: 'destroy', args: [true]}},
                label     : `create replacement in ${container.id}`
            }
        ];

        const replayed = await service.replayTransaction({archiveId: 'archive-valid-pair', ops: validOps}, ID);

        expect(replayed).toEqual({
            replayed       : true,
            txId           : 'replay:archive-valid-pair',
            ops            : 2,
            sourceArchiveId: 'archive-valid-pair'
        });
        expect(Neo.getComponent(originalId)).toBeNull();
        expect(liveItems().map(item => item.text)).toEqual(['Replacement']);

        const undo = await service.undo({}, ID);

        expect(undo.undone).toBe(true);
        expect(liveItems().map(item => item.text)).toEqual(['Original']);
        expect(liveItems()[0].id).toBe(originalId);
        expect(Neo.getComponent(originalId)).toBe(liveItems()[0])
    });

    test('component argument checks match the shared fixture table at dispatch and before replay', async () => {
        let expectedChildren = 0;

        for (const {args, error, name, valid} of createComponentArgCases) {
            if (valid) {
                const result = await service.createComponent({...args, parentId: container.id}, ID);

                expectedChildren++;
                expect(liveItems(), name).toHaveLength(expectedChildren);
                expect(result.result?.text, name).toBe(args.config.text)
            } else {
                expect(() => service.createComponent(args, ID), name).toThrow(error);
                expect(liveItems(), name).toHaveLength(expectedChildren);

                // Archived `module` keys are refused by the non-data archive gate before the shape check runs.
                const replayReason = args.config?.module
                    ? 'replay_transaction: `module` class references cannot be replayed at archive.ops.config.module.'
                    : `replay-denied: ${error}`;

                expect((await service.replayTransaction({
                    archiveId: `archive-create-${name}`,
                    ops      : [{
                        forward: {tool: 'create_component', args},
                        reverse: {tool: 'call_method', args: {id: 'unused', method: 'destroy', args: [true]}}
                    }]
                }, ID)), name).toMatchObject({
                    replayed: false,
                    reason  : replayReason
                })
            }
        }

        for (const {args, error, name, valid} of removeComponentArgCases) {
            if (valid) {
                const child = container.add({ntype: 'button', id: args.componentId, text: 'Remove fixture'});

                await service.removeComponent(args, ID);
                expect(Neo.getComponent(child.id), name).toBeNull();
                expect(liveItems(), name).toHaveLength(expectedChildren)
            } else {
                const child = container.add({ntype: 'button', text: 'Keep fixture'});

                expectedChildren++;
                expect(() => service.removeComponent(args, ID), name).toThrow(error);
                expect(Neo.getComponent(child.id), name).toBe(child);
                expect(liveItems(), name).toHaveLength(expectedChildren);
                expect((await service.replayTransaction({
                    archiveId: `archive-remove-${name}`,
                    ops      : [{
                        forward: {tool: 'remove_component', args},
                        reverse: {tool: 'call_method', args: {id: 'unused', method: 'destroy', args: [true]}}
                    }]
                }, ID)), name).toMatchObject({
                    replayed       : false,
                    reason         : `replay-denied: ${error}`,
                    sourceArchiveId: `archive-remove-${name}`
                })
            }
        }

        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(3)
    })
});
