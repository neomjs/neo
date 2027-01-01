import {setup} from '../../../setup.mjs';

const appName = 'InputValueSyncTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false, // Required: Neo.vdom.Helper runs locally, so flights can be held open
        logVdomUpdateCollisions: false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import TextField      from '../../../../../src/form/field/Text.mjs';
import VdomHelper     from '../../../../../src/vdom/Helper.mjs';

/**
 * @summary A text field's input value, when the user types while one of its renders is in the air.
 *
 * `onInputValueChange()` writes what the DOM reports into the input's vnode, so the next diff has no value to send:
 * the DOM already holds it. A render collected before that report lands afterwards and brings the vnode it was
 * diffed against. The arms hold a render open between two reports and read the `value` deltas every render sends,
 * because a value delta is a write over whatever the user typed in the meantime.
 *
 * The second group is the same write from another producer: `value` is trimmed, the DOM is not. A space typed at
 * either end is in the DOM and in the vnode, and a vdom holding the trimmed spelling makes every render write it back.
 */
test.describe('Neo.form.field.Text input value sync across a render in the air', () => {
    let counter = 0,
        field;

    const originalUpdateBatch = VdomHelper.updateBatch;

    /**
     * Records the deltas of every render, holding each one open until its release is called when `hold` is true.
     * @param {Boolean} hold
     * @returns {{batches: Object[][], inFlight: Function[]}}
     */
    function recordRenders(hold) {
        const batches  = [],
              inFlight = [];

        VdomHelper.updateBatch = (...args) => {
            const result = originalUpdateBatch.apply(VdomHelper, args);

            batches.push(result.deltas);

            return hold ? new Promise(resolve => inFlight.push(() => resolve(result))) : result
        };

        return {batches, inFlight}
    }

    /**
     * @param {Object[][]} batches
     * @returns {String[]} every value a render wrote into the field's input, in render order
     */
    function valueWrites(batches) {
        const inputId = field.getInputElId();

        return batches.flat().filter(delta => delta.id === inputId && Object.hasOwn(delta.attributes || {}, 'value'))
            .map(delta => delta.attributes.value)
    }

    test.beforeEach(async () => {
        field = Neo.create(TextField, {appName, id: `input-sync-field-${Date.now()}-${counter++}`, value: 'a'});

        await field.initVnode(true);
        field.mounted = true;

        await field.promiseUpdate()
    });

    test.afterEach(() => {
        VdomHelper.updateBatch = originalUpdateBatch;

        field?.destroy();
        field = null
    });

    test('a render that lands after the user typed again sends no value the DOM already holds', async () => {
        const held = recordRenders(true);

        field.onInputValueChange({value: 'ab'});

        await expect.poll(() => held.inFlight.length, {message: 'the render for "ab" collected its payload'}).toBe(1);

        // The user types again while that render is in the air
        field.onInputValueChange({value: 'abc'});

        const settled = recordRenders(false);

        held.inFlight.shift()();

        await expect.poll(() => settled.batches.length, {message: 'the follow-up render ran'}).toBeGreaterThan(0);
        await field.promiseUpdate();

        expect(valueWrites([...held.batches, ...settled.batches]), 'the DOM held every value before any render wrote it').toEqual([])
    });

    test('a native clear does not send a blank write that can land after refocus and typing', async () => {
        const held = recordRenders(true);

        field.onInputValueChange({value: ''});

        expect(field.value).toBeNull();
        await expect.poll(() => held.inFlight.length).toBeGreaterThan(0);

        field.onInputValueChange({value: 'XX:XX:XX:XX:XX:XX'});
        field.onInputValueChange({value: '00:XX:XX:XX:XX:XX'});

        const settled = recordRenders(false);

        held.inFlight.forEach(release => release());

        await expect.poll(() => settled.batches.length).toBeGreaterThan(0);
        await field.promiseUpdate();

        expect(field.value).toBe('00:XX:XX:XX:XX:XX');
        expect(valueWrites([...held.batches, ...settled.batches])).toEqual([])
    });

    test('CONTROL: a deliberate clear still writes an empty value over nonempty native input', async () => {
        field.onInputValueChange({value: 'ab'});
        await field.promiseUpdate();

        const renders = recordRenders(false);

        field.value = null;
        await field.promiseUpdate();

        expect(field.value).toBeNull();
        expect(valueWrites(renders.batches)).toEqual([null])
    });

    for (const [how, fill] of [
        ['typed',       () => field.onInputValueChange({value: 'ab'})],
        ['set in code', () => {field.value = 'xyz'}]
    ]) {
        test(`a text which was ${how} is emptied in code once, and no later render sends the blank again over new typing`, async () => {
            // The chat composer's field. A clear button would add renders of its own
            field.set({clearable: false, emptyValue: ''});
            fill();
            await field.promiseUpdate();

            const clearing = recordRenders(false);

            field.value = '';
            await field.promiseUpdate();

            expect(valueWrites(clearing.batches)).toEqual(['']);

            const held = recordRenders(true);

            // Any render at all. In an app it's the focus that comes back to the field
            field.addCls('behind-the-clear');
            await expect.poll(() => held.inFlight.length, {message: 'the render behind the clear collected its payload'}).toBe(1);

            field.onInputValueChange({value: 'U'});
            field.onInputValueChange({value: 'Un'});

            const settled = recordRenders(false);

            held.inFlight.shift()();

            await expect.poll(() => settled.batches.length).toBeGreaterThan(0);
            await field.promiseUpdate();

            expect(field.value).toBe('Un');
            expect(valueWrites([...held.batches, ...settled.batches]), 'the DOM held every value before any render wrote it').toEqual([])
        })
    }

    test('CONTROL: a clear which is in the air while the user types empties the input, and the typed text comes back', async () => {
        field.set({clearable: false, emptyValue: ''});
        await field.promiseUpdate();

        const held = recordRenders(true);

        field.value = '';
        await expect.poll(() => held.inFlight.length, {message: 'the clear collected its payload'}).toBe(1);

        field.onInputValueChange({value: 'U'});
        field.onInputValueChange({value: 'Un'});

        const settled = recordRenders(false);

        held.inFlight.shift()();

        await expect.poll(() => settled.batches.length).toBeGreaterThan(0);
        await field.promiseUpdate();

        expect(valueWrites(held.batches)).toEqual(['']);
        expect(valueWrites(settled.batches), 'the DOM shows a blank, so the next render writes what the user typed').toEqual(['Un'])
    });

    test('CONTROL: a custom renderer can replace the native empty spelling', async () => {
        field.inputValueRenderer = value => value ?? 'empty marker';

        const renders = recordRenders(false);

        field.onInputValueChange({value: ''});
        await field.promiseUpdate();

        expect(field.value).toBeNull();
        expect(valueWrites(renders.batches)).toEqual(['empty marker'])
    });

    test('CONTROL: a value set in code while a render is in the air still reaches the DOM', async () => {
        const held = recordRenders(true);

        field.onInputValueChange({value: 'ab'});

        await expect.poll(() => held.inFlight.length).toBe(1);

        field.value = 'xyz';

        const settled = recordRenders(false);

        held.inFlight.shift()();

        await expect.poll(() => settled.batches.length).toBeGreaterThan(0);
        await field.promiseUpdate();

        expect(valueWrites(settled.batches), 'the value set in code is written').toEqual(['xyz'])
    });

    test('CONTROL: when the render in the air writes the value itself, the next render restores what the user typed', async () => {
        const held = recordRenders(true);

        field.value = 'xyz';

        await expect.poll(() => held.inFlight.length, {message: 'the render writing "xyz" collected its payload'}).toBe(1);

        // Typed before that render landed: its delta then replaces the typed value in the DOM
        field.onInputValueChange({value: 'ab'});

        const settled = recordRenders(false);

        held.inFlight.shift()();

        await expect.poll(() => settled.batches.length).toBeGreaterThan(0);
        await field.promiseUpdate();

        expect(valueWrites(held.batches), 'the render in the air wrote its value').toEqual(['xyz']);
        expect(valueWrites(settled.batches), 'so the DOM shows "xyz", and the next render writes the typed value back').toEqual(['ab'])
    });

    for (const [end, typed] of [['trailing', 'ab '], ['leading', ' ab']]) {
        test(`a ${end} space leaves the value trimmed, and no render writes the trimmed spelling over the input`, async () => {
            const renders = recordRenders(false);

            field.onInputValueChange({value: 'ab'});
            await field.promiseUpdate();

            field.onInputValueChange({value: typed});
            expect(field.value, 'the value never holds the space').toBe('ab');

            // Any render at all: the space changed no config, so nothing else would collect one
            await field.promiseUpdate();

            expect(valueWrites(renders.batches), 'the DOM shows what the user typed, and no render says otherwise').toEqual([])
        })
    }

    test('focus leaving the field writes the trimmed value once: the spaces go when the typing is over', async () => {
        field.onInputValueChange({value: 'ab '});
        await field.promiseUpdate();

        const renders = recordRenders(false);

        field.onFocusLeave({oldPath: []});
        await field.promiseUpdate();

        expect(valueWrites(renders.batches)).toEqual(['ab'])
    });

    test('CONTROL: an adjustor that rejects what was typed still gets its value written', async () => {
        field.inputValueAdjustor = value => value.replace(/x/g, '');

        field.onInputValueChange({value: 'ab'});
        await field.promiseUpdate();

        const renders = recordRenders(false);

        // The DOM shows "abx"; the field's value stays "ab", and the next render has to say so
        field.onInputValueChange({value: 'abx'});
        await field.promiseUpdate();

        expect(field.value).toBe('ab');
        expect(valueWrites(renders.batches), 'the rejected character is written out of the input').toEqual(['ab'])
    })
});
