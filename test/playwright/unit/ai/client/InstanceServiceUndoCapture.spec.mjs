import {setup} from '../../../setup.mjs';

const appName = 'InstanceServiceUndoCaptureTest';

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

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs'; // binds Neo.getComponent + registers components
import InstanceManager    from '../../../../../src/manager/Instance.mjs';  // binds Neo.get + registers instances
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

// Neo.ai.client.InstanceService.setInstanceProperties is the app-side write-path for the `set_instance_properties`
// Neural Link tool. After the multi-writer enforcement grant, it captures the reverse-op (set⁻¹ = set(oldValues))
// onto the heap's TransactionService undo stack, keyed on the live (agentId, sessionId) writer pair — so an agent
// can undo the write. These tests drive a real component through the write-path with a real TransactionService +
// WriteGuard (the in-heap authorities a Client owns), and assert the captured reverse + the legacy-skip.

const ID = {agentId: 'agent-a', sessionId: 'sess-a'};

/**
 * @summary A component with the three kinds of value whose read-back is no plain copy of what was sent.
 * @class Neo.test.ai.client.Dial
 * @extends Neo.component.Base
 */
class Dial extends Component {
    static config = {
        className: 'Neo.test.ai.client.Dial',
        /**
         * Keeps the last function it was given.
         * @member {Function|null} listener_=null
         * @reactive
         */
        listener_: null,
        /**
         * Stays undefined, whatever it is given.
         * @member {undefined} note_=undefined
         * @reactive
         */
        note_: undefined
    }

    // A field behind an accessor, which set() handles apart from the configs
    get angle()      {return this.position ?? 0}
    set angle(value) {this.position = Math.max(-1, Math.min(1, value))}

    beforeSetListener(value, oldValue) {return typeof value === 'function' ? value : oldValue}
    beforeSetNote()                    {} // no answer, so nothing is set
}

Dial = Neo.setupClass(Dial);

test.describe('Neo.ai.client.InstanceService — set_instance_properties undo capture', () => {
    let component, service, transactionService;

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);
        service            = Neo.create(InstanceService, {
            client: {transactionService, writeGuard: Neo.create(WriteGuard)}
        });
        component = Neo.create(Component, {appName, id: 'undo-capture-cmp', width: 100})
    });

    test.afterEach(() => {
        component.destroy()
    });

    test('the answer names a value that did not stay and a name nobody has, and nothing else', () => {
        const write = properties => service.setInstanceProperties({id: 'undo-capture-cmp', properties}, ID);

        // hideMode takes 'removeDom' or 'visibility'; beforeSetHideMode() keeps the old one for anything else
        expect(write({hideMode: 'nowhere', width: 300})).toEqual({success: true, actual: {hideMode: 'removeDom'}});
        expect(write({hideMode: ['visibility']})).toEqual({success: true, actual: {hideMode: 'removeDom'}});
        expect(write({iconCLs: 'fa fa-home'})).toEqual({success: true, unknown: ['iconCLs']});
        // What was sent as an object merges, and what is no scalar any more is not echoed
        expect(write({cls: 'a b', style: {color: 'red'}, width: 320})).toEqual({success: true});
        expect(component.width).toBe(320)
    });

    test('the answer holds what JSON can carry, and sees a field behind an accessor', () => {
        component.destroy();
        component = Neo.create(Dial, {appName, id: 'undo-capture-cmp', listener: () => {}});

        const write = properties => service.setInstanceProperties({id: 'undo-capture-cmp', properties}, ID);

        expect(write({listener: 'nobody'})).toEqual({success: true});  // a function stands, and JSON has no word for it
        expect(write({note: null})).toEqual({success: true});          // undefined stands, and null is JSON's word for it
        expect(write({note: 'new'})).toEqual({success: true, actual: {note: null}});
        expect(write({angle: 5})).toEqual({success: true, actual: {angle: 1}});

        // The record keeps the field as well: a redo reads what to set from there
        expect(transactionService.stackOf({id: ID}).committed.at(-1).ops[0].forward.args.properties).toEqual({angle: 5})
    });

    test('captures set⁻¹ (the old values) onto the writer stack for an enforcement-granted agent write', () => {
        const result = service.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 200}}, ID);

        expect(result).toEqual({success: true});
        expect(component.width).toBe(200); // the forward write applied

        const stack = transactionService.stackOf({id: ID});

        expect(stack.committed).toHaveLength(1);

        const op = stack.committed[0].ops[0];

        // the captured reverse is set(oldValues) — re-dispatchable as the same validated tool
        expect(op.reverse).toEqual({tool: 'set_instance_properties', args: {id: 'undo-capture-cmp', properties: {width: 100}}});
        expect(op.forward).toEqual({tool: 'set_instance_properties', args: {id: 'undo-capture-cmp', properties: {width: 200}}});
        expect(op.originWriter).toEqual(ID);                  // provenance = the writer
        expect(op.targetSubtreePath).toEqual(['undo-capture-cmp']) // parentless component → single-element audit path
    });

    test('multiple agent writes accumulate as separate committed transactions (most-recent undoable first)', () => {
        service.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 200}}, ID);
        service.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 300}}, ID);

        const stack = transactionService.stackOf({id: ID});

        expect(stack.committed).toHaveLength(2);
        // the most-recent write's reverse restores the prior value (200), the older restores the original (100)
        expect(stack.committed[1].ops[0].reverse.args.properties).toEqual({width: 200});
        expect(stack.committed[0].ops[0].reverse.args.properties).toEqual({width: 100})
    });

    test('a legacy write (no context) applies but is NOT captured — no writer identity, no per-writer stack', () => {
        service.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 300}}, null);

        expect(component.width).toBe(300);                                       // the write still applies
        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(0)   // but nothing is captured
    });

    // ── AC4: capture-drop is best-effort + fail-closed — never breaks the forward write, never commits a bad undo ──
    test('a stack rejection (an unserializable reverse) is dropped — the write applies, nothing is committed, nothing thrown', () => {
        // Force the stack to reject the reverse (the malformed / unserializable-reverse path); the capture must drop it.
        transactionService.record = () => ({ok: false, reason: 'op-not-serializable'});

        expect(() => service.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 200}}, ID)).not.toThrow();
        expect(component.width).toBe(200);                                       // the forward write still applied
        expect(transactionService.stackOf({id: ID}).committed).toHaveLength(0)   // the rejected tx was aborted, not committed
    });

    test('an absent transactionService is a no-op — the write applies, nothing thrown (no per-heap undo authority)', () => {
        const service2 = Neo.create(InstanceService, {client: {writeGuard: Neo.create(WriteGuard)}});

        expect(() => service2.setInstanceProperties({id: 'undo-capture-cmp', properties: {width: 250}}, ID)).not.toThrow();
        expect(component.width).toBe(250) // the forward write still applied — capture is additive, never a precondition
    });
});
