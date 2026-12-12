import {setup} from '../../../../setup.mjs';

const appName = 'FormFieldTriggerCopyToClipboardTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import CopyToClipboard from '../../../../../../src/form/field/trigger/CopyToClipboard.mjs';
import NumberField     from '../../../../../../src/form/field/Number.mjs';
import TextField       from '../../../../../../src/form/field/Text.mjs';

test.describe('Neo.form.field.trigger.CopyToClipboard', () => {
    const removeMainStubs = [];

    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        // NumberField registers disabled input chars with the main thread
        if (!main.DomEvents) {
            main.DomEvents = {registerDisabledInputChars: () => {}, unregisterDisabledInputChars: () => {}};
            removeMainStubs.push(() => delete main.DomEvents)
        }
    });

    test.afterAll(() => {
        removeMainStubs.splice(0).forEach(remove => remove())
    });

    test('showOnHover false tracks the field value right away', () => {
        const field   = Neo.create(TextField, {appName, triggers: [{module: CopyToClipboard, showOnHover: false}]}),
              trigger = field.getTrigger('copyToClipboard');

        expect(trigger.hidden).toBe(true);

        field.value = 'x';
        expect(trigger.hidden).toBe(false);

        field.value = null;
        expect(trigger.hidden).toBe(true);

        field.destroy()
    });

    test('numeric 0 counts as a value', () => {
        const field   = Neo.create(NumberField, {appName, triggers: [{module: CopyToClipboard, showOnHover: false}]}),
              trigger = field.getTrigger('copyToClipboard');

        field.value = 0;
        expect(trigger.getHiddenState()).toBe(false);
        expect(trigger.hidden).toBe(false);

        field.value = null;
        expect(trigger.getHiddenState()).toBe(true);
        expect(trigger.hidden).toBe(true);

        field.destroy()
    });

    test('showOnHover true only reveals a non empty value while hovered', () => {
        const field   = Neo.create(TextField, {appName, value: 'x', triggers: [{module: CopyToClipboard}]}),
              trigger = field.getTrigger('copyToClipboard');

        expect(trigger.showOnHover).toBe(true);
        expect(trigger.hidden).toBe(true);

        trigger.onMouseEnter();
        expect(trigger.hidden).toBe(false);

        trigger.onMouseLeave();
        expect(trigger.hidden).toBe(true);

        field.value = null;
        trigger.onMouseEnter();
        expect(trigger.hidden).toBe(true);

        field.destroy()
    });

    test('destroying the trigger unregisters its field listeners', () => {
        const field   = Neo.create(TextField, {appName, value: 'x', triggers: [{module: CopyToClipboard, showOnHover: false}]}),
              trigger = field.getTrigger('copyToClipboard');

        expect(trigger.hidden).toBe(false);

        field.triggers = [];

        expect(() => { field.value = null }).not.toThrow();
        expect(trigger.hidden).toBe(false);

        field.destroy()
    })
});
