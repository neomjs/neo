import {setup} from '../../../setup.mjs';

const appName = 'CheckBoxResetTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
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
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Form               from '../../../../../src/form/Container.mjs';
import CheckBox           from '../../../../../src/form/field/CheckBox.mjs';
import Radio              from '../../../../../src/form/field/Radio.mjs';
import Switch             from '../../../../../src/form/field/Switch.mjs';
import VDomHelper         from '../../../../../src/vdom/Helper.mjs';

class DefaultCheckedBox extends CheckBox {
    static config = {
        className: 'Test.form.field.DefaultCheckedBox',
        checked  : true
    }
}

DefaultCheckedBox = Neo.setupClass(DefaultCheckedBox);

let instances = [];

function track(instance) {
    instances.push(instance);
    return instance
}

function getErrorWrapper(field) {
    return field.vdom.cn[1]
}

test.afterEach(() => {
    instances.forEach(instance => !instance.isDestroyed && instance.destroy());
    instances = []
});

test.describe('Neo.form.field.CheckBox#isDirty & #reset (#24823)', () => {
    test('AC-1: CheckBox, Radio, and Switch track isDirty from checked baseline', async () => {
        const cases = [
            {module: CheckBox, name: 'agree', value: 'yes'},
            {module: Radio,    name: 'size',  value: 'L'},
            {module: Switch,   name: 'dark',  value: 'dark'}
        ];

        for (const {module, name, value} of cases) {
            const unchecked = track(Neo.create(module, {
                appName,
                checked: false,
                name,
                value
            }));

            expect(unchecked.isDirty).toBe(false);

            unchecked.checked = true;
            expect(unchecked.isDirty).toBe(true);

            unchecked.checked = false;
            expect(unchecked.isDirty).toBe(false);

            const checked = track(Neo.create(module, {
                appName,
                checked: true,
                name   : `${name}-checked`,
                value
            }));

            expect(checked.isDirty).toBe(false);

            checked.checked = false;
            expect(checked.isDirty).toBe(true);

            checked.checked = true;
            expect(checked.isDirty).toBe(false)
        }
    });

    test('AC-1: subclass with static checked: true and omitted instance checked starts clean', async () => {
        const field = track(Neo.create(DefaultCheckedBox, {
            appName,
            name : 'optIn',
            value: 'yes'
        }));

        expect(field.checked).toBe(true);
        expect(field.isDirty).toBe(false);

        field.checked = false;
        expect(field.isDirty).toBe(true);

        field.checked = true;
        expect(field.isDirty).toBe(false)
    });

    test('AC-1: Radio group switching marks both radios dirty and clears both on revert', async () => {
        const form = track(Neo.create(Form, {
            appName,
            items: [{
                module : Radio,
                checked: true,
                name   : 'size',
                value  : 'S'
            }, {
                module : Radio,
                checked: false,
                name   : 'size',
                value  : 'L'
            }]
        }));

        await form.ready();
        const [r1, r2] = form.items;

        expect(r1.isDirty).toBe(false);
        expect(r2.isDirty).toBe(false);

        r2.checked = true;
        expect(r1.checked).toBe(false);
        expect(r2.checked).toBe(true);
        expect(r1.isDirty).toBe(true);
        expect(r2.isDirty).toBe(true);

        r1.checked = true;
        expect(r1.checked).toBe(true);
        expect(r2.checked).toBe(false);
        expect(r1.isDirty).toBe(false);
        expect(r2.isDirty).toBe(false)
    });

    test('AC-2: direct reset() preserves value and updates checked and originalConfig.checked', async () => {
        for (const [module, name, value] of [
            [CheckBox, 'agree', 'yes'],
            [Switch,   'dark',  'dark']
        ]) {
            const field = track(Neo.create(module, {
                appName,
                checked: true,
                name,
                value
            }));

            for (const arg of [undefined, null]) {
                field.checked = true;
                arg === undefined ? field.reset() : field.reset(arg);

                expect(field.checked).toBe(false);
                expect(field.value).toBe(value);
                expect(field.getSubmitValue()).toBe(false);
                expect(field.isDirty).toBe(false);
                expect(field.originalConfig.checked).toBe(false)
            }

            field.reset(undefined);
            expect(field.checked).toBe(false);
            expect(field.value).toBe(value);
            expect(field.isDirty).toBe(false);

            // reset(true) only checks when field.value === true, matching form.setValues()
            field.reset(true);
            expect(field.checked).toBe(false);
            expect(field.value).toBe(value);
            expect(field.isDirty).toBe(false);
            expect(field.originalConfig.checked).toBe(false);

            field.reset('no');
            expect(field.checked).toBe(false);
            expect(field.value).toBe(value);
            expect(field.isDirty).toBe(false);

            field.reset(value);
            expect(field.checked).toBe(true);
            expect(field.value).toBe(value);
            expect(field.getSubmitValue()).toBe(value);
            expect(field.isDirty).toBe(false);
            expect(field.originalConfig.checked).toBe(true);

            field.reset([value, 'other']);
            expect(field.checked).toBe(true);
            expect(field.value).toBe(value);
            expect(field.isDirty).toBe(false);

            field.reset(false);
            expect(field.checked).toBe(false);
            expect(field.value).toBe(value);
            expect(field.isDirty).toBe(false)
        }

        // Default boolean CheckBox (value: true) checks on reset(true) and agrees with form.setValues()
        const boolBox = track(Neo.create(CheckBox, {
            appName,
            checked: false,
            name   : 'optIn'
        }));

        boolBox.reset(true);
        expect(boolBox.checked).toBe(true);
        expect(boolBox.value).toBe(true);
        expect(boolBox.isDirty).toBe(false);

        boolBox.reset(false);
        expect(boolBox.checked).toBe(false);
        expect(boolBox.value).toBe(true);
        expect(boolBox.isDirty).toBe(false)
    });

    test('AC-2: reset(0) checks numeric value: 0 field and preserves value: 0', async () => {
        const field = track(Neo.create(CheckBox, {
            appName,
            checked       : false,
            name          : 'tier',
            uncheckedValue: null,
            value         : 0
        }));

        expect(field.isDirty).toBe(false);

        field.reset(0);
        expect(field.checked).toBe(true);
        expect(field.value).toBe(0);
        expect(field.getSubmitValue()).toBe(0);
        expect(field.isDirty).toBe(false);

        field.reset();
        expect(field.checked).toBe(false);
        expect(field.value).toBe(0);
        expect(field.getSubmitValue()).toBeNull();
        expect(field.isDirty).toBe(false)
    });

    test('AC-3: reset() clears validation error in 1 VDOM update and keeps required field clean', async () => {
        const field = track(Neo.create(CheckBox, {
            appName,
            checked : false,
            name    : 'agree',
            required: true,
            value   : 'yes'
        }));

        await field.initVnode();
        field.mounted = true;

        expect(field.validate(false)).toBe(false);
        expect(field.clean).toBe(false);
        expect(field.cls).toContain('neo-invalid');
        expect(getErrorWrapper(field).removeDom).toBe(false);

        let   activeUpdates  = 0;
        const originalUpdate = field.update.bind(field);

        field.update = function(...args) {
            if (!this.silentVdomUpdate) {
                activeUpdates++
            }
            return originalUpdate(...args)
        };

        field.reset();

        expect(activeUpdates).toBe(1);
        expect(field.clean).toBe(true);
        expect(field.error).toBeNull();
        expect(field.value).toBe('yes');
        expect(field.cls).not.toContain('neo-invalid');
        expect(getErrorWrapper(field).removeDom).toBe(true);

        // isValid() still reports false silently without re-applying neo-invalid
        expect(field.isValid()).toBe(false);
        expect(field.cls).not.toContain('neo-invalid');
        expect(getErrorWrapper(field).removeDom).toBe(true)
    });

    test('AC-3: reset() clears error before firing change in 1 VDOM update followed by change', async () => {
        const events = [];
        const field  = track(Neo.create(CheckBox, {
            appName,
            checked : true,
            name    : 'agree',
            required: true,
            value   : 'yes'
        }));

        await field.initVnode();
        field.mounted = true;

        field.error = 'Custom';
        expect(field.cls).toContain('neo-invalid');
        expect(getErrorWrapper(field).removeDom).toBe(false);

        const originalUpdate = field.update.bind(field);

        field.update = function(...args) {
            if (!this.silentVdomUpdate) {
                events.push({
                    checked         : this.checked,
                    clean           : this.clean,
                    cls             : [...this.cls],
                    errorRemoveDom  : getErrorWrapper(this).removeDom,
                    silentVdomUpdate: this.silentVdomUpdate,
                    type            : 'update',
                    value           : this.value
                })
            }
            return originalUpdate(...args)
        };

        field.on('change', ({oldValue, value}) => {
            events.push({
                checked         : field.checked,
                clean           : field.clean,
                cls             : [...field.cls],
                errorRemoveDom  : getErrorWrapper(field).removeDom,
                fieldValue      : field.value,
                oldValue,
                silentVdomUpdate: field.silentVdomUpdate,
                type            : 'change',
                value
            })
        });

        field.reset();

        expect(events.map(e => e.type)).toEqual(['update', 'change']);
        expect(events[0].checked).toBe(false);
        expect(events[0].clean).toBe(true);
        expect(events[0].cls).not.toContain('neo-invalid');
        expect(events[0].errorRemoveDom).toBe(true);
        expect(events[0].value).toBe('yes');

        expect(events[1].checked).toBe(false);
        expect(events[1].clean).toBe(true);
        expect(events[1].cls).not.toContain('neo-invalid');
        expect(events[1].errorRemoveDom).toBe(true);
        expect(events[1].fieldValue).toBe('yes');
        expect(events[1].value).toBe(false);
        expect(events[1].oldValue).toBe('yes');
        expect(events[1].silentVdomUpdate).toBe(0);
        expect(field.isDirty).toBe(false)
    });

    test('AC-3: explicit clean: false in originalConfig stays unclean and shows Required on reset()', async () => {
        const field = track(Neo.create(CheckBox, {
            appName,
            checked : true,
            clean   : false,
            name    : 'agree',
            required: true,
            value   : 'yes'
        }));

        await field.initVnode();
        field.mounted = true;

        let   activeUpdates  = 0;
        const originalUpdate = field.update.bind(field);

        field.update = function(...args) {
            if (!this.silentVdomUpdate) {
                activeUpdates++
            }
            return originalUpdate(...args)
        };

        field.reset();

        expect(activeUpdates).toBe(1);
        expect(field.clean).toBe(false);
        expect(field.checked).toBe(false);
        expect(field.value).toBe('yes');
        expect(field.isDirty).toBe(false);
        expect(field.error).toBe('Required');
        expect(field.cls).toContain('neo-invalid');
        expect(getErrorWrapper(field).removeDom).toBe(false);
        expect(getErrorWrapper(field).cn[0].text).toBe('Required')
    });

    test('AC-4: form.Container#reset() and #reset(values) round-trip single, Switch, Radio, CheckBox, and groupRequired fields', async () => {
        const form = track(Neo.create(Form, {
            appName,
            items: [{
                module : CheckBox,
                checked: true,
                name   : 'agree',
                value  : 'yes'
            }, {
                module : Switch,
                checked: true,
                name   : 'dark',
                value  : 'dark'
            }, {
                module : Radio,
                checked: true,
                name   : 'size',
                value  : 'S'
            }, {
                module : Radio,
                checked: false,
                name   : 'size',
                value  : 'M'
            }, {
                module : Radio,
                checked: false,
                name   : 'size',
                value  : 'L'
            }, {
                module : CheckBox,
                checked: true,
                name   : 'toppings',
                value  : 'cheese'
            }, {
                module : CheckBox,
                checked: false,
                name   : 'toppings',
                value  : 'basil'
            }, {
                module : CheckBox,
                checked: true,
                name   : 'toppings',
                value  : 'olives'
            }, {
                module       : CheckBox,
                checked      : false,
                groupRequired: true,
                name         : 'prefs',
                value        : 'email'
            }, {
                module       : CheckBox,
                checked      : false,
                groupRequired: true,
                name         : 'prefs',
                value        : 'sms'
            }, {
                module       : CheckBox,
                checked      : false,
                groupRequired: true,
                name         : 'prefs',
                value        : 'push'
            }]
        }));

        await form.initVnode();
        form.mounted = true;

        const fields         = await form.getFields();
        const expectedValues = ['yes', 'dark', 'S', 'M', 'L', 'cheese', 'basil', 'olives', 'email', 'sms', 'push'];
        const prefsFields    = fields.filter(field => field.name === 'prefs');

        // Show groupRequired validation errors across all required members, then reset while one is checked
        expect(await form.validate()).toBe(false);
        for (const field of prefsFields) {
            expect(field.clean).toBe(false);
            expect(field.cls).toContain('neo-invalid')
        }
        expect(getErrorWrapper(prefsFields[2]).removeDom).toBe(false);

        // Also ensure resetting a checked groupRequired member does not bleed validation onto peers
        prefsFields[0].checked = true;
        prefsFields[0].checked = false;
        expect(await form.validate()).toBe(false);
        prefsFields[0].checked = true;
        expect(prefsFields.every(field => field.clean === false)).toBe(true);

        await form.reset();

        fields.forEach((field, index) => {
            expect(field.checked).toBe(false);
            expect(field.clean).toBe(true);
            expect(field.value).toBe(expectedValues[index]);
            expect(field.isDirty).toBe(false);
            expect(field.error).toBeNull();
            expect(field.cls).not.toContain('neo-invalid');
            expect(getErrorWrapper(field).removeDom).toBe(true)
        });

        await form.reset({
            agree   : 'yes',
            dark    : 'dark',
            prefs   : ['sms'],
            size    : 'L',
            toppings: ['cheese', 'basil']
        });

        const expectedChecked = [true, true, false, false, true, true, true, false, false, true, false];

        fields.forEach((field, index) => {
            expect(field.checked).toBe(expectedChecked[index]);
            expect(field.clean).toBe(true);
            expect(field.value).toBe(expectedValues[index]);
            expect(field.isDirty).toBe(false);
            expect(field.cls).not.toContain('neo-invalid')
        });

        const submitted = await form.getSubmitValues();
        expect(submitted.agree).toBe('yes');
        expect(submitted.dark).toBe('dark');
        expect(submitted.size).toBe('L');
        expect([...submitted.toppings].sort()).toEqual(['basil', 'cheese']);
        expect(submitted.prefs).toEqual(['sms']);

        // form.reset({agree: true}) and form.setValues({agree: true}) agree for custom-value boxes and radios
        await form.setValues({agree: true, size: true});
        expect(fields[0].checked).toBe(false);
        const radios = fields.filter(field => field.name === 'size');
        expect(radios.every(radio => radio.checked === false)).toBe(true);

        await form.reset({agree: true, size: true});
        expect(fields[0].checked).toBe(false);
        expect(fields[0].isDirty).toBe(false);
        expect(radios.every(radio => radio.checked === false)).toBe(true);
        expect(radios.every(radio => radio.isDirty === false)).toBe(true)
    });

    test('AC-4: form.Container#reset({size: "L"}) works when newly-checked Radio precedes previously-checked Radio', async () => {
        const form = track(Neo.create(Form, {
            appName,
            items: [{
                module       : Radio,
                checked      : false,
                groupRequired: true,
                name         : 'size',
                value        : 'L'
            }, {
                module       : Radio,
                checked      : true,
                groupRequired: true,
                name         : 'size',
                value        : 'S'
            }]
        }));

        await form.initVnode();
        form.mounted = true;

        const [radioL, radioS] = form.items;

        // Dirty validation state first to ensure peer unchecking during reset does not pollute radioL.clean
        expect(await form.validate()).toBe(true);
        expect(radioL.clean).toBe(false);
        expect(radioS.clean).toBe(false);

        await form.reset({size: 'L'});

        expect(radioL.checked).toBe(true);
        expect(radioL.value).toBe('L');
        expect(radioL.isDirty).toBe(false);
        expect(radioL.clean).toBe(true);
        expect(radioL.cls).not.toContain('neo-invalid');

        expect(radioS.checked).toBe(false);
        expect(radioS.value).toBe('S');
        expect(radioS.isDirty).toBe(false);
        expect(radioS.clean).toBe(true);
        expect(radioS.cls).not.toContain('neo-invalid');

        expect(await form.getSubmitValues()).toEqual({size: 'L'})
    })
});
