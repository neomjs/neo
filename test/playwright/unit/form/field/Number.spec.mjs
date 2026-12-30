import {setup} from '../../../setup.mjs';

const appName = 'FormFieldNumberTest';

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
import Container      from '../../../../../src/container/Base.mjs';
import FormContainer  from '../../../../../src/form/Container.mjs';
import LocaleProvider from '../../../../../src/localization/Provider.mjs';
import NumberField    from '../../../../../src/form/field/Number.mjs';

test.describe('Neo.form.field.Number', () => {
    const createField = (config={}) => Neo.create(NumberField, {appName, ...config});

    let addedDomEventsStub = false;

    // Number fields communicate with the main thread during initialization.
    // Install a temporary stub only when the real service is unavailable.
    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        if (!main.DomEvents) {
            main.DomEvents = {
                registerDisabledInputChars() {},
                unregisterDisabledInputChars() {}
            };

            addedDomEventsStub = true;
        }
    });

    // Remove only the stub installed by this test suite.
    test.afterAll(() => {
        if (addedDomEventsStub) {
            delete Neo.ns('Neo.main', true).DomEvents;
        }
    });

    test('fitsStepSize returns true for null values', () => {
        const field = createField({stepSize: 0.1});

        expect(field.fitsStepSize(null)).toBe(true);
    });

    test('fitsStepSize validates integer step sizes accurately', () => {
        const stepOne  = createField({minValue: 0, maxValue: 100, stepSize: 1});
        const stepTwo  = createField({minValue: 0, maxValue: 100, stepSize: 2});
        const stepFive = createField({minValue: 0, maxValue: 100, stepSize: 5});

        expect(stepOne.fitsStepSize(0)).toBe(true);
        expect(stepOne.fitsStepSize(42)).toBe(true);
        expect(stepOne.fitsStepSize(1.5)).toBe(false);

        expect(stepTwo.fitsStepSize(0)).toBe(true);
        expect(stepTwo.fitsStepSize(4)).toBe(true);
        expect(stepTwo.fitsStepSize(10)).toBe(true);
        expect(stepTwo.fitsStepSize(1)).toBe(false);
        expect(stepTwo.fitsStepSize(3)).toBe(false);
        expect(stepTwo.fitsStepSize(2.5)).toBe(false);

        expect(stepFive.fitsStepSize(0)).toBe(true);
        expect(stepFive.fitsStepSize(15)).toBe(true);
        expect(stepFive.fitsStepSize(12)).toBe(false);
    });

    test('fitsStepSize validates decimal and floating-point step sizes without drift', () => {
        const stepPointOne   = createField({minValue: 0, maxValue: 10, stepSize: 0.1});
        const stepPointZero1 = createField({minValue: 0, maxValue: 100, stepSize: 0.01});
        const stepPointZero7 = createField({minValue: 0, maxValue: 10, stepSize: 0.07});
        const stepPointThree = createField({minValue: 0, maxValue: 10, stepSize: 0.3});
        const stepPointFive  = createField({minValue: 0, maxValue: 10, stepSize: 0.5});
        const stepQuarter    = createField({minValue: 0, maxValue: 10, stepSize: 0.25});

        for (const valid of [0, 0.1, 0.2, 0.3, 0.7, 1.0, 2.3]) {
            expect(stepPointOne.fitsStepSize(valid)).toBe(true);
        }

        expect(stepPointOne.fitsStepSize(0.15)).toBe(false);
        expect(stepPointOne.fitsStepSize(0.25)).toBe(false);

        for (const valid of [0, 0.01, 0.07, 0.14, 1.23, 19.99]) {
            expect(stepPointZero1.fitsStepSize(valid)).toBe(true);
        }

        expect(stepPointZero1.fitsStepSize(0.005)).toBe(false);
        expect(stepPointZero1.fitsStepSize(1.234)).toBe(false);

        for (const valid of [0, 0.07, 0.14, 0.21, 0.28, 0.35]) {
            expect(stepPointZero7.fitsStepSize(valid)).toBe(true);
        }

        expect(stepPointZero7.fitsStepSize(0.08)).toBe(false);
        expect(stepPointZero7.fitsStepSize(0.2)).toBe(false);

        for (const valid of [0, 0.3, 0.6, 0.9, 1.2]) {
            expect(stepPointThree.fitsStepSize(valid)).toBe(true);
        }

        expect(stepPointThree.fitsStepSize(0.1)).toBe(false);
        expect(stepPointThree.fitsStepSize(0.4)).toBe(false);

        for (const valid of [0, 0.5, 1, 1.5]) {
            expect(stepPointFive.fitsStepSize(valid)).toBe(true);
        }

        expect(stepPointFive.fitsStepSize(0.25)).toBe(false);

        for (const valid of [0, 0.25, 0.5, 0.75, 1]) {
            expect(stepQuarter.fitsStepSize(valid)).toBe(true);
        }

        expect(stepQuarter.fitsStepSize(0.3)).toBe(false);
    });

    test('fitsStepSize supports scientific notation steps and values', () => {
        const step1e4   = createField({minValue: 0,     maxValue: 1, stepSize: 1e-4});
        const step1e7   = createField({minValue: 0,     maxValue: 1, stepSize: 1e-7});
        const step1e310 = createField({minValue: 0,     maxValue: 1, stepSize: 1e-310});
        const tinyMin   = createField({minValue: 1e-17, maxValue: 1, stepSize: 0.1});

        expect(step1e4.fitsStepSize(0)).toBe(true);
        expect(step1e4.fitsStepSize(0.0001)).toBe(true);
        expect(step1e4.fitsStepSize(0.0003)).toBe(true);
        expect(step1e4.fitsStepSize(1e-4)).toBe(true);
        expect(step1e4.fitsStepSize(0.00015)).toBe(false);

        expect(step1e7.fitsStepSize(1e-7)).toBe(true);
        expect(step1e7.fitsStepSize(3e-7)).toBe(true);
        expect(step1e7.fitsStepSize(1.5e-7)).toBe(false);

        expect(step1e310.fitsStepSize(0)).toBe(true);
        expect(step1e310.fitsStepSize(1e-310)).toBe(true);
        expect(step1e310.fitsStepSize(3e-310)).toBe(true);
        expect(step1e310.fitsStepSize(1.5e-310)).toBe(false);

        expect(tinyMin.fitsStepSize(1e-17)).toBe(true);
        expect(tinyMin.fitsStepSize(0.3)).toBe(false);
    });

    test('fitsStepSize aligns steps against non-zero and negative minValue', () => {
        const offsetHalf  = createField({minValue: 1.5, maxValue: 10, stepSize: 0.5});
        const offsetPoint = createField({minValue: 0.1, maxValue: 10, stepSize: 0.2});
        const negMin      = createField({minValue: -0.5, maxValue: 10, stepSize: 0.25});

        expect(offsetHalf.fitsStepSize(1.5)).toBe(true);
        expect(offsetHalf.fitsStepSize(2)).toBe(true);
        expect(offsetHalf.fitsStepSize(2.5)).toBe(true);
        expect(offsetHalf.fitsStepSize(1.75)).toBe(false);

        expect(offsetPoint.fitsStepSize(0.1)).toBe(true);
        expect(offsetPoint.fitsStepSize(0.3)).toBe(true);
        expect(offsetPoint.fitsStepSize(0.5)).toBe(true);
        expect(offsetPoint.fitsStepSize(0.7)).toBe(true);
        expect(offsetPoint.fitsStepSize(0.2)).toBe(false);
        expect(offsetPoint.fitsStepSize(0.4)).toBe(false);

        expect(negMin.fitsStepSize(-0.5)).toBe(true);
        expect(negMin.fitsStepSize(-0.25)).toBe(true);
        expect(negMin.fitsStepSize(0)).toBe(true);
        expect(negMin.fitsStepSize(0.25)).toBe(true);
        expect(negMin.fitsStepSize(-0.4)).toBe(false);
    });

    test('fitsStepSize supports null minValue and negative values', () => {
        const field = createField({minValue: null, maxValue: 10, stepSize: 0.25});

        expect(field.fitsStepSize(-0.5)).toBe(true);
        expect(field.fitsStepSize(-0.25)).toBe(true);
        expect(field.fitsStepSize(0)).toBe(true);
        expect(field.fitsStepSize(0.25)).toBe(true);
        expect(field.fitsStepSize(-0.3)).toBe(false);
        expect(field.fitsStepSize(0.1)).toBe(false);
    });

    test('fitsStepSize returns false for non-finite or non-numeric values and invalid stepSize', () => {
        const field = createField({minValue: 0, maxValue: 10, stepSize: 0.1});

        expect(field.fitsStepSize(Number.NaN)).toBe(false);
        expect(field.fitsStepSize(Number.POSITIVE_INFINITY)).toBe(false);
        expect(field.fitsStepSize(Number.NEGATIVE_INFINITY)).toBe(false);
        expect(field.fitsStepSize('0.1')).toBe(false);

        field._stepSize = 0;
        expect(field.fitsStepSize(0.1)).toBe(false);

        field._stepSize = -0.1;
        expect(field.fitsStepSize(0.1)).toBe(false);
    });

    test('isValid and validate reflect fitsStepSize accurately', () => {
        const field = createField({
            clean   : false,
            maxValue: 10,
            minValue: 0,
            stepSize: 0.2,
            value   : 0.6
        });

        expect(field.isValid()).toBe(true);
        expect(field.validate(false)).toBe(true);
        expect(field.error).toBe(null);

        field.value = 0.3;
        expect(field.isValid()).toBe(false);
        expect(field.validate(false)).toBe(false);
        expect(field.error).toBe('step-size violation: 0.3 / 0.2');
    });

    test('afterSetStepSize keeps a valid decimal value at maxValue untouched (#24755)', () => {
        const field = createField({minValue: 0, maxValue: 0.6, stepSize: 0.2, value: 0.6});

        field.stepSize = 0.1;

        expect(field.value).toBe(0.6);

        field.destroy()
    });

    test('afterSetStepSize snaps onto inclusive minValue and maxValue bounds (#24755)', () => {
        const toMax  = createField({minValue: 0, maxValue: 10, stepSize: 1, value: 8}),
              toMin  = createField({minValue: 0, maxValue: 10, stepSize: 1, value: 2}),
              inside = createField({minValue: 0, maxValue: 5, stepSize: 1, value: 2});

        toMax.stepSize = 5;
        expect(toMax.value).toBe(10);

        toMin.stepSize = 5;
        expect(toMin.value).toBe(0);

        inside.stepSize = 5;
        expect(inside.value).toBe(0);

        toMax.destroy();
        toMin.destroy();
        inside.destroy()
    });

    test('afterSetStepSize snaps with null bounds and negative values (#24755)', () => {
        const unbounded  = createField({minValue: null, maxValue: null, stepSize: 1, value: 5}),
              negative   = createField({minValue: null, maxValue: null, stepSize: 1, value: -3}),
              negativeUp = createField({minValue: null, maxValue: null, stepSize: 1, value: -4});

        unbounded.stepSize = 3;
        expect(unbounded.value).toBe(6);

        negative.stepSize = 2;
        expect(negative.value).toBe(-2); // equidistant candidates snap up

        negativeUp.stepSize = 3;
        expect(negativeUp.value).toBe(-3);

        unbounded.destroy();
        negative.destroy();
        negativeUp.destroy()
    });

    test('afterSetStepSize ignores a non-positive or non-finite stepSize (#24755)', () => {
        const field = createField({minValue: 0, maxValue: 10, stepSize: 1, value: 4});

        field.stepSize = 0;
        expect(field.value).toBe(4);

        field.stepSize = -0.5;
        expect(field.value).toBe(4);

        field.stepSize = Number.NaN;
        expect(field.value).toBe(4);

        field.destroy()
    });

    test('afterSetStepSize snaps decimals to the nearest exact grid value (#24755)', () => {
        const field = createField({minValue: 0, stepSize: 0.2, value: 0.4});

        expect(field.value).toBe(0.4); // the construct-time snap keeps an on-grid value

        field.value    = 0.5;
        field.stepSize = 0.3;
        expect(field.value).toBe(0.6);
        expect(field.fitsStepSize(field.value)).toBe(true);

        field.destroy()
    });

    test('afterSetStepSize respects both bounds, the grid base and the sign (#24755)', () => {
        for (const [config, stepSize, expected] of [
            [{minValue: 0,    maxValue: 9,    value: 9},  2,  8],  // 10 is as close, but above maxValue
            [{minValue: 0,    maxValue: 10,   value: -4}, 5,  0],  // -5 is closer, but below minValue
            [{minValue: 1,    maxValue: 20,   value: 4},  5,  6],  // the grid starts at minValue: 1, 6, 11
            [{minValue: null, maxValue: null, value: -4}, 5, -5],
            [{minValue: null, maxValue: null, value: 4}, -3,  4]   // no grid, so nothing to snap to
        ]) {
            const field = createField({stepSize: 1, ...config});

            field.stepSize = stepSize;
            expect(field.value, JSON.stringify({...config, stepSize})).toBe(expected);

            field.destroy()
        }
    });

    // Throws once the spin keeps asking, so a spin that never settles fails the test instead of hanging the worker.
    const guardedValues = values => {
        let calls = 0;

        values.includes = function(value) {
            if (++calls > 50) {
                throw new Error('excludedValues lookup did not settle')
            }

            return Array.prototype.includes.call(this, value)
        };

        return values
    };

    test('spin buttons skip excluded values between the bounds', () => {
        const field = createField({maxValue: 60, minValue: 15, stepSize: 15, value: 30});

        field.excludedValues = guardedValues([45]);

        field.onSpinButtonUpClick();
        expect(field.value).toBe(60);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(30);
    });

    test('spin buttons keep the value when the next allowed value would be an excluded bound', () => {
        const field = createField({maxValue: 60, minValue: 15, stepSize: 15, value: 45});

        field.excludedValues = guardedValues([60]);

        field.onSpinButtonUpClick();
        expect(field.value).toBe(45);

        field.value          = 30;
        field.excludedValues = guardedValues([15]);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(30);
    });

    test('spin buttons clamp at both bounds when wrapValue is false', () => {
        const field = createField({maxValue: 18, minValue: 1, value: 18, wrapValue: false});

        field.onSpinButtonUpClick();
        expect(field.value).toBe(18);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(17);

        field.value = 1;
        field.onSpinButtonDownClick();
        expect(field.value).toBe(1);

        field.onSpinButtonUpClick();
        expect(field.value).toBe(2);
    });

    test('clamped spin buttons land on the bound when a step would exceed it', () => {
        const field = createField({maxValue: 10, stepSize: 2, wrapValue: false});

        field.value = 9;
        field.onSpinButtonUpClick();
        expect(field.value).toBe(10);

        field.value = 1;
        field.onSpinButtonDownClick();
        expect(field.value).toBe(0);
    });

    test('clamped spin buttons skip excluded values without crossing an excluded bound', () => {
        const field = createField({maxValue: 18, minValue: 1, value: 16, wrapValue: false});

        field.excludedValues = guardedValues([17]);
        field.onSpinButtonUpClick();
        expect(field.value).toBe(18);

        field.excludedValues = guardedValues([17, 18]);
        field.onSpinButtonUpClick();
        expect(field.value).toBe(18);

        field.value = 16;
        field.onSpinButtonUpClick();
        expect(field.value).toBe(16);

        field.set({excludedValues: guardedValues([2]), value: 3});
        field.onSpinButtonDownClick();
        expect(field.value).toBe(1);

        field.excludedValues = guardedValues([1, 2]);
        field.onSpinButtonDownClick();
        expect(field.value).toBe(1);

        field.value = 3;
        field.onSpinButtonDownClick();
        expect(field.value).toBe(3);
    });

    test('clamped spin buttons can set an empty field and do not impose a missing bound', () => {
        const field = createField({maxValue: 18, minValue: 1, value: null, wrapValue: false});

        field.onSpinButtonUpClick();
        expect(field.value).toBe(1);

        field.value = null;
        field.onSpinButtonDownClick();
        expect(field.value).toBe(18);

        field.set({maxValue: null, value: 18});
        field.onSpinButtonUpClick();
        expect(field.value).toBe(19);

        field.set({minValue: null, value: 0});
        field.onSpinButtonDownClick();
        expect(field.value).toBe(-1);
    });

    test('clamped spin buttons skip excluded values with decimal steps', () => {
        const field = createField({excludedValues: [0.3], maxValue: 0.5, stepSize: 0.1, value: 0.2, wrapValue: false});

        field.onSpinButtonUpClick();
        expect(field.value).toBe(0.4);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(0.2);
    });

    test('wrapValue defaults to true and updates spin behavior and serialization', () => {
        const field = createField({maxValue: 18, minValue: 1, value: 18});

        expect(field.toJSON()).toHaveProperty('wrapValue', true);

        field.wrapValue = false;
        expect(field.toJSON()).toHaveProperty('wrapValue', false);
        field.onSpinButtonUpClick();
        expect(field.value).toBe(18);

        field.wrapValue = true;
        field.onSpinButtonUpClick();
        expect(field.value).toBe(1);
    });

    test('largestGridValue returns the largest on-grid value not above maxValue', () => {
        const field     = createField({maxValue: 10, minValue: 0, stepSize: 3});
        const decimal   = createField({maxValue: 1, minValue: 0, stepSize: 0.3});
        const fine      = createField({maxValue: 3.50001, minValue: 0, stepSize: 1});
        const negative  = createField({maxValue: -0.5, minValue: -2, stepSize: 0.4});
        const onGrid    = createField({maxValue: 10, minValue: 0, stepSize: 2});
        const anchored  = createField({maxValue: 18, minValue: 1, stepSize: 5});
        const unbounded = createField({maxValue: null, minValue: 0, stepSize: 3});

        expect(field.largestGridValue()).toBe(9);
        expect(decimal.largestGridValue()).toBe(0.9);
        expect(fine.largestGridValue()).toBe(3);
        expect(negative.largestGridValue()).toBe(-0.8);
        expect(onGrid.largestGridValue()).toBe(10);
        expect(anchored.largestGridValue()).toBe(16);
        expect(unbounded.largestGridValue()).toBe(null);
    });

    test('spin buttons wrap down to the largest on-grid value below maxValue', () => {
        const field = createField({maxValue: 10, minValue: 0, stepSize: 3, value: 0});

        field.onSpinButtonDownClick();
        expect(field.value).toBe(9);
        expect(field.validate(false)).toBe(true);

        field.onSpinButtonDownClick();
        expect(field.value).toBe(6);

        const decimal = createField({maxValue: 1, minValue: 0, stepSize: 0.3, value: 0});

        decimal.onSpinButtonDownClick();
        expect(decimal.value).toBe(0.9);
        expect(decimal.validate(false)).toBe(true);

        const fine = createField({maxValue: 3.50001, minValue: 0, stepSize: 1, value: 0});

        fine.onSpinButtonDownClick();
        expect(fine.value).toBe(3);
        expect(fine.validate(false)).toBe(true);
    });

    test('clamped spin buttons stop at the largest on-grid value below maxValue', () => {
        const field = createField({maxValue: 10, minValue: 0, stepSize: 3, value: 9, wrapValue: false});

        field.onSpinButtonUpClick();
        expect(field.value).toBe(9);
        expect(field.validate(false)).toBe(true);

        field.value = 6;
        field.onSpinButtonUpClick();
        expect(field.value).toBe(9);
    });

    test('spin buttons on an empty field start at the largest on-grid value when stepping down', () => {
        const wrap    = createField({maxValue: 18, minValue: 1, stepSize: 5, value: null});
        const clamped = createField({maxValue: 18, minValue: 1, stepSize: 5, value: null, wrapValue: false});

        wrap.onSpinButtonDownClick();
        expect(wrap.value).toBe(16);
        expect(wrap.validate(false)).toBe(true);

        clamped.onSpinButtonDownClick();
        expect(clamped.value).toBe(16);
        expect(clamped.validate(false)).toBe(true);
    });

    test('spin buttons skip an excluded largest on-grid value without hanging or settling off-grid', () => {
        const field = createField({maxValue: 10, minValue: 0, stepSize: 3, value: 0});

        field.excludedValues = guardedValues([9]);
        field.onSpinButtonDownClick();
        expect(field.value).toBe(6);

        const clamped = createField({maxValue: 10, minValue: 0, stepSize: 3, value: 6, wrapValue: false});

        clamped.excludedValues = guardedValues([9]);
        clamped.onSpinButtonUpClick();
        expect(clamped.value).toBe(6);

        const wrapUp = createField({maxValue: 10, minValue: 0, stepSize: 3, value: 6});

        wrapUp.excludedValues = guardedValues([9]);
        wrapUp.onSpinButtonUpClick();
        expect(wrapUp.value).toBe(6);
        expect(wrapUp.validate(false)).toBe(true);
    });

    test.describe('useLocalizedFormat', () => {
        test('defaults to false and leaves native number input untouched', () => {
            const field = createField({minValue: 0, maxValue: 10, stepSize: 0.1, value: 2.9});

            expect(field.useLocalizedFormat).toBe(false);
            expect(field.inputType).toBe('number');
            expect(field.getInputEl().type).toBe('number');
            expect(field.getInputEl().inputmode).toBeUndefined();
            expect(field.getInputEl().value).toBe(2.9);
        });

        test('formats values in explicit de and en locales independent of machine region', () => {
            const deField = createField({
                locale            : 'de',
                maxValue          : 10000,
                minValue          : -100,
                stepSize          : 0.1,
                useLocalizedFormat: true,
                value             : 2.9
            });
            const enField = createField({
                locale            : 'en',
                maxValue          : 10000,
                minValue          : -100,
                stepSize          : 0.1,
                useLocalizedFormat: true,
                value             : 2.9
            });
            const defaultStepDe = createField({
                locale            : 'de',
                useLocalizedFormat: true,
                value             : 2.9
            });

            expect(deField.inputType).toBe('text');
            expect(deField.getInputEl().type).toBe('text');
            expect(deField.getInputEl().inputmode).toBe('decimal');
            expect(deField.value).toBe(2.9);
            expect(deField.getInputEl().value).toBe('2,9');

            expect(enField.value).toBe(2.9);
            expect(enField.getInputEl().value).toBe('2.9');

            // Construction with default stepSize=1 still snaps 2.9 -> 3, while assigning 2.9 formats without rounding away
            expect(defaultStepDe.value).toBe(3);
            expect(defaultStepDe.getInputEl().value).toBe('3');
            defaultStepDe.value = 2.9;
            expect(defaultStepDe.getInputEl().value).toBe('2,9');

            // No grouping separator and preserves sign
            deField.value = 1000;
            expect(deField.getInputEl().value).toBe('1000');

            deField.value = -2.9;
            expect(deField.getInputEl().value).toBe('-2,9');

            enField.value = -2.9;
            expect(enField.getInputEl().value).toBe('-2.9');
        });

        test('inherits locale from owning LocaleProvider and updates live on locale switch', async () => {
            const owner = Neo.create(Container, {
                appName,
                localeProvider: {
                    module: LocaleProvider,
                    locale: 'de'
                },
                items: [{
                    module            : NumberField,
                    maxValue          : 100,
                    minValue          : 0,
                    reference         : 'localized-num',
                    stepSize          : 0.1,
                    useLocalizedFormat: true,
                    value             : 2.9
                }]
            });

            const field = owner.getReference('localized-num');

            await owner.initVnode();
            owner.mounted = true;

            expect(field.getInputEl().value).toBe('2,9');

            owner.localeProvider.locale = 'en';
            expect(field.getInputEl().value).toBe('2.9');

            owner.localeProvider.locale = 'de-DE';
            expect(field.getInputEl().value).toBe('2,9');

            owner.destroy();
        });

        test('falls back to Neo.config.locale when neither field.locale nor LocaleProvider is set', () => {
            const originalLocale = Neo.config.locale;

            try {
                Neo.config.locale = 'de';
                const deField = createField({stepSize: 0.1, useLocalizedFormat: true, value: 2.9});
                expect(deField.getInputEl().value).toBe('2,9');

                Neo.config.locale = 'en';
                const enField = createField({stepSize: 0.1, useLocalizedFormat: true, value: 2.9});
                expect(enField.getInputEl().value).toBe('2.9');
            } finally {
                Neo.config.locale = originalLocale;
            }
        });

        test('parses both comma and dot decimal signs and rejects invalid input without NaN', async () => {
            const field = createField({
                locale            : 'de',
                maxValue          : 100,
                minValue          : -100,
                stepSize          : 0.1,
                useLocalizedFormat: true,
                value             : null
            });

            await field.initVnode();
            field.mounted       = true;
            field.containsFocus = true;

            // Typing invalid text into an empty field marks it invalid and never stores NaN
            field.onInputValueChange({value: 'abc'});
            expect(field.value).toBe(null);
            expect(globalThis.Number.isNaN(field.value)).toBe(false);
            expect(field.isValid()).toBe(false);
            expect(field.error).toBe(field.errorTextInvalidNumber);
            expect(field.cls).toContain('neo-invalid');
            expect(field.getInputEl().value).toBe('abc');

            // Typing comma decimal parses to 2.9 and clears invalid state
            field.onInputValueChange({value: '2,9'});
            expect(field.value).toBe(2.9);
            expect(field.isValid()).toBe(true);
            expect(field.error).toBe(null);

            // Typing dot decimal also parses to 2.9
            field.onInputValueChange({value: '2.9'});
            expect(field.value).toBe(2.9);
            expect(field.isValid()).toBe(true);
            expect(field.getInputEl().value).toBe('2.9');

            // Blurring reformats dot spelling to the field's de locale
            field.containsFocus = false;
            field.onFocusLeave({oldPath: []});
            expect(field.value).toBe(2.9);
            expect(field.getInputEl().value).toBe('2,9');

            // Re-focusing and typing invalid text clears stored number (never stale 2.9, never NaN)
            field.containsFocus = true;
            field.onInputValueChange({value: 'abc'});
            expect(field.value).toBe(null);
            expect(globalThis.Number.isNaN(field.value)).toBe(false);
            expect(field.isValid()).toBe(false);
            expect(field.error).toBe(field.errorTextInvalidNumber);

            // Blurring preserves invalid text and invalid status
            field.containsFocus = false;
            field.onFocusLeave({oldPath: []});
            expect(field.value).toBe(null);
            expect(field.isValid()).toBe(false);
            expect(field.getInputEl().value).toBe('abc');

            // Programmatic invalid values never store NaN
            field.value = 'not-a-number';
            expect(field.value).toBe(null);
            field.value = globalThis.Number.NaN;
            expect(field.value).toBe(null);

            // Reset clears invalid raw spelling and error
            field.containsFocus = true;
            field.onInputValueChange({value: 'abc'});
            field.reset(null);
            expect(field.value).toBe(null);
            expect(field.getInputEl().value).toBe(null);
            expect(field.isValid()).toBe(true);
        });

        test('preserves partial spellings (2,, 2., -) while focused and resolves cleanly on continuation or blur', async () => {
            const field = createField({
                locale            : 'de',
                maxValue          : 100,
                minValue          : -100,
                stepSize          : 0.1,
                useLocalizedFormat: true,
                value             : null
            });

            await field.initVnode();
            field.mounted       = true;
            field.containsFocus = true;

            // Sequence: '2' -> '2,' -> '2,9'
            field.onInputValueChange({value: '2'});
            expect(field.value).toBe(2);
            expect(field.getInputEl().value).toBe('2');

            field.onInputValueChange({value: '2,'});
            expect(field.getInputEl().value).toBe('2,');
            expect(globalThis.Number.isNaN(field.value)).toBe(false);
            expect(field.value).toBe(null);
            expect(field.cls).not.toContain('neo-invalid');

            field.onInputValueChange({value: '2,9'});
            expect(field.value).toBe(2.9);
            expect(field.getInputEl().value).toBe('2,9');
            expect(field.isValid()).toBe(true);

            // Partial dot spelling '2.' survives while focused
            field.onInputValueChange({value: '2.'});
            expect(field.getInputEl().value).toBe('2.');
            expect(globalThis.Number.isNaN(field.value)).toBe(false);
            expect(field.cls).not.toContain('neo-invalid');

            field.onInputValueChange({value: '2.9'});
            expect(field.value).toBe(2.9);
            expect(field.getInputEl().value).toBe('2.9');

            // Partial minus spelling '-' survives while focused
            field.onInputValueChange({value: '-'});
            expect(field.getInputEl().value).toBe('-');
            expect(globalThis.Number.isNaN(field.value)).toBe(false);
            expect(field.value).toBe(null);
            expect(field.cls).not.toContain('neo-invalid');

            field.onInputValueChange({value: '-2,9'});
            expect(field.value).toBe(-2.9);
            expect(field.getInputEl().value).toBe('-2,9');
            expect(field.isValid()).toBe(true);

            // Leaving an unfinished partial spelling on blur marks invalid
            field.onInputValueChange({value: '-'});
            field.containsFocus = false;
            field.onFocusLeave({oldPath: []});
            expect(field.value).toBe(null);
            expect(field.isValid()).toBe(false);
            expect(field.error).toBe(field.errorTextInvalidNumber);
            expect(field.getInputEl().value).toBe('-');
        });

        test('preserves minValue, maxValue, stepSize, excludedValues, and spin trigger behavior', async () => {
            const field = createField({
                clean             : false,
                locale            : 'de',
                maxValue          : 1,
                minValue          : 0,
                stepSize          : 0.2,
                useLocalizedFormat: true,
                value             : 0.6
            });

            await field.initVnode();
            field.mounted       = true;
            field.containsFocus = true;

            expect(field.isValid()).toBe(true);
            expect(field.getInputEl().value).toBe('0,6');

            // Spin up while focused formats in de locale and wraps past maxValue
            field.onSpinButtonUpClick();
            expect(field.value).toBe(0.8);
            expect(field.getInputEl().value).toBe('0,8');

            field.onSpinButtonUpClick();
            expect(field.value).toBe(1);
            expect(field.getInputEl().value).toBe('1');

            field.onSpinButtonUpClick();
            expect(field.value).toBe(0);
            expect(field.getInputEl().value).toBe('0');

            // Spin down wraps below minValue
            field.onSpinButtonDownClick();
            expect(field.value).toBe(1);
            expect(field.getInputEl().value).toBe('1');

            // Off-step, maxValue, and minValue validation
            field.onInputValueChange({value: '0,3'});
            expect(field.value).toBe(0.3);
            expect(field.isValid()).toBe(false);
            expect(field.error).toBe('step-size violation: 0.3 / 0.2');

            field.onInputValueChange({value: '1,4'});
            expect(field.value).toBe(1.4);
            expect(field.isValid()).toBe(false);
            expect(field.error).toBe('Max value violation: 1.4 / 1');

            // Blur clamps back to maxValue and renders formatted value
            field.containsFocus = false;
            field.onFocusLeave({oldPath: []});
            expect(field.value).toBe(1);
            expect(field.getInputEl().value).toBe('1');
            expect(field.isValid()).toBe(true);

            // Excluded values on spin still work identically
            field.set({excludedValues: [0.8], value: 0.6});
            field.onSpinButtonUpClick();
            expect(field.value).toBe(1);
        });

        test('explicit validate(false) and Form.Container#validate() reject focused partial localized input while keeping edit spelling', async () => {
            const form = Neo.create(FormContainer, {
                appName,
                items: [{
                    module            : NumberField,
                    locale            : 'de',
                    maxValue          : 10,
                    minValue          : 0,
                    reference         : 'pressure',
                    required          : true,
                    stepSize          : 0.1,
                    useLocalizedFormat: true,
                    value             : null
                }]
            });

            const field = form.getReference('pressure');

            await form.initVnode();
            form.mounted        = true;
            field.containsFocus = true;

            // Partial spelling keeps edit text and stays visually quiet mid-keystroke,
            // yet silent validate(), explicit validate(false), and form.validate() all reject it
            field.onInputValueChange({value: '2,'});
            expect(field.value).toBeNull();
            expect(field.isValid()).toBe(false);
            expect(field.error).toBeNull();
            expect(field.validate()).toBe(false);
            expect(field.error).toBeNull();
            expect(field.getInputEl().value).toBe('2,');
            expect(field.validate(false)).toBe(false);
            expect(await form.validate()).toBe(false);
            expect(field.getInputEl().value).toBe('2,');
            expect(field.error).toBe(field.errorTextInvalidNumber);

            // Green control: completing '2,9' passes explicit validation and form.validate()
            field.onInputValueChange({value: '2,9'});
            expect(field.value).toBe(2.9);
            expect(field.isValid()).toBe(true);
            expect(field.validate(false)).toBe(true);
            expect(await form.validate()).toBe(true);

            // Red control: invalid text 'abc' fails explicit validation and form.validate()
            field.onInputValueChange({value: 'abc'});
            expect(field.value).toBeNull();
            expect(field.isValid()).toBe(false);
            expect(field.validate(false)).toBe(false);
            expect(await form.validate()).toBe(false);

            form.destroy();
        });

        test('preserves numeric magnitude in localized render and parse for sub-1e-20 stepSize values', async () => {
            const deField = createField({
                locale            : 'de',
                maxValue          : 1,
                minValue          : 0,
                stepSize          : 1e-21,
                useLocalizedFormat: true,
                value             : 1e-21
            });

            await deField.initVnode();
            deField.mounted = true;

            expect(deField.stepSizeDigits).toBe(21);
            expect(deField.fitsStepSize(1e-21)).toBe(true);
            expect(deField.isValid()).toBe(true);

            const rendered = deField.getInputEl().value;
            expect(rendered).toBe('1E-21');
            expect(deField.parseLocalizedInput(rendered)).toEqual({state: 'valid', value: 1e-21});

            // Localized decimal separator preserved in scientific notation and round-trips cleanly
            const renderedFrac = deField.inputValueRenderer(2.5e-21);
            expect(renderedFrac).toBe('2,5E-21');
            expect(deField.parseLocalizedInput(renderedFrac)).toEqual({state: 'valid', value: 2.5e-21});

            // Blur preserves tiny non-zero value without parseInt mangling
            deField.onFocusLeave({oldPath: []});
            expect(deField.value).toBe(1e-21);
            expect(deField.getInputEl().value).toBe('1E-21');

            // Normal-scale values under tiny stepSize still render as clean decimal
            deField.value = 0.5;
            expect(deField.getInputEl().value).toBe('0,5');
            expect(deField.parseLocalizedInput('0,5')).toEqual({state: 'valid', value: 0.5});

            // Partial scientific typing stays visually calm mid-keystroke and resolves cleanly for a step-aligned value
            deField.containsFocus = true;
            deField.onInputValueChange({value: '2,5E-'});
            expect(deField.localizedInputState).toBe('partial');
            expect(deField.getInputEl().value).toBe('2,5E-');
            deField.onInputValueChange({value: '2,5E-20'});
            expect(deField.localizedInputState).toBe('valid');
            expect(deField.value).toBe(2.5e-20);
            expect(deField.fitsStepSize(deField.value)).toBe(true);
            expect(deField.isValid()).toBe(true);
            deField.containsFocus = false;
            deField.onFocusLeave({oldPath: []});
            expect(deField.getInputEl().value).toBe('2,5E-20');

            // Sub-1e-100 stepSize bypasses toFixed's 100-digit RangeError ceiling and preserves round-trip
            const ultraTiny = createField({
                locale            : 'ar-EG',
                maxValue          : 1,
                minValue          : 0,
                stepSize          : 1e-105,
                useLocalizedFormat: true,
                value             : 1e-105
            });

            await ultraTiny.initVnode();
            ultraTiny.mounted = true;

            expect(ultraTiny.stepSizeDigits).toBe(105);
            expect(ultraTiny.value).toBe(1e-105);
            expect(ultraTiny.parseLocalizedInput(ultraTiny.getInputEl().value)).toEqual({state: 'valid', value: 1e-105});

            // Locales whose raw Intl scientific token is ×10^, ·10^, or Cyrillic Е render canonical E with locale decimal and round-trip both ways
            for (const tag of ['sv', 'et', 'lt', 'se', 'uk']) {
                const localeField = createField({
                    locale            : tag,
                    maxValue          : 1,
                    minValue          : 0,
                    stepSize          : 1e-21,
                    useLocalizedFormat: true,
                    value             : 1e-21
                });

                await localeField.initVnode();
                localeField.mounted = true;

                const renderedVal  = localeField.getInputEl().value,
                      renderedFrac = localeField.inputValueRenderer(2.5e-20),
                      rawIntl      = new Intl.NumberFormat(tag, {
                          maximumFractionDigits: 20,
                          notation             : 'scientific',
                          numberingSystem      : 'latn',
                          useGrouping          : false
                      }).format(1e-21);

                expect(renderedVal).toBe('1E-21');
                expect(renderedFrac).toBe('2,5E-20');
                expect(localeField.parseLocalizedInput(renderedVal)).toEqual({state: 'valid', value: 1e-21});
                expect(localeField.parseLocalizedInput(renderedFrac)).toEqual({state: 'valid', value: 2.5e-20});
                expect(localeField.parseLocalizedInput(rawIntl)).toEqual({state: 'valid', value: 1e-21});

                localeField.containsFocus = true;
                localeField.onInputValueChange({value: renderedFrac});
                expect(localeField.localizedInputState).toBe('valid');
                expect(localeField.value).toBe(2.5e-20);
                localeField.containsFocus = false;
                localeField.onFocusLeave({oldPath: []});
                expect(localeField.getInputEl().value).toBe('2,5E-20');
            }
        });

        test('stepSize: null accepts unconstrained finite decimals without rounding or truncating on blur', () => {
            const field = createField({
                maxValue      : null,
                minValue      : null,
                stepSize      : null,
                useSpinButtons: false
            });

            expect(field.getInputEl().step).toBe('any');
            expect(field.fitsStepSize(0.125)).toBe(true);
            expect(field.fitsStepSize(-3.14159265)).toBe(true);
            expect(field.fitsStepSize(Number.NaN)).toBe(false);
            expect(field.fitsStepSize(Number.POSITIVE_INFINITY)).toBe(false);

            field.value = '0.125';
            expect(field.value).toBe(0.125);
            expect(field.isValid()).toBe(true);
            expect(field.validate(false)).toBe(true);

            field.onFocusLeave({oldPath: []});
            expect(field.value).toBe(0.125);
            expect(field.getSubmitValue()).toBe(0.125);
        });

        test('keepInvalidValue: true preserves out-of-range and non-integer typed values on blur for validation', () => {
            const clamped = createField({maxValue: 500, minValue: 10});
            clamped.value = 5000;
            clamped.onFocusLeave({oldPath: []});
            expect(clamped.value).toBe(500);
            expect(clamped.isValid()).toBe(true);

            const keptMax = createField({keepInvalidValue: true, maxValue: 500, minValue: null, stepSize: null});
            keptMax.value = 5000;
            keptMax.onFocusLeave({oldPath: []});
            expect(keptMax.value).toBe(5000);
            expect(keptMax.isValid()).toBe(false);
            expect(keptMax.validate(false)).toBe(false);

            const keptMin = createField({keepInvalidValue: true, maxValue: null, minValue: 10, stepSize: null});
            keptMin.value = 2;
            keptMin.onFocusLeave({oldPath: []});
            expect(keptMin.value).toBe(2);
            expect(keptMin.validate(false)).toBe(false);

            const keptInt = createField({keepInvalidValue: true, maxValue: null, minValue: null, stepSize: 1});
            keptInt.value = 12.5;
            keptInt.onFocusLeave({oldPath: []});
            expect(keptInt.value).toBe(12.5);
            expect(keptInt.validate(false)).toBe(false);

            const keptStep = createField({keepInvalidValue: true, maxValue: null, minValue: null, stepSize: 0.01});
            keptStep.value = 0.125;
            keptStep.onFocusLeave({oldPath: []});
            expect(keptStep.value).toBe(0.125);
            expect(keptStep.validate(false)).toBe(false);
        });
    });
});
