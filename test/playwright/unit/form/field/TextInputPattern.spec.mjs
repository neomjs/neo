import {setup} from '../../../setup.mjs';

const appName = 'FormFieldTextInputPatternTest';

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
import IBAN           from '../../../../../src/form/field/IBAN.mjs';
import Phone          from '../../../../../src/form/field/Phone.mjs';
import TextField      from '../../../../../src/form/field/Text.mjs';
import Url            from '../../../../../src/form/field/Url.mjs';

/**
 * @summary Pins `inputPattern` text and RegExp forms, and what saved field data reports for it.
 */
test.describe('Neo.form.field.Text inputPattern as data', () => {
    let instances = [];

    const create = (cls, config={}) => {
        const instance = Neo.create(cls, {appName, ...config});

        instances.push(instance);
        return instance
    };

    const reopen = data => {
        const instance = Neo.create({...JSON.parse(JSON.stringify(data)), appName});

        instances.push(instance);
        return instance
    };

    test.afterEach(() => {
        instances.forEach(instance => !instance.isDestroyed && instance.destroy());
        instances = []
    });

    test('a field accepts inputPattern text, validates with it and draws the same pattern attribute', () => {
        const fromText   = create(TextField, {inputPattern: '^[A-Z]{3}$', value: 'ABC'}),
              fromRegExp = create(TextField, {inputPattern: /^[A-Z]{3}$/, value: 'ABC'});

        expect(fromText.inputPattern).toBeInstanceOf(RegExp);
        expect(fromText.validate()).toBe(true);
        expect(fromText.getInputEl().pattern).toBe(fromRegExp.getInputEl().pattern);
        expect(fromText.getInputEl().pattern).toBe('^[A-Z]{3}$');

        fromText.value = 'abc';
        expect(fromText.validate()).toBe(false)
    });

    test('a saved text field keeps its pattern, so a reopened field still refuses an invalid value', () => {
        const field   = create(TextField, {inputPattern: /^[A-Z]{3}$/, value: 'abc'}),
              missing = [],
              data    = field.toConfig({missing}),
              copy    = reopen(data);

        expect(data.inputPattern).toBe('^[A-Z]{3}$');
        expect(missing).not.toContain('inputPattern');
        expect(copy.inputPattern).toBeInstanceOf(RegExp);
        expect(copy.validate()).toBe(false);
        expect(copy.getInputEl().pattern).toBe('^[A-Z]{3}$');
        expect(copy.toConfig({missing: []}).inputPattern).toBe('^[A-Z]{3}$')
    });

    test('an IBAN field leaves out the pattern of its countryCode and still validates after reopening', () => {
        const field   = create(IBAN, {countryCode: 'DE'}),
              missing = [],
              data    = field.toConfig({missing}),
              copy    = reopen(data);

        expect(data.countryCode).toBe('DE');
        expect(data).not.toHaveProperty('inputPattern');
        expect(missing).not.toContain('inputPattern');
        expect(copy.inputPattern).toBe(IBAN.countryCodes.DE);

        copy.value = 'DE89370400440532013000';
        expect(copy.validate()).toBe(true);

        copy.value = 'DE89370400440532013001';
        expect(copy.validate()).toBe(false)
    });

    test('a pattern with a flag is reported as missing and left out of the data', () => {
        const field   = create(TextField, {inputPattern: /^[A-Z]{3}$/i, value: 'abc'}),
              missing = [],
              data    = field.toConfig({missing});

        expect(field.validate()).toBe(true);
        expect(data).not.toHaveProperty('inputPattern');
        expect(missing).toContain('inputPattern')
    });

    test('phone and URL fields leave out their class default pattern, and keep one of their own', () => {
        [Phone, Url].forEach(cls => {
            const defaultField   = create(cls),
                  ownField       = create(cls, {inputPattern: '^[0-9]{3}$'}),
                  defaultMissing = [],
                  ownMissing     = [],
                  defaultData    = defaultField.toConfig({missing: defaultMissing}),
                  ownData        = ownField.toConfig({missing: ownMissing});

            expect(defaultData).not.toHaveProperty('inputPattern');
            expect(defaultMissing).not.toContain('inputPattern');
            expect(ownData.inputPattern).toBe('^[0-9]{3}$');
            expect(ownMissing).not.toContain('inputPattern')
        })
    });

    test('an invalid pattern text throws the platform error when set', () => {
        expect(() => Neo.create(TextField, {appName, inputPattern: '['})).toThrow(SyntaxError);

        const field = create(TextField);

        expect(() => {
            field.inputPattern = '('
        }).toThrow(SyntaxError);
        expect(field.inputPattern).toBeNull()
    });

    test('inputPattern null removes the check and the pattern attribute', () => {
        const field   = create(TextField, {inputPattern: '^[A-Z]{3}$', value: 'ABC'}),
              missing = [];

        expect(field.validate()).toBe(true);
        expect(field.getInputEl().pattern).toBe('^[A-Z]{3}$');

        field.inputPattern = null;

        expect(field.inputPattern).toBeNull();
        expect(Object.hasOwn(field.getInputEl(), 'pattern')).toBe(false);

        field.value = 'anything';
        expect(field.validate()).toBe(true);
        expect(field.toConfig({missing})).not.toHaveProperty('inputPattern')
    });
});
