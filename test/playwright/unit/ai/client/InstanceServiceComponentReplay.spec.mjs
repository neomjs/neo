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
    })
});
