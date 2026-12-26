import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'DockWorkspaceSetTransactionTest'}});

import {expect, test}           from '@playwright/test';
import Neo                      from '../../../../src/Neo.mjs';
import * as core                from '../../../../src/core/_export.mjs';
import TransactionManager       from '../../../../src/manager/Transaction.mjs';
import DockService              from '../../../../src/ai/client/DockService.mjs';
import InstanceService          from '../../../../src/ai/client/InstanceService.mjs';
import LegacyTransactionService from '../../../../src/ai/TransactionService.mjs';
import WriteGuard               from '../../../../src/ai/WriteGuard.mjs';
import DockWorkspace            from '../../../../src/dashboard/dock/Workspace.mjs';
import {dispatchServiceMethod}  from '../../../../src/ai/client/resolveServiceMethod.mjs';
import PopupWorkspace           from '../../../../apps/workstation/view/PopupWorkspace.mjs';
import WorkstationWorkspace     from '../../../../apps/workstation/view/Workspace.mjs';
import Operations               from '../../../../src/dashboard/dock/model/Operations.mjs';
import Persistence              from '../../../../src/dashboard/dock/model/Persistence.mjs';
import WorkspaceDocument        from '../../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import PerspectiveLibrary       from '../../../../src/dashboard/dock/persistence/PerspectiveLibrary.mjs';
import WorkspaceSet             from '../../../../src/dashboard/dock/window/WorkspaceSet.mjs';

/** @summary Creates a valid, item-disjoint dock document. @param {String} key @param {String} title @returns {Object} */
function document(key, title = 'before') {
    return {
        schema: WorkspaceDocument.SCHEMA,
        root  : 'root',
        items : {[key]: {reference: key, title}},
        nodes : {root: {type: 'tabs', items: [key], activeItemId: key}}
    }
}

/** @summary Exercises the dock adapter through the real Group writer and document validator. */
test.describe('Dock WorkspaceSet transaction participants', () => {
    let binding, groupId, set;

    test.beforeEach(() => {
        binding = TransactionManager.bind({windowId: 'workspace-set-transaction-root', workspaceKey: 'main'});
        groupId = binding.groupId;
        TransactionManager.setHistoryDepth({groupId, depth: 5});
        const popup = TransactionManager.reserve({groupId, workspaceKey: 'popup'});
        TransactionManager.bind({...popup, windowId: 'workspace-set-transaction-popup'});
        set = Neo.create(WorkspaceSet, {manager: TransactionManager, getGroupId: () => groupId, documentModel: WorkspaceDocument})
    });

    test.afterEach(() => {
        set?.destroy();
        TransactionManager.retireGroup(groupId)
    });

    /** @summary Registers a document holder without reading it during registration. @param {String} key @param {Object} options @returns {Object} */
    function holder(key, {project, fail} = {}) {
        const state = {document: document(key), reads: 0, writes: []};
        state.seams = {
            getDocument: () => { state.reads++; return state.document },
            setDocument: value => {
                state.writes.push(value);
                state.document = value;
                if (fail?.(value)) throw new Error('second setter refused')
            },
            project
        };
        expect(set.register(key, state.seams)).toBe(true);
        expect(state.reads).toBe(0);
        return state
    }

    /** @summary Creates a return source whose edge root survives its last pane leaving. @param {String} key @param {String[]} itemIds @returns {Object} */
    function returnHolder(key, itemIds = [key]) {
        const state = holder(key);
        state.document = {
            schema: WorkspaceDocument.SCHEMA, root: 'shell',
            items : Object.fromEntries(itemIds.map(itemId => [itemId, {reference: itemId, title: itemId}])),
            nodes : {shell: {type: 'edge-zone', zones: itemIds.length ? {center: {nodeId: 'tabs'}} : {}},
                ...(itemIds.length ? {tabs: {type: 'tabs', items: itemIds, activeItemId: itemIds[0]}} : {})}
        };
        return state
    }

    const write = (workspaces, options = {}) => set.write(workspaces, {cause: 'replace-workspaces', provenance: {origin: 'unit'}, ...options});

    test('addItem creates and places through a registered Group, preserving a queued lock and history', async () => {
        const main       = holder('main'),
              descriptor = {operation: 'addItem', itemId: 'created', item: {reference: 'created', title: 'Created'},
                  target: {operation: 'addTab', tabsNodeId: 'root'}},
              direct     = Operations.applyOperation(main.document, descriptor);

        const lock = set.commit('main', [{operation: 'setItemLocked', itemId: 'main', locked: true}]),
              add  = set.commit('main', [descriptor]);
        await Promise.all([lock, add]);

        expect(direct.errors).toEqual([]);
        expect(main.document.items.created).toEqual(descriptor.item);
        expect(main.document.nodes.root.items).toEqual(['main', 'created']);
        expect(main.document.nodes).toEqual(direct.document.nodes);
        expect(main.document.items.main.locked).toBe(true);
        expect(TransactionManager.get(groupId).history.count).toBe(2);

        await TransactionManager.undo({groupId});
        expect(main.document.items.created).toBeUndefined();
        expect(main.document.nodes.root.items).toEqual(['main']);
        expect(main.document.items.main.locked).toBe(true);
        await TransactionManager.redo({groupId});
        expect(main.document.items.created).toEqual(descriptor.item);
        expect(main.document.nodes.root.activeItemId).toBe('created');
        expect(main.document.items.main.locked).toBe(true)
    });

    test('addItem creates an unplaced record and refuses a queued duplicate without another history entry', async () => {
        const main  = holder('main'),
              first = {operation: 'addItem', itemId: 'created', item: {reference: 'created', title: 'First'}};
        const results = await Promise.allSettled([
            set.commit('main', [first]),
            set.commit('main', [{...first, item: {...first.item, title: 'Duplicate'}}])
        ]);

        expect(results[0].status).toBe('fulfilled');
        expect(results[1].status).toBe('rejected');
        expect(results[1].reason.message).toContain('already exists');
        expect(main.document.items.created).toEqual(first.item);
        expect(main.document.nodes).toEqual(document('main').nodes);
        expect(TransactionManager.get(groupId).history.count).toBe(1)
    });

    test('addItem invalid placement and the old out-of-band seed path leave Group truth untouched', async () => {
        const main   = holder('main'), original = main.document,
              seeded = WorkspaceDocument.clone(original);
        seeded.items.created = {reference: 'created'};
        const placement = {operation: 'addTab', itemId: 'created', tabsNodeId: 'root'};
        expect(Operations.applyOperation(seeded, placement).errors).toEqual([]);
        await expect(set.commit('main', [placement])).rejects.toThrow('unknown item "created"');
        await expect(set.commit('main', [{operation: 'addItem', itemId: 'created', item: seeded.items.created,
            target: {operation: 'addTab', tabsNodeId: 'missing'}}])).rejects.toThrow('not a tabs node');
        expect(main.document).toBe(original);
        expect(main.writes).toEqual([]);
        expect(TransactionManager.get(groupId).history).toBeNull()
    });

    test('registered callbacks survive adapter disposal through queued write, compensation and undo', async () => {
        const projected   = [],
              main        = holder('main', {project: context => projected.push(context.preserveItemIds)}),
              popup       = holder('popup', {fail: value => value.items.popup.title === 'refused'}),
              participant = TransactionManager.getParticipant(groupId, 'main'),
              prepare     = participant.prepare,
              adapterId   = set.id;
        let release, entered;
        const gate      = new Promise(resolve => release = resolve),
              preparing = new Promise(resolve => entered = resolve);

        participant.prepare = async (...args) => {
            entered();
            await gate;
            return prepare(...args)
        };

        expect(Neo.get(adapterId)).toBe(set);
        const pending = write({main: document('main', 'queued')});
        await preparing;
        set.destroy();
        release();

        expect(Neo.get(adapterId)).toBeFalsy();
        expect(TransactionManager.participantKeys(groupId)).toEqual(['main', 'popup']);
        expect((await pending).snapshot.participants.main).toEqual(document('main', 'queued'));
        expect(main.document.items.main.title).toBe('queued');
        await expect.poll(() => projected).toEqual([['popup']]);

        await expect(TransactionManager.write({groupId, cause: 'after-adapter-disposal', changes: [
            {workspaceKey: 'main', input: document('main', 'compensate')},
            {workspaceKey: 'popup', input: document('popup', 'refused')}
        ]})).rejects.toThrow('second setter refused');

        expect(main.document.items.main.title).toBe('queued');
        expect(popup.document).toEqual(document('popup'));
        await TransactionManager.undo({groupId});
        expect(main.document).toEqual(document('main'));
        await expect.poll(() => projected.length).toBe(2);
        expect(projected.at(-1)).toEqual(['popup'])
    });

    test('Neural Link A and human B share one Group cursor and undo newest-first', async () => {
        const main   = holder('main'), context = {agentId: 'dock-writer-a', sessionId: 'dock-session-a'};
        const legacy = Neo.create(LegacyTransactionService);
        const client = {transactionService: legacy, writeGuard: Neo.create(WriteGuard)};
        const dock   = Neo.create(DockService, {client}), commands = Neo.create(InstanceService, {client});
        client.services = {dock, instance: commands};
        const originalGetComponent = Neo.getComponent;
        const component            = {
            id                      : 'group-history-holder', topologyGroupId: groupId, workspaceKey: 'main', workspaceSet: set,
            getDockZoneDocument     : () => main.document,
            onDockZoneDocumentChange: ({document}) => main.document = document
        };
        set.register('main', {...main.seams, componentId: component.id});
        Neo.getComponent = id => id === component.id ? component : originalGetComponent(id);

        try {
            expect((await dock.executeDockOperation({componentId: component.id,
                descriptor: {operation: 'setItemLocked', itemId: 'main', locked: true}}, context)).applied).toBe(true);
            const humanDocument = WorkspaceDocument.clone(main.document);
            humanDocument.items.main.title = 'human B';
            await write({main: humanDocument}, {provenance: {origin: 'human'}});

            expect(TransactionManager.get(groupId).history.count).toBe(2);
            expect(legacy.stackOf({id: context}).committed).toEqual([]);
            expect((await commands.undo({groupId}, context)).undone).toBe(true);
            expect(main.document.items.main).toMatchObject({title: 'before', locked: true});
            expect((await commands.undo({groupId}, context)).undone).toBe(true);
            expect(main.document).toEqual(document('main'));
            expect((await commands.redo({groupId}, context)).redone).toBe(true);
            expect((await commands.redo({groupId}, context)).redone).toBe(true);
            expect(main.document.items.main).toMatchObject({title: 'human B', locked: true});
            const listed = await commands.listTransactions({groupId}, context);
            expect(listed.committed).toHaveLength(2);
            expect(listed.redo).toEqual([]);
            const saved = await commands.saveTransaction({groupId, txId: listed.committed[1].txId}, context);
            expect(saved.saved).toBe(true);
            expect(saved.transaction.originWriter).toBeNull();
            expect(saved.transaction.ops[0].provenance).toEqual({origin: 'human'});
            expect(JSON.stringify(saved.transaction)).not.toContain(component.id);
            expect((await commands.replayTransaction({groupId, archiveId: 'saved-human', ops: saved.transaction.ops}, context)).replayed).toBe(true);
            expect(TransactionManager.get(groupId).history.count).toBe(3);
            const denied = await commands.undo({groupId}, {agentId: 'other-writer', sessionId: 'other-session'});
            expect(denied.undone).toBe(false);
            expect(denied.reason).toContain('Write denied');
            expect(TransactionManager.get(groupId).history.cursor).toBe(2)
        } finally {
            Neo.getComponent = originalGetComponent;
            dock.destroy();
            commands.destroy();
            client.writeGuard.destroy();
            legacy.destroy()
        }
    });

    test('window perspective restore uses the Group cursor and refuses before moving the library pointer', async () => {
        const main  = holder('main'), original = WorkspaceDocument.clone(main.document);
        const store = Neo.create(PerspectiveLibrary), dock = Neo.create(DockService);
        for (const [layoutId, title] of [['current', 'before'], ['saved', 'restored']]) {
            const layout = Persistence.capturePerspective(document('main', title), {layoutId, title}).layout;
            expect(store.savePerspective(layout, {activate: layoutId === 'current'}).saved).toBe(true)
        }
        const component = {id: 'restore-holder', topologyGroupId: groupId, workspaceSet: set,
            perspectiveStore        : store, getDockZoneDocument: () => main.document,
            onDockZoneDocumentChange: ({document}) => main.document = document};
        set.register('main', {...main.seams, componentId: component.id});
        const lookup = Neo.getComponent, commit = set.commit;
        Neo.getComponent = id => id === component.id ? component : lookup(id);
        try {
            set.commit = async () => { throw new Error('restore refused') };
            expect(await dock.restorePerspective({componentId: component.id, name: 'saved'}))
                .toMatchObject({switched: false, errors: ['restore refused']});
            expect(store.collection.activeLayoutId).toBe('current');
            expect(main.document).toEqual(original);
            expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0);

            set.commit = commit;
            expect(await dock.restorePerspective({componentId: component.id, name: 'saved'}))
                .toMatchObject({switched: true, errors: []});
            expect(store.collection.activeLayoutId).toBe('saved');
            expect(main.document.items.main.title).toBe('restored');
            expect(TransactionManager.get(groupId).history.count).toBe(1);
            await TransactionManager.undo({groupId});
            expect(main.document).toEqual(original)
        } finally {
            set.commit = commit;
            Neo.getComponent = lookup;
            dock.destroy();
            store.destroy()
        }
    });

    test('a named dock batch prepares both operations before one Group commit', async () => {
        const main   = holder('main'), context = {agentId: 'batch-writer', sessionId: 'batch-session'};
        const legacy = Neo.create(LegacyTransactionService), client = {transactionService: legacy, writeGuard: Neo.create(WriteGuard)};
        const dock   = Neo.create(DockService, {client}), commands = Neo.create(InstanceService, {client});
        client.services = {dock, instance: commands};
        const originalGetComponent = Neo.getComponent;
        const component            = {id: 'batch-holder', topologyGroupId: groupId, workspaceSet: set,
            getDockZoneDocument: () => main.document};
        set.register('main', {...main.seams, componentId: component.id});
        Neo.getComponent = id => id === component.id ? component : originalGetComponent(id);
        try {
            expect((await commands.beginTransaction({groupId, name: 'lock and unpin'}, context)).opened).toBe(true);
            for (const descriptor of [{operation: 'setItemLocked', itemId: 'main', locked: true},
                {operation: 'setItemPinned', itemId: 'main', pinned: false}]) {
                expect((await dock.executeDockOperation({componentId: component.id, descriptor}, context)).staged).toBe(true)
            }
            expect(main.document).toEqual(document('main'));
            const serviceMap = {set_instance_properties: commands};
            await expect(dispatchServiceMethod(serviceMap, 'set_instance_properties',
                {id: 'unrelated', properties: {text: 'must not run'}}, context)).rejects.toThrow('mixed-dock-non-dock-batch');
            expect((await commands.commitTransaction({groupId}, context)).committed).toBe(true);
            expect(main.document.items.main).toMatchObject({locked: true, pinned: false});
            expect(TransactionManager.get(groupId).history.count).toBe(1);
            expect((await commands.undo({groupId}, context)).undone).toBe(true);
            expect(main.document).toEqual(document('main'))
        } finally {
            Neo.getComponent = originalGetComponent;
            dock.destroy(); commands.destroy(); client.writeGuard.destroy(); legacy.destroy()
        }
    });

    test('mixed replay is refused before the first dock or non-dock effect', async () => {
        holder('main');
        const calls   = [], legacy = Neo.create(LegacyTransactionService);
        const service = Neo.create(InstanceService, {client: {transactionService: legacy,
            handleRequest: (...args) => { calls.push(args); return {applied: true} }}});
        try {
            const result = await service.replayTransaction({groupId, archiveId: 'mixed', ops: [
                {forward: {tool: 'execute_dock_operation', args: {workspaceKey: 'main', descriptor: {operation: 'closeItem', itemId: 'main'}}}},
                {forward: {tool: 'set_instance_properties', args: {id: 'leaf', properties: {text: 'changed'}}}}
            ]}, {agentId: 'replay-writer', sessionId: 'replay-session'});
            expect(result).toMatchObject({replayed: false, reason: 'mixed-dock-non-dock-batch'});
            expect(calls).toEqual([])
        } finally {
            service.destroy(); legacy.destroy()
        }
    });

    for (const kind of ['main', 'popup']) {
        test(`${kind} participant preserves maximize when a Group commit activates a local tab`, async () => {
            const key     = kind === 'main' ? WorkstationWorkspace.MAIN_WORKSPACE_ID : 'popup',
                  initial = document(key);
            initial.items.second = {reference: 'second', title: 'Second'};
            initial.nodes.root.items.push('second');

            const owner = Neo.create(kind === 'main' ? DockWorkspace : PopupWorkspace, {
                dockModel: initial, topologyGroupId: groupId,
                ...(kind === 'popup' ? {workspaceSet: set, workspaceKey: key,
                    rootWorkspace: {getDockDragContract: () => ({}), resolvePane: () => ({ntype: 'component'})}} : {})
            });
            owner.refreshDockWorkspace = async () => {};
            if (kind === 'main') {
                owner.workspaceSet = set;
                owner.dockHistoryDepth = 5;
                owner.dockPlacement = {};
                expect(WorkstationWorkspace.prototype.registerMainWorkspace.call(owner)).toBe(true)
            }

            const plugin     = owner.getPlugin('dock-maximize'),
                  descriptor = {operation: 'setActiveItem', tabsNodeId: 'root', itemId: 'second'},
                  events     = [];
            plugin._maximizedNodeId = 'root';
            owner.on('beforeDockZoneDocumentChange', event => events.push(event));
            try {
                const result = owner.applyDockZoneOperation(descriptor);
                await owner.onDockZoneDocumentChange({descriptor, document: result.document});
                await expect.poll(() => events.length).toBe(1);
                await owner.refreshPromise;
                expect(owner.dockModel.nodes.root.activeItemId).toBe('second');
                expect(plugin.maximizedNodeId).toBe('root');
                expect(TransactionManager.get(groupId).history.count).toBe(1)
            } finally {
                owner.destroy()
            }
        })
    }

    test('native-window binding lookup requires one writable opted-in document owner', async () => {
        const source       = returnHolder('foreign-catalog'), target = holder('root-catalog'),
              nativeWindow = {runtimeOwner: 'foreign-owner'}, policy = Operations.appendingReturnDescriptor;
        set.register('foreign-catalog', {...source.seams, bindingKey: 'popup', nativeWindow});
        set.register('root-catalog', {...target.seams, bindingKey: 'main', resolveReturnDescriptor: policy});
        const participant = TransactionManager.getParticipant(groupId, 'foreign-catalog');
        expect(participant.bindingKey).toBe('popup');
        expect(set.getParticipantForBinding('popup')).toEqual({workspaceId: 'foreign-catalog', participant});
        expect(set.getParticipantForBinding('main')).toBeNull();
        expect(set.getParticipantForBinding('absent')).toBeNull();
        expect(participant.capture()).not.toHaveProperty('nativeWindow');
        expect(participant.capture()).not.toHaveProperty('bindingKey');

        const result = await set.returnWorkspace('foreign-catalog', 'root-catalog');
        expect(JSON.stringify(result)).not.toContain('foreign-owner');
        expect(JSON.stringify(result)).not.toContain('resolveReturnDescriptor');
        const second = returnHolder('ambiguous-catalog');
        set.register('ambiguous-catalog', {...second.seams, bindingKey: 'popup', nativeWindow: {}});
        expect(set.getParticipantForBinding('popup')).toBeNull();
        set.register('ambiguous-catalog', {getDocument: second.seams.getDocument, bindingKey: 'popup', nativeWindow: {}});
        expect(set.getParticipantForBinding('popup')).toEqual({workspaceId: 'foreign-catalog', participant})
    });

    for (const successor of [false, true]) {
        test(`shared workspace return ${successor ? 'refuses a successor binding at admission' : 'preserves an earlier queued target edit'}`, async () => {
            const target = holder('root-catalog'), source = returnHolder('foreign-catalog');
            set.register('root-catalog', {...target.seams, bindingKey: 'main'});
            set.register('foreign-catalog', {...source.seams, bindingKey: 'popup'});
            TransactionManager.release('workspace-set-transaction-popup');
            const released  = TransactionManager.get(groupId).bindings.get('popup'),
                  queued    = set.commit('root-catalog', [{operation: 'setItemLocked', itemId: 'root-catalog', locked: true}]),
                  returning = set.returnWorkspace('foreign-catalog', 'root-catalog', {
                      placements: {'foreign-catalog': {tabsNodeId: 'root', index: 1}},
                      guard     : () => TransactionManager.get(groupId).bindings.get('popup') === released && !released.windowId
                  });
            if (successor) {
                const reservation = TransactionManager.reserve({groupId, workspaceKey: 'popup'});
                TransactionManager.bind({...reservation, windowId: 'successor-popup'})
            }
            await queued;
            if (successor) await expect(returning).rejects.toThrow('refused by its guard');
            else expect((await returning).row.operation).toBe('returnPopupWorkspace');
            expect(target.document.items['root-catalog'].locked).toBe(true);
            expect(Boolean(target.document.items['foreign-catalog'])).toBe(!successor);
            expect(Boolean(source.document.items['foreign-catalog'])).toBe(successor);
            expect(TransactionManager.get(groupId).history.count).toBe(successor ? 1 : 2)
        })
    }

    test('shared return orders multiple panes by serialized homes, commits once and replays both documents', async () => {
        const source        = returnHolder('foreign-catalog', ['last', 'first', 'middle']), target = holder('root-catalog'),
              initialSource = WorkspaceDocument.clone(source.document), initialTarget = WorkspaceDocument.clone(target.document),
              calls         = [], placements = {last: {tabsNodeId: 'root', index: 2},
                  first : {tabsNodeId: 'root', index: 0}, middle: {tabsNodeId: 'root', index: 1},
                  absent: {tabsNodeId: 'root', index: -1}};
        set.register('root-catalog', {...target.seams, resolveReturnDescriptor: (current, itemId, placement) => {
            calls.push({itemId, items: [...current.nodes.root.items]});
            return Operations.appendingReturnDescriptor(current, itemId, placement)
        }});
        const returning = set.returnWorkspace('foreign-catalog', 'root-catalog', {placements});
        placements.first.index = 50;
        const result = await returning;

        expect(target.document.nodes.root.items).toEqual(['first', 'middle', 'last', 'root-catalog']);
        expect(source.document.items).toEqual({});
        expect(result.itemIds).toEqual(['first', 'middle', 'last']);
        expect(result.row).toMatchObject({operation: 'returnPopupWorkspace', workspaceId: 'foreign-catalog',
            targetWorkspaceId: 'root-catalog', itemIds: ['first', 'middle', 'last'], cause: 'popup-close', provenance: {origin: 'human'}});
        expect(result.row.participants.map(entry => entry.workspaceKey)).toEqual(['foreign-catalog', 'root-catalog']);
        expect(TransactionManager.get(groupId).history.count).toBe(1);
        expect(calls.map(call => call.itemId)).toEqual(['first', 'middle', 'last', 'first', 'middle', 'last']);
        expect(calls[1].items).toEqual(['first', 'root-catalog']);
        expect(calls[4].items).toEqual(['first', 'root-catalog']);
        await TransactionManager.undo({groupId});
        expect(source.document).toEqual(initialSource);
        expect(target.document).toEqual(initialTarget);
        await TransactionManager.redo({groupId});
        expect(source.document.items).toEqual({});
        expect(target.document.nodes.root.items).toEqual(['first', 'middle', 'last', 'root-catalog'])
    });

    test('shared return passes null to the target policy for an unrecorded home', async () => {
        const source = returnHolder('foreign-catalog', ['returning']), target = holder('root-catalog'), calls = [];
        set.register('root-catalog', {...target.seams, resolveReturnDescriptor: (current, itemId, placement) => {
            calls.push({itemId, placement});
            return Operations.appendingReturnDescriptor(current, itemId, placement)
        }});

        const result = await set.returnWorkspace('foreign-catalog', 'root-catalog');

        expect(calls).toEqual([{itemId: 'returning', placement: null}, {itemId: 'returning', placement: null}]);
        expect(result.itemIds).toEqual(['returning']);
        expect(source.document.items).toEqual({});
        expect(target.document.nodes.root.items).toEqual(['root-catalog', 'returning'])
    });

    test('shared return creates a center stack in an empty target and duplicate closes add no history', async () => {
        const source             = returnHolder('foreign-catalog', ['returning']), target = returnHolder('root-catalog', []),
              options            = {placements: {returning: {tabsNodeId: 'remembered-tabs', index: 2}}},
              [first, duplicate] = await Promise.all([
                  set.returnWorkspace('foreign-catalog', 'root-catalog', options),
                  set.returnWorkspace('foreign-catalog', 'root-catalog', options)
              ]);
        expect(first.row.itemIds).toEqual(['returning']);
        expect(target.document.nodes.shell.zones.center.nodeId).toBe('remembered-tabs');
        expect(target.document.nodes['remembered-tabs'].items).toEqual(['returning']);
        expect(source.document.items).toEqual({});
        expect(duplicate).toMatchObject({row: null, participants: [], itemIds: []});
        expect(duplicate.snapshot).toEqual(first.snapshot);
        expect((await set.returnWorkspace('foreign-catalog', 'root-catalog')).row).toBeNull();
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog', {guard: () => false})).rejects.toThrow('refused by its guard');
        expect(source.writes).toHaveLength(1);
        expect(target.writes).toHaveLength(1);
        expect(TransactionManager.get(groupId).history.count).toBe(1)
    });

    test('shared return reports its actual ordered item ids when Group history is disabled', async () => {
        const source = returnHolder('foreign-catalog', ['last', 'first']), target = holder('root-catalog');
        expect(TransactionManager.setHistoryDepth({groupId, depth: 0})).toBe(true);
        const result = await set.returnWorkspace('foreign-catalog', 'root-catalog', {
            placements: {last: {tabsNodeId: 'root', index: 1}, first: {tabsNodeId: 'root', index: 0}}
        });
        expect(result.row).toBeNull();
        expect(result.itemIds).toEqual(['first', 'last']);
        expect(result.participants).toHaveLength(2);
        expect(source.document.items).toEqual({});
        expect(target.document.nodes.root.items).toEqual(['first', 'last', 'root-catalog']);
        expect(TransactionManager.get(groupId).history).toBeNull()
    });

    test('shared return refuses corrupt already-empty documents before reporting a no-op', async () => {
        const source = returnHolder('foreign-catalog', []), target = holder('root-catalog');
        source.document.root = 'missing';
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow('is missing');
        source.document.root = 'shell';
        target.document.root = 'missing';
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow('is missing');
        expect(source.writes).toEqual([]);
        expect(target.writes).toEqual([]);
        expect(TransactionManager.get(groupId).history).toBeNull()
    });

    test('shared return admits source items created by earlier queued work', async () => {
        const source = returnHolder('foreign-catalog', []), target = holder('root-catalog'),
              added  = set.commit('foreign-catalog', [{operation: 'addItem', itemId: 'queued-pane', item: {title: 'Queued'}},
                  {operation: 'restoreTab', itemId: 'queued-pane', tabsNodeId: 'created-tabs', home: {parentId: 'shell', slot: 'center'}}]),
              returning = set.returnWorkspace('foreign-catalog', 'root-catalog');
        await added;
        expect((await returning).row.itemIds).toEqual(['queued-pane']);
        expect(target.document.items['queued-pane'].title).toBe('Queued');
        expect(source.document.items).toEqual({});
        expect(TransactionManager.get(groupId).history.count).toBe(2)
    });

    test('shared return sees an earlier queued transfer empty its source and skips its row', async () => {
        const source   = returnHolder('foreign-catalog', ['returning']), target = holder('root-catalog'),
              transfer = set.transfer({operation: 'transferItem', itemId: 'returning', sourceWorkspaceId: 'foreign-catalog',
                  targetWorkspaceId: 'root-catalog', target: {operation: 'addTab', tabsNodeId: 'root'}}),
              returning = set.returnWorkspace('foreign-catalog', 'root-catalog');
        await transfer;
        expect((await returning).row).toBeNull();
        expect(source.writes).toHaveLength(1);
        expect(target.writes).toHaveLength(1);
        expect(TransactionManager.get(groupId).history.count).toBe(1)
    });

    test('shared return refuses absent, identical and read-only participants before either adoption', async () => {
        const source = returnHolder('foreign-catalog'), target = holder('root-catalog');
        await expect(set.returnWorkspace('foreign-catalog', 'absent')).rejects.toThrow('registered writable');
        await expect(set.returnWorkspace('foreign-catalog', 'foreign-catalog')).rejects.toThrow('distinct workspace');
        set.register('root-catalog', {getDocument: target.seams.getDocument});
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow('registered writable');
        set.register('root-catalog', target.seams);
        set.register('foreign-catalog', {getDocument: source.seams.getDocument});
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow('registered writable');
        expect(source.writes).toEqual([]);
        expect(target.writes).toEqual([]);
        expect(TransactionManager.get(groupId).history).toBeNull()
    });

    for (const refusal of ['placement', 'locked', 'invalid']) {
        test(`shared return leaves both documents untouched on ${refusal} refusal`, async () => {
            const source = returnHolder('foreign-catalog'), target = holder('root-catalog');
            if (refusal === 'placement') set.register('root-catalog', {...target.seams,
                resolveReturnDescriptor: () => ({operation: 'addTab', tabsNodeId: 'missing'})});
            if (refusal === 'locked') source.document.items['foreign-catalog'].movable = false;
            if (refusal === 'invalid') target.document.root = 'missing';
            const sourceBefore = WorkspaceDocument.clone(source.document), targetBefore = WorkspaceDocument.clone(target.document);
            await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow(
                refusal === 'placement' ? 'not a tabs node' : refusal === 'locked' ? 'not movable' : 'is missing');
            expect(source.document).toEqual(sourceBefore);
            expect(target.document).toEqual(targetBefore);
            expect(source.writes).toEqual([]);
            expect(target.writes).toEqual([]);
            expect(TransactionManager.get(groupId).history).toBeNull()
        })
    }

    test('shared return brings a locked pane home with the others, and it stays locked', async () => {
        const source = returnHolder('foreign-catalog', ['open', 'kept']), target = holder('root-catalog');
        await set.commit('foreign-catalog', [{operation: 'setItemLocked', itemId: 'kept', locked: true}]);

        const result = await set.returnWorkspace('foreign-catalog', 'root-catalog');

        expect(result.itemIds).toEqual(['open', 'kept']);
        expect(source.document.items).toEqual({});
        expect(target.document.items.kept.locked).toBe(true)
    });

    test('shared return compensates both documents when the second adopter mutates then throws', async () => {
        const source       = returnHolder('foreign-catalog'),
              target       = holder('root-catalog', {fail: value => Boolean(value.items['foreign-catalog'])}),
              sourceBefore = WorkspaceDocument.clone(source.document), targetBefore = WorkspaceDocument.clone(target.document);
        await expect(set.returnWorkspace('foreign-catalog', 'root-catalog')).rejects.toThrow('second setter refused');
        expect(source.document).toEqual(sourceBefore);
        expect(target.document).toEqual(targetBefore);
        expect(source.writes).toHaveLength(2);
        expect(target.writes).toHaveLength(2);
        expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0);
        expect(TransactionManager.get(groupId).snapshot ?? null).toBeNull()
    });

    for (const newReservation of [false, true]) {
        test(`shared return retains its final capture fence for ${newReservation ? 'a new reservation with the same counter' : 'a same-lineage rebind'}`, async () => {
            const source = returnHolder('foreign-catalog'), target = holder('root-catalog');
            set.register('foreign-catalog', {...source.seams, bindingKey: 'popup'});
            const participant = TransactionManager.getParticipant(groupId, 'foreign-catalog'), prepare = participant.prepare;
            let entered, release;
            const started = new Promise(resolve => entered = resolve), gate = new Promise(resolve => release = resolve);
            participant.prepare = async (...args) => { const candidate = prepare(...args); entered(); await gate; return candidate };
            const returning = set.returnWorkspace('foreign-catalog', 'root-catalog', {guard: () => true});
            await started;
            const identity = TransactionManager.describe(TransactionManager.get(groupId),
                TransactionManager.get(groupId).bindings.get('popup'), 'bound'),
                  before = participant.capture().generation;
            TransactionManager.release('workspace-set-transaction-popup');
            const successor = newReservation ? TransactionManager.reserve({groupId, workspaceKey: 'popup'}) : identity;
            TransactionManager.bind({...successor, windowId: 'successor-popup'});
            expect(participant.capture().generation).toBe(`${successor.generationToken}:${newReservation ? 1 : 2}`);
            expect(participant.capture().generation).not.toBe(before);
            release();
            await expect(returning).rejects.toThrow('changed during preparation');
            expect(source.writes).toEqual([]);
            expect(target.writes).toEqual([]);
            expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0)
        })
    }

    test('a full popup Workspace commits a human tab activation to its Group document', async () => {
        const initial = document('popup');
        initial.items.second = {reference: 'second', title: 'Second'};
        initial.nodes.root.items.push('second');
        const popup = Neo.create(PopupWorkspace, {
            dockModel      : initial, rootWorkspace: {getDockDragContract: () => ({}), resolvePane: () => ({ntype: 'component'})},
            topologyGroupId: groupId, workspaceKey: 'popup', workspaceSet: set
        });
        set.register('popup', {componentId: popup.id, getDocument: () => popup.dockModel,
            setDocument: value => popup.dockModel = value});
        try {
            const descriptor = {operation: 'setActiveItem', tabsNodeId: 'root', itemId: 'second'};
            const result     = popup.applyDockZoneOperation(descriptor);
            await popup.onDockZoneDocumentChange({descriptor, document: result.document});
            expect(set.getDocument('popup').nodes.root.activeItemId).toBe('second');
            expect(TransactionManager.get(groupId).history.count).toBe(1);
            await TransactionManager.undo({groupId});
            expect(popup.dockModel.nodes.root.activeItemId).toBe('popup')
        } finally {
            popup.destroy()
        }
    });

    test('ordinary popup birth commits its first document before the pane handoff', async () => {
        const key = WorkstationWorkspace.MAIN_WORKSPACE_ID, main = holder(key), itemId = key;
        main.document.nodes.tabs = main.document.nodes.root;
        main.document.nodes.root = {type: 'edge-zone', zones: {center: {nodeId: 'tabs'}}};
        const initial = WorkspaceDocument.clone(main.document);
        const root    = {
            get dockModel() { return main.document },
            workspaceSet                 : set, topologyGroupId: groupId,
            getPopupState                : WorkstationWorkspace.prototype.getPopupState,
            getPopupStates               : WorkstationWorkspace.prototype.getPopupStates,
            getDockDragContract          : () => ({}),
            getWorkspaceDocument         : WorkstationWorkspace.prototype.getWorkspaceDocument,
            createPopupWorkspace         : WorkstationWorkspace.prototype.createPopupWorkspace,
            stateProvider                : TransactionManager.getProvider(groupId),
            resolveItemWorkspaceId       : WorkstationWorkspace.prototype.resolveItemWorkspaceId,
            resolvePane                  : () => ({ntype: 'component'}),
            createVesselWorkspaceDocument: WorkstationWorkspace.prototype.createVesselWorkspaceDocument,
            tearOutHandlers              : {capturePane: () => true, adoptPane() {
                expect(main.document.items[itemId]).toBeUndefined();
                expect(TransactionManager.get(groupId).history.count).toBe(1)
            }}
        };
        try {
            expect(await WorkstationWorkspace.prototype.onTearOutDocumentChange.call(root, null,
                {operation: 'detachItem', itemId}, {workspaceKey: WorkstationWorkspace.vesselWorkspaceId(itemId)})).toBe(true);
            const popup = root.getPopupState(WorkstationWorkspace.vesselWorkspaceId(itemId)).host;
            expect(popup).toBeInstanceOf(PopupWorkspace);
            expect(popup.dockModel.items[itemId]).toEqual(document(key).items[itemId]);
            expect(TransactionManager.get(groupId).history.count).toBe(1);
            await TransactionManager.undo({groupId});
            expect(main.document).toEqual(initial);
            expect(Object.keys(popup.dockModel.items)).toHaveLength(0)
        } finally {
            for (const state of root.getPopupStates()) state.host.destroy()
        }
    });

    test('two valid documents commit once through the Group; projection observes both committed owners', async () => {
        const projected = [];
        const main      = holder('main', {project: context => projected.push({
            transactionId: context.transactionId,
            main         : main.document.items.main.title,
            popup        : popup.document.items.popup.title,
            count        : TransactionManager.get(groupId).history.count
        })});
        const popup    = holder('popup');
        const mainNext = document('main', 'after'), popupNext = document('popup', 'after');

        const result = await write({popup: popupNext, main: mainNext}, {descriptor: {kind: 'paired-layout'}});

        expect(main.document).toEqual(mainNext);
        expect(popup.document).toEqual(popupNext);
        expect(main.document).not.toBe(mainNext);
        expect(main.document).not.toBe(result.row.participants[0].after);
        expect(result.row.kind).toBe('paired-layout');
        expect(result.row.participants.map(entry => entry.workspaceKey)).toEqual(['main', 'popup']);
        expect(result.row.participants[0].before).toEqual(document('main'));
        expect(result.snapshot.participants).toEqual({main: mainNext, popup: popupNext});
        expect(TransactionManager.getParticipant(groupId, 'main').capture().revision).toBe(1);
        await expect.poll(() => projected.length).toBe(1);
        expect(projected[0]).toEqual({transactionId: result.transactionId, main: 'after', popup: 'after', count: 1})
    });

    test('an invalid second candidate refuses before either document is written', async () => {
        const main    = holder('main'), popup = holder('popup');
        const invalid = {...document('popup'), root: 'missing'};

        await expect(write({main: document('main', 'after'), popup: invalid})).rejects.toThrow(/invalid dock document/);

        expect(main.writes).toEqual([]);
        expect(popup.writes).toEqual([]);
        expect(main.document).toEqual(document('main'));
        expect(popup.document).toEqual(document('popup'));
        expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0)
    });

    test('a second setter that mutates then throws compensates both documents and restores reference revisions', async () => {
        let   refuse = true;
        const main   = holder('main');
        const popup  = holder('popup', {fail: value => refuse && value.items.popup.title === 'after'});

        await expect(write({main: document('main', 'after'), popup: document('popup', 'after')})).rejects.toThrow('second setter refused');

        expect(main.document).toEqual(document('main'));
        expect(popup.document).toEqual(document('popup'));
        expect(main.writes.map(value => value.items.main.title)).toEqual(['after', 'before']);
        expect(popup.writes.map(value => value.items.popup.title)).toEqual(['after', 'before']);
        expect(TransactionManager.getParticipant(groupId, 'main').capture().revision).toBe(0);
        expect(TransactionManager.getParticipant(groupId, 'popup').capture().revision).toBe(0);
        expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0);
        expect(TransactionManager.get(groupId).snapshot ?? null).toBeNull();

        refuse = false;
        await write({main: document('main', 'next'), popup: document('popup', 'next')});
        expect(TransactionManager.get(groupId).history.count).toBe(1);
        expect(TransactionManager.getParticipant(groupId, 'main').capture().revision).toBe(1)
    });

    test('a generation changing during preparation refuses before document adoption', async () => {
        const main        = holder('main'), popup = holder('popup');
        const participant = TransactionManager.getParticipant(groupId, 'main'), prepare = participant.prepare;
        let entered, release;
        const started = new Promise(resolve => entered = resolve), gate = new Promise(resolve => release = resolve);
        participant.prepare = async (...args) => { const candidate = prepare(...args); entered(); await gate; return candidate };

        const pending = write({main: document('main', 'after'), popup: document('popup', 'after')});
        await started;
        TransactionManager.release(binding.windowId);
        TransactionManager.bind({...binding, windowId: 'workspace-set-transaction-reloaded'});
        expect(TransactionManager.getBinding(groupId, 'main').generation).toBe(2);
        release();

        await expect(pending).rejects.toThrow(/changed/);
        expect(main.writes).toEqual([]);
        expect(popup.writes).toEqual([]);
        expect(TransactionManager.get(groupId).history?.count ?? 0).toBe(0)
    });

    /** @summary Holds main's first `refusals` preparations until the test releases each. @param {Number} refusals @returns {Object} */
    function gatePreparation(refusals) {
        const participant = TransactionManager.getParticipant(groupId, 'main'), prepare = participant.prepare, gate = {prepared: 0};
        participant.prepare = async (...args) => {
            const candidate = prepare(...args);
            if (++gate.prepared <= refusals) await new Promise(resolve => gate.entered({release: resolve}));
            return candidate
        };
        gate.next = () => new Promise(resolve => gate.entered = resolve);
        return gate
    }

    test('an operation refused because a member left during preparation reduces again at the queue head and lands', async () => {
        const main = holder('main'), gate = gatePreparation(1), entered = gate.next();
        holder('popup');

        const pending   = set.commit('main', [{operation: 'setItemLocked', itemId: 'main', locked: true}]);
        const {release} = await entered;
        // a tear-out vessel retiring as its drag comes home
        expect(set.unregister('popup')).toBe(true);
        release();

        await pending;
        expect(gate.prepared, 'reduced once more against the Group\'s current members').toBe(2);
        expect(main.writes).toHaveLength(1);
        expect(main.document.items.main.locked).toBe(true);
        expect(TransactionManager.get(groupId).history.count).toBe(1)
    });

    test('an operation is reduced again once only, and a whole-document write is never re-sent', async () => {
        const main = holder('main'), gate = gatePreparation(2);
        holder('popup');
        holder('vessel');

        let   entered   = gate.next();
        const operation = set.commit('main', [{operation: 'setItemLocked', itemId: 'main', locked: true}]);
        for (const leaving of ['popup', 'vessel']) {
            const {release} = await entered;
            entered = gate.next();
            set.unregister(leaving);
            release()
        }
        await expect(operation).rejects.toMatchObject({code: 'participants-changed'});
        expect(gate.prepared).toBe(2);

        const written = gatePreparation(1), writeEntered = written.next();
        holder('popup');
        const replacement = write({main: document('main', 'after')});
        const {release}   = await writeEntered;
        set.unregister('popup');
        release();
        await expect(replacement, 'a document computed before the change could overwrite it').rejects.toMatchObject({code: 'participants-changed'});
        expect(written.prepared).toBe(1);
        expect(main.writes).toEqual([])
    });

    test('a retried operation writes what was admitted, not what its caller changed since (#19867 review)', async () => {
        const main = holder('main'), gate = gatePreparation(1), entered = gate.next(), operations = [{operation: 'setItemLocked', itemId: 'main', locked: true}];
        holder('popup');

        const pending   = set.commit('main', operations);
        const {release} = await entered;
        operations[0].locked = false;
        set.unregister('popup');
        release();

        await pending;
        expect(gate.prepared).toBe(2);
        expect(main.document.items.main.locked, 'the operation as admitted').toBe(true)
    });

    test('a retry does not follow a host rebound to another Group: the refusal surfaces, and neither Group is written (#19867 review)', async () => {
        const
            main     = holder('main'),
            gate     = gatePreparation(1),
            entered  = gate.next(),
            bindingB = TransactionManager.bind({windowId: 'workspace-set-transaction-other-root', workspaceKey: 'main'}),
            setB     = Neo.create(WorkspaceSet, {manager: TransactionManager, getGroupId: () => bindingB.groupId, documentModel: WorkspaceDocument}),
            writesB  = [];
        let documentB = document('main');

        holder('popup');
        expect(setB.register('main', {getDocument: () => documentB, setDocument: value => {writesB.push(value); documentB = value}})).toBe(true);
        expect(bindingB.groupId).not.toBe(groupId);

        try {
            const pending   = set.commit('main', [{operation: 'setItemLocked', itemId: 'main', locked: true}]);
            const {release} = await entered;
            set.unregister('popup');
            set.getGroupId = () => bindingB.groupId;
            release();

            await expect(pending).rejects.toMatchObject({code: 'participants-changed'});
            expect(gate.prepared, 'no second attempt').toBe(1);
            expect(main.writes).toEqual([]);
            expect(writesB).toEqual([])
        } finally {
            set.getGroupId = () => groupId;
            setB.destroy();
            TransactionManager.retireGroup(bindingB.groupId)
        }
    });

    test('a document key distinct from its window binding rejects a reload during preparation', async () => {
        const main = holder('workstation-main');
        set.register('workstation-main', {...main.seams, bindingKey: 'main', componentId: 'live-workspace'});
        const participant = TransactionManager.getParticipant(groupId, 'workstation-main');
        const prepare     = participant.prepare;
        let entered, release;
        const started = new Promise(resolve => entered = resolve), gate = new Promise(resolve => release = resolve);
        participant.prepare = async (...args) => { const candidate = prepare(...args); entered(); await gate; return candidate };

        const pending = write({'workstation-main': document('workstation-main', 'after')});
        await started;
        TransactionManager.release(binding.windowId);
        TransactionManager.bind({...binding, windowId: 'workspace-set-transaction-reloaded'});
        release();

        await expect(pending).rejects.toThrow(/changed/);
        expect(main.writes).toEqual([]);
        expect(participant.capture().generation).toBe(`${binding.generationToken}:2`);
        expect(participant.componentId).toBe('live-workspace');
        expect(participant.capture()).not.toHaveProperty('componentId');
        participant.prepare = prepare;
        const result = await write({'workstation-main': document('workstation-main', 'next')});
        expect(JSON.stringify(result.snapshot)).not.toContain('live-workspace')
    });

    test('reference revisions observe outside document replacements, while an explicit revision getter remains authoritative', () => {
        const main        = holder('main');
        const participant = TransactionManager.getParticipant(groupId, 'main');
        expect(participant.capture().revision).toBe(0);
        main.document = WorkspaceDocument.clone(main.document);
        expect(participant.capture().revision).toBe(1);
        expect(participant.capture().revision).toBe(1);

        let revision = 42, reads = 0;
        set.register('main', {...main.seams, getRevision: () => { reads++; return revision }});
        expect(reads).toBe(0);
        const explicit = TransactionManager.getParticipant(groupId, 'main');
        expect(explicit.capture().revision).toBe(42);
        revision++;
        expect(explicit.capture().revision).toBe(43)
    });

    test('read-only slots contribute capture to the Group snapshot but cannot receive a write', async () => {
        const main = holder('main'), popup = holder('popup');
        set.register('popup', {getDocument: popup.seams.getDocument});
        const readOnly = TransactionManager.getParticipant(groupId, 'popup');
        expect(typeof readOnly.capture).toBe('function');
        expect(readOnly.adopt).toBeUndefined();
        expect(readOnly.compensate).toBeUndefined();

        const result = await write({main: document('main', 'after')});
        expect(result.snapshot.participants.popup).toEqual(document('popup'));
        await expect(write({popup: document('popup', 'after')})).rejects.toThrow(/compensatable/);
        expect(main.document.items.main.title).toBe('after');
        expect(popup.writes).toEqual([])
    });

    test('the model seam is required by queued writes without changing synchronous adoption', async () => {
        const main   = holder('main');
        const legacy = Neo.create(WorkspaceSet, {manager: TransactionManager, getGroupId: () => groupId});
        legacy.register('main', main.seams);

        expect(legacy.adoptAll({main: document('main', 'synchronous')})).toBe(true);
        await expect(legacy.write({main: document('main', 'queued')}, {cause: 'test'})).rejects.toThrow(/injected documentModel/);
        expect(main.document.items.main.title).toBe('synchronous');
        expect(main.writes).toHaveLength(1);
        legacy.destroy()
    });

    test('membership is a reactive config: register and unregister each publish once, a same-id replacement publishes nothing, a destroyed observer hears nothing', () => {
        const observer = Neo.create(core.Base), seen = [];

        try {
            observer.observeConfig(set, 'memberIds', value => seen.push([...value]));
            expect(set.memberIds, 'nothing registered yet').toEqual([]);

            // `holder` registers as it builds, so the first publication is its registration.
            const main = holder('main');

            expect(seen, 'a registration publishes the new membership').toEqual([['main']]);

            expect(set.register('main', main.seams), 'replacing the same id is a registration').toBe(true);
            expect(seen, 'and not a membership change — the set is equal').toHaveLength(1);

            const popup = holder('popup');

            expect(seen.at(-1)).toEqual(['main', 'popup']);

            expect(set.unregister('popup')).toBe(true);
            expect(seen.at(-1), 'a removal publishes too').toEqual(['main']);
            expect(seen).toHaveLength(3);

            observer.destroy();

            expect(set.register('popup', popup.seams)).toBe(true);
            expect(seen, 'a destroyed observer hears nothing').toHaveLength(3);
            expect(set.memberIds, 'while the set itself moved on').toEqual(['main', 'popup'])
        } finally {
            observer.isDestroyed || observer.destroy()
        }
    })
});
