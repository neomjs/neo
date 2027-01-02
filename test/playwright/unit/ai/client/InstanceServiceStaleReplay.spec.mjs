import {setup} from '../../../setup.mjs';

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import Button             from '../../../../../src/button/Base.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

const appName = 'InstanceServiceStaleReplayTest';
const ID      = {agentId: 'agent-a', sessionId: 'sess-a'};

/**
 * @summary Clamps requested angles so replay must distinguish the request from its effect.
 */
class ReplayDial extends Component {
    static config = {className: 'Test.Unit.Ai.Client.StaleReplayDial'}
    get angle() {return this.position ?? 0}
    set angle(value) {this.position = Math.max(-1, Math.min(1, value))}
    get payload() {return this.adopted ?? 'start'}
    set payload(value) {
        this.adopted = value === 'large' ? 'ø'.repeat(40000) : value === 'cycle' ? {} : value;
        if (value === 'cycle') this.adopted.self = this.adopted
    }
}
ReplayDial = Neo.setupClass(ReplayDial);

setup({neoConfig: {unitTestMode: true}, appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

test.describe('stale agent replay after a button click', () => {
    let button, component, service, transactionService;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);
        const client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            handleRequest: (method, params, context) => service[Neo.snakeToCamel(method)](params, context)
        };
        service = Neo.create(InstanceService, {client});
        component = Neo.create(Component, {appName, id: 'stale-replay-target', width: 100, height: 100});
        button = Neo.create(Button, {appName, id: 'stale-replay-button', handler: () => component.set({width: 300})})
    });

    test.afterEach(() => {
        button.destroy();
        component.destroy();
        service.client.writeGuard.destroy();
        service.destroy();
        transactionService.destroy()
    });

    const write = (service, properties) => service.setInstanceProperties({id: 'stale-replay-target', properties}, ID);
    const click = button => button.onClick({});

    test('undo refuses a click that changed the value and keeps the entry', async () => {
        write(service, {width: 200});
        click(button);
        const result = await service.undo({}, ID);
        expect(result.undone).toBe(false);
        expect(result.reason).toBe('stale-property: stale-replay-target.width');
        expect(component.width).toBe(300);
        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(1);
        component.width = 200;
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(component.width).toBe(100)
    });

    test('redo refuses a click after undo and keeps the redo entry', async () => {
        write(service, {width: 200});
        expect((await service.undo({}, ID)).undone).toBe(true);
        click(button);
        const result = await service.redo({}, ID);
        expect(result.redone).toBe(false);
        expect(result.reason).toBe('stale-property: stale-replay-target.width');
        expect(component.width).toBe(300);
        expect(transactionService.stackOf({id: ID}).redo).toHaveLength(1)
    });

    test('an unchanged set still undoes and redoes', async () => {
        write(service, {width: 200});
        component.set({title: 'unrelated'});
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(component.width).toBe(100);
        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(component.width).toBe(200);
        expect(component.title).toBe('unrelated')
    });

    test('a normalized setter compares its actual value while retaining the forward request', async () => {
        component.destroy();
        component = Neo.create(ReplayDial, {appName, id: 'stale-replay-target'});
        write(service, {angle: 5});
        expect(component.angle).toBe(1);
        expect(transactionService.stackOf({id: ID}).committed[0].ops[0].forward.args.properties).toEqual({angle: 5});
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(component.angle).toBe(0);
        expect((await service.redo({}, ID)).redone).toBe(true);
        expect(component.angle).toBe(1)
    });

    test('a different instance with matching id and values is never a replay target', async () => {
        write(service, {width: 200});
        component.destroy();
        component = Neo.create(Component, {appName, id: 'stale-replay-target', width: 200});

        expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'stale-property: stale-replay-target.width'});
        expect(component.width).toBe(200)
    });

    test('a stale property blocks the other fields of the same request and preserves the other writer', async () => {
        write(service, {height: 150, width: 200});
        click(button);
        const before = transactionService.stackOf({id: ID});

        expect(await service.undo({}, {agentId: 'other', sessionId: ID.sessionId})).toEqual({undone: false, reason: 'nothing-to-undo'});
        expect((await service.undo({}, ID)).undone).toBe(false);
        expect([component.width, component.height]).toEqual([300, 150]);
        expect(transactionService.stackOf({id: ID})).toEqual(before)
    });

    test('a nested change in a touched value differs from its capture, even when mutated in place', async () => {
        component.payload = {label: 'old'};
        write(service, {payload: {label: 'new'}});
        component.payload.label = 'later';

        expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'stale-property: stale-replay-target.payload'});
        expect(component.payload.label).toBe('later')
    });

    test('a click between two writes to the same property breaks their replay chain', async () => {
        await service.beginTransaction({name: 'interrupted'}, ID);
        write(service, {width: 200});
        click(button);
        write(service, {width: 400});
        await service.commitTransaction({}, ID);
        const before = transactionService.stackOf({id: ID});

        expect((await service.undo({}, ID)).undone).toBe(false);
        expect(component.width).toBe(400);
        expect(transactionService.stackOf({id: ID})).toEqual(before)
    });

    test('a stale last property stops Redo before the first write, preserving both branches', async () => {
        write(service, {html: 'earlier'});
        await service.beginTransaction({name: 'pair'}, ID);
        write(service, {height: 150});
        write(service, {width: 200});
        await service.commitTransaction({}, ID);
        expect((await service.undo({}, ID)).undone).toBe(true);
        click(button);
        const before = transactionService.stackOf({id: ID});

        expect((await service.redo({}, ID)).redone).toBe(false);
        expect([component.width, component.height]).toEqual([300, 100]);
        expect(transactionService.stackOf({id: ID})).toEqual(before);
        component.width = 100;
        expect((await service.redo({}, ID)).redone).toBe(true)
    });

    test('a delayed acknowledgement cannot consume a new transaction by the same writer', async () => {
        write(service, {width: 200});
        const pending = service.undo({}, ID);

        write(service, {height: 150});
        const before = transactionService.stackOf({id: ID});

        expect(await pending).toEqual({undone: false, reason: 'stale-transaction'});
        expect(transactionService.stackOf({id: ID})).toEqual(before);
        expect(component.height).toBe(150)
    });

    test('the local endpoint is isolated from callers and absent from exported transactions', async () => {
        write(service, {width: 200});
        const tx = transactionService.peekReplay({action: 'undo', id: ID});

        tx.ops[0].endpoint.values.width = 300;
        const saved = await service.saveTransaction({txId: tx.txId}, ID);

        expect(JSON.stringify(tx)).not.toContain('property-target');
        expect(saved.transaction.ops[0]).not.toHaveProperty('endpoint');
        expect(transactionService.stackOf({id: ID}).committed[0].ops[0]).not.toHaveProperty('endpoint');
        expect(JSON.stringify([...transactionService.sessions.values()])).not.toContain('property-target');
        click(button);
        expect((await service.undo({}, ID)).undone).toBe(false);
        expect(component.width).toBe(300)
    });

    for (const payload of ['large', 'cycle']) {
        test('an unrecordable adopted value never commits a partial named transaction: ' + payload, async () => {
            component.destroy();
            component = Neo.create(ReplayDial, {appName, id: 'stale-replay-target', width: 100});
            write(service, {width: 200});
            await service.undo({}, ID);
            const before = transactionService.stackOf({id: ID});

            await service.beginTransaction({name: 'opaque'}, ID);
            write(service, {height: 150});
            expect(write(service, {payload}).success).toBe(true);
            expect(await service.commitTransaction({}, ID)).toEqual({committed: false, reason: 'incomplete-property-capture'});
            expect(transactionService.stackOf({id: ID})).toEqual(before);
            expect(component.height).toBe(150)
        })
    }

    test('a denied replay is retried only by the current writer after the conflict clears', async () => {
        const guard = service.client.writeGuard, other = {agentId: 'other', sessionId: 'other'};
        write(service, {width: 200});
        guard.releaseAgent(ID);
        service.setInstanceProperties({id: component.id, properties: {height: 180}}, other);
        const before = transactionService.stackOf({id: ID});
        expect(await service.undo({}, ID)).toMatchObject({undone: false, reason: expect.stringMatching(/^undo-denied:/)});
        expect(transactionService.stackOf({id: ID})).toEqual(before);
        expect(component.width).toBe(200);
        guard.releaseAgent(other);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect([component.width, component.height]).toEqual([100, 180])
    });

    test('a listener changing the next field cannot be overwritten by the next dispatch', async () => {
        await service.beginTransaction({name: 'listeners'}, ID);
        write(service, {width: 200});
        write(service, {height: 150});
        await service.commitTransaction({}, ID);
        const before = transactionService.stackOf({id: ID});
        const off    = service.observeConfig(component, 'height', () => click(button));
        expect((await service.undo({}, ID)).undone).toBe(false);
        off();
        expect(component.width).toBe(300);
        expect(transactionService.stackOf({id: ID})).toEqual(before)
    });

    test('a listener changing the just-written property prevents acknowledgement', async () => {
        write(service, {width: 200});
        const before = transactionService.stackOf({id: ID});
        const off    = service.observeConfig(component, 'width', value => { if (value === 100) click(button) });
        expect((await service.undo({}, ID)).undone).toBe(false);
        off();
        expect(component.width).toBe(300);
        expect(transactionService.stackOf({id: ID})).toEqual(before)
    });

    test('same-instance filter and sorter edits, but not unrelated edits, block replay', async () => {
        const store = Neo.create(Store, {sorters: [{direction: 'ASC', property: 'id'}]}),
              set   = properties => service.setInstanceProperties({id: store.id, properties}, ID);

        try {
            set({filters: [{property: 'status', value: 'healthy'}]});
            set({sorters: [{direction: 'DESC', property: 'value'}]});
            const sorter = store.sorters[0],
                  filter = store.filters[0];

            sorter.direction = 'ASC';
            expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'stale-property: ' + store.id + '.sorters'});
            expect(store.sorters[0]).toBe(sorter);
            expect(sorter.direction).toBe('ASC');
            sorter.direction = 'DESC';
            filter.value = 'queued';
            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(store.filters[0]).toBe(filter);
            expect(filter.value).toBe('queued');
            expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'stale-property: ' + store.id + '.filters'});
            store.sorters[0].useTransformValue = false;
            expect(await service.redo({}, ID)).toEqual({redone: false, reason: 'stale-property: ' + store.id + '.sorters'})
        } finally {
            store.destroy()
        }
    });

    test('a declared undefined original cannot leave a partial Undo for a mixed edit', async () => {
        component.extraCaption = undefined;
        expect(component.extraCaption).toBeUndefined();
        expect(write(service, {extraCaption: 'new', width: 200})).toEqual({success: true});
        expect(component.extraCaption).toBe('new');
        expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'nothing-to-undo'});
        expect(component.width).toBe(200)
    });

    test('a reported unknown name does not prevent replay of a declared field', async () => {
        expect(write(service, {extraCaption: 'new', width: 200})).toEqual({success: true, unknown: ['extraCaption']});
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(component.width).toBe(100);
        component.extraCaption = 'external';
        expect((await service.redo({}, ID)).redone).toBe(false);
        expect(component.extraCaption).toBe('external')
    });

    test('a named batch with repeated edits undoes and redoes in order', async () => {
        await service.beginTransaction({name: 'repeated'}, ID);
        write(service, {width: 200});
        write(service, {width: 250});
        write(service, {height: 150});
        await service.commitTransaction({}, ID);
        expect((await service.undo({}, ID)).undone).toBe(true);
        expect([component.width, component.height]).toEqual([100, 100]);
        expect((await service.redo({}, ID)).redone).toBe(true);
        expect([component.width, component.height]).toEqual([250, 150])
    });

    test('a stale earlier operation prevents any partial undo of a named batch', async () => {
        await service.beginTransaction({name: 'two-fields'}, ID);
        write(service, {width: 200});
        write(service, {height: 150});
        await service.commitTransaction({}, ID);
        click(button);
        const result = await service.undo({}, ID);
        expect(result.undone).toBe(false);
        expect([component.width, component.height]).toEqual([300, 150]);
        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(1)
    })
});
