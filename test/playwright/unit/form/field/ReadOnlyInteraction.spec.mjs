import {setup} from '../../../setup.mjs';

const appName = 'FormFieldReadOnlyInteractionTest';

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

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import '../../../../../src/manager/Instance.mjs';
import ChipField    from '../../../../../src/form/field/Chip.mjs';
import ClearTrigger from '../../../../../src/form/field/trigger/Clear.mjs';
import ComboBox     from '../../../../../src/form/field/ComboBox.mjs';
import DateField    from '../../../../../src/form/field/Date.mjs';
import NumberField  from '../../../../../src/form/field/Number.mjs';
import Picker       from '../../../../../src/form/field/Picker.mjs';
import TextField    from '../../../../../src/form/field/Text.mjs';
import TimeField    from '../../../../../src/form/field/Time.mjs';
import TriggerBase  from '../../../../../src/form/field/trigger/Base.mjs';

class TestReadOnlyPicker extends Picker {
    static config = {
        className: 'Test.Unit.Form.Field.ReadOnlyInteractionPicker'
    }
}

TestReadOnlyPicker = Neo.setupClass(TestReadOnlyPicker);

/**
 * @summary Neutralizes physical DOM mounting on a field's floating picker so open/close transitions run hermetically.
 * @param {Neo.form.field.Picker} field
 * @returns {Neo.container.Base}
 */
function stubPickerMount(field) {
    const picker = field.getPicker();

    picker.initVnode = async () => {
        picker._mounted = true;
        return picker
    };
    picker.unmount = () => {
        picker._mounted = false
    };

    return picker
}

test.describe('Neo.form.field readOnly and disabled interaction contract', () => {
    let instances               = [],
        installedDomAccessAlign = false,
        installedDomEventsStub  = false;

    const track = instance => {
        instances.push(instance);
        return instance
    };

    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        if (!main.DomEvents) {
            main.DomEvents = {
                registerDisabledInputChars() {},
                unregisterDisabledInputChars() {}
            };
            installedDomEventsStub = true
        }

        main.DomAccess ||= {};

        if (!main.DomAccess.align) {
            main.DomAccess.align   = async () => {};
            installedDomAccessAlign = true
        }
    });

    test.afterAll(() => {
        const main = Neo.ns('Neo.main', true);

        if (installedDomEventsStub) {
            delete main.DomEvents
        }

        if (installedDomAccessAlign) {
            delete main.DomAccess.align
        }
    });

    test.afterEach(() => {
        while (instances.length > 0) {
            const inst = instances.pop();

            if (inst && !inst.isDestroyed) {
                inst.destroy()
            }
        }
    });

    test('Picker blocks all open paths while readOnly or disabled, dismisses open pickers, still allows closing, and recovers on readOnly=false', () => {
        const readOnlyField = track(Neo.create(TestReadOnlyPicker, {
            appName,
            editable         : false,
            readOnly         : true,
            showPickerOnEnter: true,
            showPickerOnFocus: true
        }));

        expect(readOnlyField.getTrigger('picker').hidden).toBe(true);

        readOnlyField.showPicker();
        readOnlyField.togglePicker();
        readOnlyField.onPickerTriggerClick();
        readOnlyField.getTrigger('picker').onTriggerClick({});
        readOnlyField.onFocusEnter({path: []});
        readOnlyField.onInputClick({});
        readOnlyField.onKeyDownDown({altKey: true});
        readOnlyField.onKeyDownEnter({});

        expect(readOnlyField.picker).toBeNull();
        expect(readOnlyField.pickerIsMounted).toBe(false);

        const disabledField = track(Neo.create(TestReadOnlyPicker, {
            appName,
            disabled         : true,
            editable         : false,
            showPickerOnEnter: true,
            showPickerOnFocus: true
        }));

        disabledField.showPicker();
        disabledField.togglePicker();
        disabledField.onPickerTriggerClick();
        disabledField.getTrigger('picker').onTriggerClick({});
        disabledField.onFocusEnter({path: []});
        disabledField.onInputClick({});
        disabledField.onKeyDownDown({altKey: true});
        disabledField.onKeyDownEnter({});

        expect(disabledField.picker).toBeNull();
        expect(disabledField.pickerIsMounted).toBe(false);

        // Runtime recovery when readOnly clears
        readOnlyField.readOnly = false;
        expect(readOnlyField.getTrigger('picker').hidden).toBe(false);

        const picker = stubPickerMount(readOnlyField);

        readOnlyField.showPicker();
        expect(readOnlyField.pickerIsMounted).toBe(true);
        expect(picker.hidden).toBe(false);

        // Transitioning to readOnly closes an already-open picker
        readOnlyField.readOnly = true;
        expect(readOnlyField.pickerIsMounted).toBe(false);
        expect(picker.hidden).toBe(true);
        expect(readOnlyField.getTrigger('picker').hidden).toBe(true);

        // Transitioning to disabled also closes an already-open picker
        readOnlyField.readOnly = false;
        readOnlyField.showPicker();
        expect(readOnlyField.pickerIsMounted).toBe(true);

        readOnlyField.disabled = true;
        expect(readOnlyField.pickerIsMounted).toBe(false);
        expect(picker.hidden).toBe(true);

        // togglePicker still permits closing an open picker even if readOnly or disabled
        readOnlyField.disabled = false;
        readOnlyField.showPicker();
        expect(picker.hidden).toBe(false);

        readOnlyField._readOnly = true;
        readOnlyField.togglePicker();
        expect(picker.hidden).toBe(true);
        expect(readOnlyField.pickerIsMounted).toBe(false)
    });

    test('Date and Time picker subclasses honor readOnly and disabled across keyboard, trigger, and runtime toggles', () => {
        const dateField = track(Neo.create(DateField, {
            appName,
            readOnly: true,
            value   : '2026-05-01'
        }));

        expect(dateField.getTrigger('picker').hidden).toBe(true);
        expect(dateField.getTrigger('clear').hidden).toBe(true);

        dateField.showPicker();
        dateField.togglePicker();
        dateField.onKeyDownEnter({});
        dateField.onKeyDownDown({altKey: true});
        dateField.getTrigger('picker').onTriggerKeyDown({});

        expect(dateField.picker).toBeNull();
        expect(dateField.pickerIsMounted).toBe(false);

        dateField.readOnly = false;
        expect(dateField.getTrigger('picker').hidden).toBe(false);
        expect(dateField.getTrigger('clear').hidden).toBe(false);

        const datePicker = stubPickerMount(dateField);

        dateField.onKeyDownEnter({});
        expect(dateField.pickerIsMounted).toBe(true);
        expect(dateField.getInputEl()['aria-expanded']).toBe(true);

        dateField.readOnly = true;
        expect(dateField.pickerIsMounted).toBe(false);
        expect(datePicker.hidden).toBe(true);
        expect(dateField.getInputEl()['aria-expanded']).toBe(false);

        const timeField = track(Neo.create(TimeField, {
            appName,
            readOnly: true,
            value   : '10:00'
        }));

        expect(timeField.getTrigger('time').hidden).toBe(true);

        timeField.showPicker();
        timeField.togglePicker();
        timeField.onKeyDownEnter({});
        timeField.onKeyDownDown({altKey: true});

        expect(timeField.picker).toBeNull();
        expect(timeField.pickerIsMounted).toBe(false);

        timeField.readOnly = false;
        expect(timeField.getTrigger('time').hidden).toBe(false);

        const timePicker = stubPickerMount(timeField);

        timeField.showPicker();
        expect(timeField.pickerIsMounted).toBe(true);

        timeField.disabled = true;
        expect(timeField.pickerIsMounted).toBe(false);
        expect(timePicker.hidden).toBe(true)
    });

    test('ComboBox and Chip honor readOnly and disabled across open paths, doFilter, and open-state dismissal', () => {
        const combo = track(Neo.create(ComboBox, {
            appName,
            editable         : false,
            readOnly         : true,
            showPickerOnFocus: true,
            store            : {
                data: [
                    {id: 1, name: 'Alpha'},
                    {id: 2, name: 'Beta'}
                ]
            },
            value: 1
        }));

        expect(combo.getTrigger('picker').hidden).toBe(true);
        expect(combo.getTrigger('clear').hidden).toBe(true);

        combo.showPicker();
        combo.togglePicker();
        combo.onKeyDownDown({});
        combo.onFocusEnter({path: []});
        combo.onInputClick({});
        expect(() => combo.doFilter('Alp')).not.toThrow();

        expect(combo.picker).toBeNull();
        expect(combo.pickerIsMounted).toBe(false);

        combo.readOnly = false;
        combo.disabled = true;
        expect(() => combo.doFilter('Alp')).not.toThrow();
        expect(combo.picker).toBeNull();

        combo.disabled = false;
        const comboPicker = stubPickerMount(combo);

        combo.togglePicker();
        expect(combo.pickerIsMounted).toBe(true);
        expect(comboPicker.hidden).toBe(false);

        combo.readOnly = true;
        expect(combo.pickerIsMounted).toBe(false);
        expect(comboPicker.hidden).toBe(true);

        combo.readOnly = false;
        combo.togglePicker();
        expect(combo.pickerIsMounted).toBe(true);

        combo.disabled = true;
        expect(combo.pickerIsMounted).toBe(false);
        expect(comboPicker.hidden).toBe(true);

        const chip = track(Neo.create(ChipField, {
            appName,
            store: {
                data: [
                    {id: 1, name: 'Alpha'},
                    {id: 2, name: 'Beta'}
                ]
            },
            value: [1]
        }));
        const chipPicker = stubPickerMount(chip);

        chip.togglePicker();
        expect(chip.pickerIsMounted).toBe(true);
        expect(chip.valueList.removable).toBe(true);

        chip.readOnly = true;
        expect(chip.pickerIsMounted).toBe(false);
        expect(chipPicker.hidden).toBe(true);
        expect(chip.valueList.removable).toBe(false)
    });

    test('Number hides spin triggers on construction and runtime trigger updates when readOnly, guards spin handlers, and recovers on readOnly=false', () => {
        const field = track(Neo.create(NumberField, {
            appName,
            clearable: true,
            maxValue : 20,
            minValue : 0,
            readOnly : true,
            value    : 5
        }));

        const spinUpDown = field.getTrigger('spinupdown'),
              clear      = field.getTrigger('clear');

        expect(spinUpDown.hidden).toBe(true);
        expect(clear.hidden).toBe(true);

        field.onSpinButtonUpClick();
        field.onSpinButtonDownClick();
        spinUpDown.onTriggerClick({path: [{cls: ['neo-spin-button', 'neo-up']}]});
        spinUpDown.onTriggerClick({path: [{cls: ['neo-spin-button', 'neo-down']}]});

        expect(field.value).toBe(5);

        // Switching triggerPosition at runtime while readOnly keeps newly added spin triggers hidden
        field.triggerPosition = 'sides';

        const spinDown = field.getTrigger('spindown'),
              spinUp   = field.getTrigger('spinup');

        expect(spinDown.hidden).toBe(true);
        expect(spinUp.hidden).toBe(true);

        spinDown.onTriggerClick({});
        spinUp.onTriggerClick({});
        expect(field.value).toBe(5);

        // Adding a custom trigger while readOnly also keeps it hidden
        field.triggers = [...field.triggers, {module: TriggerBase, iconCls: 'fa fa-star', type: 'custom'}];
        expect(field.getTrigger('custom').hidden).toBe(true);

        // Programmatic value updates remain operational while readOnly and keep triggers hidden
        field.value = 12;
        expect(field.value).toBe(12);
        expect(field.getTrigger('clear').hidden).toBe(true);
        expect(field.getTrigger('spindown').hidden).toBe(true);
        expect(field.getTrigger('spinup').hidden).toBe(true);

        // Disabled clamped NumberField also ignores spin handlers
        const clampedDisabled = track(Neo.create(NumberField, {
            appName,
            disabled : true,
            maxValue : 10,
            minValue : 0,
            value    : 4,
            wrapValue: false
        }));

        clampedDisabled.onSpinButtonUpClick();
        clampedDisabled.onSpinButtonDownClick();
        expect(clampedDisabled.value).toBe(4);

        // Runtime toggle readOnly = false restores triggers and spin interaction
        field.readOnly = false;

        expect(field.getTrigger('clear').hidden).toBe(false);
        expect(field.getTrigger('spindown').hidden).toBe(false);
        expect(field.getTrigger('spinup').hidden).toBe(false);
        expect(field.getTrigger('custom').hidden).toBe(false);

        field.onSpinButtonUpClick();
        expect(field.value).toBe(13);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(12)
    });

    test('Clear and showOnHover triggers honor readOnly and disabled while preserving programmatic clear() and recovery', () => {
        let customHandlerCalls = 0;

        const field = track(Neo.create(TextField, {
            appName,
            clearable: true,
            readOnly : true,
            value    : 'Initial',
            triggers : [{
                module     : TriggerBase,
                handler    : 'onCustomAction',
                showOnHover: true,
                type       : 'hoverAction',
                scope      : {
                    onCustomAction() {
                        customHandlerCalls++
                    }
                }
            }]
        }));

        const clearTrigger = field.getTrigger('clear'),
              hoverTrigger = field.getTrigger('hoverAction');

        expect(clearTrigger.getHiddenState()).toBe(true);
        expect(clearTrigger.hidden).toBe(true);
        expect(hoverTrigger.hidden).toBe(true);

        // Programmatic value writes must not unhide Clear while readOnly
        field.value = 'Updated';
        expect(field.value).toBe('Updated');
        expect(clearTrigger.getHiddenState()).toBe(true);
        expect(clearTrigger.hidden).toBe(true);

        // Direct trigger click and hover cannot mutate or reveal while readOnly
        clearTrigger.onTriggerClick({});
        expect(field.value).toBe('Updated');

        hoverTrigger.onMouseEnter();
        expect(hoverTrigger.hidden).toBe(true);
        expect(hoverTrigger.isHovered).toBe(false);

        hoverTrigger.onTriggerClick({});
        expect(customHandlerCalls).toBe(0);

        // Programmatic field.clear() remains operational while readOnly
        field.clear();
        expect(field.value).toBeNull();
        expect(clearTrigger.hidden).toBe(true);

        // Restore a value, then verify recovery when readOnly clears
        field.value    = 'Editable again';
        field.readOnly = false;

        expect(clearTrigger.getHiddenState()).toBe(false);
        expect(clearTrigger.hidden).toBe(false);
        // showOnHover trigger remains hidden until hovered
        expect(hoverTrigger.hidden).toBe(true);

        hoverTrigger.onMouseEnter();
        expect(hoverTrigger.hidden).toBe(false);
        hoverTrigger.onTriggerClick({});
        expect(customHandlerCalls).toBe(1);
        hoverTrigger.onMouseLeave();
        expect(hoverTrigger.hidden).toBe(true);

        // Disabled guards both Clear and showOnHover triggers without breaking programmatic field.clear()
        const hoverClearField = track(Neo.create(TextField, {
            appName,
            clearable: false,
            disabled : true,
            value    : 'Locked'
        }));

        hoverClearField.triggers = [{
            module     : ClearTrigger,
            showOnHover: true
        }];

        const hoverClear = hoverClearField.getTrigger('clear');

        hoverClear.onMouseEnter();
        expect(hoverClear.hidden).toBe(true);
        expect(hoverClear.isHovered).toBe(false);

        hoverClear.onTriggerClick({});
        expect(hoverClearField.value).toBe('Locked');

        hoverClearField.clear();
        expect(hoverClearField.value).toBeNull();

        field.disabled = true;
        hoverTrigger.onMouseEnter();
        expect(hoverTrigger.hidden).toBe(true);
        hoverTrigger.onTriggerClick({});
        expect(customHandlerCalls).toBe(1);

        clearTrigger.onTriggerClick({});
        expect(field.value).toBe('Editable again');

        field.disabled = false;
        clearTrigger.onTriggerClick({});
        expect(field.value).toBeNull();
        expect(clearTrigger.hidden).toBe(true)
    })
});
