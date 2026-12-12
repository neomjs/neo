import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        name: 'FormFieldTriggerBaseUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import TextField      from '../../../../../../src/form/field/Text.mjs';
import TriggerBase    from '../../../../../../src/form/field/trigger/Base.mjs';
import SpinDown       from '../../../../../../src/form/field/trigger/SpinDown.mjs';

import '../../../../../../src/manager/Instance.mjs';

const appName = 'FormFieldTriggerBaseUnitTest';

test.describe('Neo.form.field.trigger.Base', () => {
    const instances = [];

    const track = instance => {
        instances.push(instance);
        return instance
    };

    test.afterEach(() => {
        while (instances.length > 0) {
            const inst = instances.pop();
            if (!inst.isDestroyed) {
                inst.destroy()
            }
        }
    });

    test('align_ is reactive, validates enum values, and toggles neo-align-start', () => {
        const trigger = track(Neo.create(TriggerBase, {appName}));

        expect(trigger.align).toBe('end');
        expect(trigger.cls).not.toContain('neo-align-start');

        trigger.align = 'start';
        expect(trigger.align).toBe('start');
        expect(trigger.cls).toContain('neo-align-start');

        // Invalid enum value is rejected and keeps previous value
        const origError = console.error;
        console.error = () => {};
        try {
            trigger.align = 'middle'
        } finally {
            console.error = origError
        }
        expect(trigger.align).toBe('start');
        expect(trigger.cls).toContain('neo-align-start');

        trigger.align = 'end';
        expect(trigger.align).toBe('end');
        expect(trigger.cls).not.toContain('neo-align-start');

        // Initial align: 'start' and SpinDown subclass both receive neo-align-start
        const startTrigger = track(Neo.create(TriggerBase, {appName, align: 'start'}));
        expect(startTrigger.align).toBe('start');
        expect(startTrigger.cls).toContain('neo-align-start');

        const spinDown = track(Neo.create(SpinDown, {appName}));
        expect(spinDown.align).toBe('start');
        expect(spinDown.cls).toContain('neo-align-start')
    });

    test('showOnHover guards missing field, attaches to pre-constructed field, and cleans up on swap/destroy', () => {
        // Missing field at construct time does not throw
        const trigger = track(Neo.create(TriggerBase, {
            appName,
            showOnHover: true
        }));

        expect(trigger.hidden).toBe(true);
        expect(trigger.field).toBeNull();

        const field1 = track(Neo.create(TextField, {appName}));
        const field2 = track(Neo.create(TextField, {appName}));

        expect(field1.isConstructed).toBe(true);
        expect(field2.isConstructed).toBe(true);

        const countHoverListeners = field => (field.domListeners || []).filter(
            l => (l.mouseenter || l.mouseleave) && l.scope === trigger
        ).length;

        // Deferred assignment to an already-constructed field attaches listeners immediately
        trigger.field = field1;
        expect(countHoverListeners(field1)).toBe(2);

        // Swapping field removes listeners from field1 and attaches to field2
        trigger.field = field2;
        expect(countHoverListeners(field1)).toBe(0);
        expect(countHoverListeners(field2)).toBe(2);

        // Destroying trigger removes hover listeners from field2
        trigger.destroy();
        expect(countHoverListeners(field2)).toBe(0)
    });

    test('showOnHover attaches immediately when constructed with a pre-constructed field and cleans up pending constructed listener', () => {
        const field   = track(Neo.create(TextField, {appName}));
        const trigger = track(Neo.create(TriggerBase, {
            appName,
            field,
            showOnHover: true
        }));

        const countHoverListeners = f => (f.domListeners || []).filter(
            l => (l.mouseenter || l.mouseleave) && l.scope === trigger
        ).length;

        expect(trigger.hidden).toBe(true);
        expect(countHoverListeners(field)).toBe(2);

        trigger.destroy();
        expect(countHoverListeners(field)).toBe(0);

        // Unconstructed field mock: pending constructed listener is removed on destroy
        let   unCalled  = 0;
        const mockField = {
            isConstructed     : false,
            getInputElId      : () => 'mock-input',
            on                : () => {},
            un                : () => { unCalled++ },
            addDomListeners   : () => {},
            removeDomListeners: () => {}
        };

        const pendingTrigger = track(Neo.create(TriggerBase, {
            appName,
            field      : mockField,
            showOnHover: true
        }));

        pendingTrigger.destroy();
        expect(unCalled).toBe(1)
    })
});
