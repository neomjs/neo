/**
 * @file test/playwright/unit/form/field/DateTimePickerLifecycle.spec.mjs
 * @summary Pins that `form.field.Date` and `form.field.Time` destroy the picker content they create eagerly
 * (`dateSelector` / `list`) whether or not the picker was ever opened, and that `form.field.Time` holds
 * cleared or unparseable bounds, a non-positive or sub-second `stepSize` and a missing `'time'` trigger
 * without throwing, and builds the same items for a cleared bound whatever the seconds of the current clock.
 */

import {setup} from '../../../setup.mjs';

const appName = 'DateTimePickerLifecycleTest';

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

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import ComponentManager from '../../../../../src/manager/Component.mjs';
import DateField        from '../../../../../src/form/field/Date.mjs';
import TimeField        from '../../../../../src/form/field/Time.mjs';

// Imported for their side effects, so that this file runs on its own: `initVnode()` needs
// `Neo.vdom.Helper` and the DOM-API vnode creator registered, and `Neo.get` needs the instance manager.
import '../../../../../src/manager/Instance.mjs';
import '../../../../../src/vdom/Helper.mjs';
import '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';

test.describe('Neo.form.field.Date / Neo.form.field.Time picker lifecycle', () => {
    let fields = [];

    /**
     * @param {Neo.form.field.Picker} module
     * @param {Object}                [config={}]
     * @param {Boolean}               [openPicker=false]
     * @returns {Promise<Neo.form.field.Picker>}
     */
    const create = async (module, config={}, openPicker=false) => {
        const field = Neo.create(module, {appName, labelPosition: 'top', ...config});

        fields.push(field);

        await field.initVnode();
        field.mounted = true;

        openPicker && field.getPicker();

        return field
    };

    /**
     * Runs `fn` while `new Date()` returns `now`. A `setSeconds()` call beyond `maxSetSeconds` throws,
     * so a loop whose step cannot advance the clock fails the test instead of hanging the run.
     * @param {Number}   now
     * @param {Function} fn
     * @param {Number}   [maxSetSeconds=Infinity]
     * @returns {Promise<*>}
     */
    const atClock = async (now, fn, maxSetSeconds=Infinity) => {
        const NativeDate = globalThis.Date;

        let calls = 0;

        globalThis.Date = class FixedDate extends NativeDate {
            static now() {
                return now
            }

            constructor(...args) {
                super(...(args.length ? args : [now]))
            }

            setSeconds(...args) {
                if (++calls > maxSetSeconds) {
                    throw new Error(`setSeconds() called more than ${maxSetSeconds} times`)
                }

                return super.setSeconds(...args)
            }
        };

        try {
            return await fn()
        } finally {
            globalThis.Date = NativeDate
        }
    };

    /**
     * @param {Number} now
     * @param {Object} bounds
     * @param {String} cleared
     * @returns {Promise<String[]>}
     */
    const clearedBoundItems = (now, bounds, cleared) => atClock(now, async () => {
        const field = await create(TimeField, {stepSize: 1, ...bounds});

        field[cleared] = null;

        return field.collection.items.map(item => item.value)
    });

    const atZeroSeconds   = new Date(2041, 0, 19, 12, 0, 0, 0).getTime(),
          atNonZeroSecond = new Date(2041, 0, 19, 12, 0, 37, 250).getTime();

    test.afterEach(() => {
        fields.forEach(field => !field.isDestroyed && field.destroy());
        fields = []
    });

    test('Date: destroying a field whose picker was never opened destroys its dateSelector', async () => {
        const field          = await create(DateField),
              {dateSelector} = field,
              {id}           = dateSelector;

        expect(field.picker, 'the picker was never created').toBeFalsy();
        expect(ComponentManager.get(id), 'control: the dateSelector is registered').toBe(dateSelector);

        field.destroy();

        expect(dateSelector.isDestroyed).toBe(true);
        expect(ComponentManager.get(id), 'the dateSelector is unregistered').toBeFalsy();
        expect(field.dateSelector, 'the field holds no reference to it').toBeFalsy()
    });

    test('Date: destroying a field after its picker was created destroys everything once', async () => {
        const field          = await create(DateField, {}, true),
              {dateSelector} = field,
              {picker}       = field;

        expect(picker, 'the picker was created').toBeTruthy();

        expect(() => field.destroy()).not.toThrow();
        expect(picker.isDestroyed).toBe(true);
        expect(dateSelector.isDestroyed).toBe(true);
        expect(ComponentManager.get(dateSelector.id)).toBeFalsy()
    });

    test('Time: destroying a field whose picker was never opened destroys its list and collection', async () => {
        const field              = await create(TimeField),
              {collection, list} = field,
              {id}               = list;

        expect(field.picker, 'the picker was never created').toBeFalsy();
        expect(ComponentManager.get(id), 'control: the list is registered').toBe(list);

        field.destroy();

        expect(list.isDestroyed).toBe(true);
        expect(collection.isDestroyed).toBe(true);
        expect(ComponentManager.get(id), 'the list is unregistered').toBeFalsy();
        expect(field.list, 'the field holds no reference to it').toBeFalsy();
        expect(field.collection, 'the field holds no reference to it').toBeFalsy()
    });

    test('Time: destroying a field after its picker was created destroys everything once', async () => {
        const field              = await create(TimeField, {}, true),
              {collection, list} = field,
              {picker}           = field;

        expect(picker, 'the picker was created').toBeTruthy();

        expect(() => field.destroy()).not.toThrow();
        expect(picker.isDestroyed).toBe(true);
        expect(list.isDestroyed).toBe(true);
        expect(collection.isDestroyed).toBe(true)
    });

    test('Time: a cleared minValue or maxValue falls back to the whole day', async () => {
        const field = await create(TimeField, {minValue: '08:00', maxValue: '16:00'}, true);

        expect(field.collection.count, 'control: 08:00 to 16:00 in 5 minute steps').toBe(97);

        expect(() => { field.minValue = null }, 'clearing minValue').not.toThrow();
        expect(field.collection.count, '00:00 to 16:00').toBe(193);

        expect(() => { field.maxValue = null }, 'clearing maxValue').not.toThrow();
        expect(field.collection.count, '00:00 to 23:59').toBe(288)
    });

    test('Time: an unparseable minValue or maxValue falls back to the whole day', async () => {
        const field = await create(TimeField, {minValue: '08:00', maxValue: '16:00'}, true);

        expect(() => { field.minValue = 'not a time' }, 'invalid minValue').not.toThrow();
        expect(field.minValue).toBeNull();
        expect(field.collection.count, '00:00 to 16:00').toBe(193);

        expect(() => { field.maxValue = 'not a time' }, 'invalid maxValue').not.toThrow();
        expect(field.maxValue).toBeNull();
        expect(field.collection.count, '00:00 to 23:59').toBe(288)
    });

    test('Time: null bounds in the initial config do not throw', async () => {
        let field;

        await expect(create(TimeField, {minValue: null, maxValue: null})
            .then(created => { field = created })).resolves.toBeUndefined();

        expect(field.collection.count).toBe(288)
    });

    test('Time: a non-positive stepSize yields no items instead of an endless loop', async () => {
        const field = await create(TimeField, {stepSize: 0});

        expect(field.collection.count).toBe(0);

        field.stepSize = -60;

        expect(() => { field.minValue = '09:00' }).not.toThrow();
        expect(field.collection.count).toBe(0)
    });

    test('Time: a cleared minValue ignores the seconds of the current clock', async () => {
        const bounds  = {minValue: '00:00:00', maxValue: '00:01:00'},
              control = await clearedBoundItems(atZeroSeconds, bounds, 'minValue');

        expect(control, 'control: 00:00:00 to 00:01:00 in 1 second steps at :00').toHaveLength(61);
        expect(await clearedBoundItems(atNonZeroSecond, bounds, 'minValue'), 'at :37.250').toEqual(control)
    });

    test('Time: a cleared maxValue ignores the seconds of the current clock', async () => {
        const bounds  = {minValue: '23:58:00', maxValue: '23:59:00'},
              control = await clearedBoundItems(atZeroSeconds, bounds, 'maxValue');

        expect(control, 'control: 23:58:00 to 23:59:00 in 1 second steps at :00').toHaveLength(61);
        expect(await clearedBoundItems(atNonZeroSecond, bounds, 'maxValue'), 'at :37.250').toEqual(control)
    });

    test('Time: a stepSize below one second yields no items instead of an endless loop', async () => {
        await atClock(atNonZeroSecond, async () => {
            const field = await create(TimeField, {stepSize: 0.5, minValue: '09:00', maxValue: '09:01'});

            expect(field.collection.count).toBe(0);

            expect(() => { field.minValue = null }, 'clearing minValue').not.toThrow();
            expect(field.collection.count).toBe(0)
        }, 1000)
    });

    test('Time: setting a value without a time trigger does not throw', async () => {
        let field;

        await expect(create(TimeField, {triggers: []})
            .then(created => { field = created })).resolves.toBeUndefined();

        expect(field.getTrigger('time')).toBeFalsy();

        expect(() => { field.value = '09:00' }).not.toThrow();
        expect(field.value).toBe('09:00')
    });

    test('Time: destroying the field also destroys its time trigger clock', async () => {
        const before  = ComponentManager.items.length,
              field   = await create(TimeField),
              {clock} = field.getTrigger('time');

        expect(clock).toBeDefined();
        field.destroy();

        expect(clock.isDestroyed).toBe(true);
        expect(ComponentManager.items.length).toBe(before)
    })
})
