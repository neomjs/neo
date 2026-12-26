import {setup} from '../../setup.mjs';

setup();

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';

/**
 * @summary Verifies the positional String form of Observable's removeListener(): `un(name, eventId|handlerName, scope)`.
 *
 * `addListener()` accepts a handler name next to a scope, so removing a listener the same way has to detach it.
 * A selector which matches nothing, or an event without any listeners, is a no-op.
 */
class ObservableSubject extends core.Base {
    static config = {
        className: 'Test.Unit.Core.ObservableRemoveListenerSubject',
        mixins   : [core.Observable]
    }
}
const Subject = Neo.setupClass(ObservableSubject);

test.describe('Observable positional String removal', () => {
    let calls, subject;

    const createScope = id => ({id, onFoo() {calls.push(id)}});

    test.beforeEach(() => {
        calls   = [];
        subject = Neo.create(Subject)
    });

    test.afterEach(() => {
        subject.destroy()
    });

    test('an event without listeners is a no-op', () => {
        expect(() => subject.un('unknownEvent', 'neo-event-1')).not.toThrow();
        expect(() => subject.un('unknownEvent', 'onFoo', createScope('a'))).not.toThrow()
    });

    test('a handler name detaches only the listener of the given scope', () => {
        const scopeA = createScope('a'), scopeB = createScope('b');

        subject.on('change', 'onFoo', scopeA);
        subject.on('change', 'onFoo', scopeB);
        subject.un('change', 'onFoo', scopeA);
        subject.fire('change');

        expect(calls).toEqual(['b'])
    });

    test('a handler name detaches a named function', () => {
        const scope = createScope('a');

        subject.on('change', function onFoo() {calls.push('named')}, scope);
        subject.un('change', 'onFoo', scope);
        subject.fire('change');

        expect(calls).toEqual([])
    });

    test('a handler name without a matching scope keeps the listener', () => {
        subject.on('change', 'onFoo', createScope('a'));
        subject.un('change', 'onFoo', createScope('b'));
        subject.un('change', 'onFoo');
        subject.fire('change');

        expect(calls).toEqual(['a'])
    });

    test('an event named scope is no exception', () => {
        const scope = createScope('a');

        subject.on('scope', 'onFoo', scope);
        subject.un('scope', 'onFoo', scope);
        subject.fire('scope');

        expect(calls).toEqual([])
    });

    test('a listener id wins over a handler name and needs no scope', () => {
        const scope = createScope('a');

        subject.on('change', function onFoo() {calls.push('named')});

        const id = subject.on('change', {eventId: 'onFoo', fn: scope.onFoo, scope});

        subject.un('change', id);
        subject.fire('change');

        expect(id).toBe('onFoo');
        expect(calls).toEqual(['named'])
    })
});
