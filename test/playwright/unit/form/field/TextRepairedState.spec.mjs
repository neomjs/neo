import {setup} from '../../../setup.mjs';

const appName = 'TextFieldRepairedStateTest';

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

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import TextField      from '../../../../../src/form/field/Text.mjs';

/**
 * @summary A text field remembers an error it showed and lost: `neo-repaired` marks a field that was broken and is
 * mended, until a new error replaces it or `reset()` drops it.
 *
 * The mark is a visual memory only. It changes no text, attribute or behaviour, so nothing a reader needs depends on
 * seeing it. Typing into a field ends its clean state, so clearing a required field shows its error.
 */
test.describe('Neo.form.field.Text repaired state', () => {
    let fields = [];

    /**
     * @param {Object} config
     * @returns {Promise<Neo.form.field.Text>}
     */
    async function createField(config) {
        const field = Neo.create(TextField, {appName, labelText: 'Variety', ...config});

        await field.initVnode();
        field.mounted = true;
        fields.push(field);

        return field
    }

    /**
     * Clears a mounted required field by input, which shows its error.
     * @param {Neo.form.field.Text} field
     */
    function breakField(field) {
        field.onInputValueChange({value: ''});
        expect(field.cls).toContain('neo-invalid')
    }

    test.afterEach(() => {
        fields.forEach(field => field.destroy());
        fields = []
    });

    test('a field whose edits never showed an error is never repaired', async () => {
        const field = await createField({required: true});

        field.onInputValueChange({value: 'Maple'});
        field.onInputValueChange({value: 'Oak'});

        expect(field.cls).not.toContain('neo-invalid');
        expect(field.cls).not.toContain('neo-repaired')
    });

    test('an error cleared before the field mounted leaves no mark', async () => {
        const field = await createField({clean: false, required: true});

        expect(field.cls).not.toContain('neo-repaired')
    });

    test('a shown error that clears leaves the field repaired', async () => {
        const field = await createField({required: true, value: 'Maple'});

        breakField(field);
        field.onInputValueChange({value: 'Oak'});

        expect(field.cls).toContain('neo-repaired');
        expect(field.cls).not.toContain('neo-invalid')
    });

    test('a new error replaces the mark, and the next fix restores it', async () => {
        const field = await createField({required: true, value: 'Maple'});

        breakField(field);
        field.onInputValueChange({value: 'Oak'});
        breakField(field);

        expect(field.cls).not.toContain('neo-repaired');

        field.onInputValueChange({value: 'Fir'});

        expect(field.cls).toContain('neo-repaired');
        expect(field.cls).not.toContain('neo-invalid')
    });

    test('a value set in code repairs a shown error too', async () => {
        const field = await createField({required: true, value: 'Maple'});

        breakField(field);
        field.value = 'Fir';

        expect(field.cls).toContain('neo-repaired')
    });

    test('a withdrawn external error leaves the field repaired', async () => {
        const field = await createField({value: 'Maple'});

        field.error = 'This variety is already listed';
        expect(field.cls).toContain('neo-invalid');

        field.error = null;
        expect(field.cls).toContain('neo-repaired');
        expect(field.cls).not.toContain('neo-invalid')
    });

    test('reset() drops the mark with the error it clears', async () => {
        const field = await createField({required: true, value: 'Maple'});

        breakField(field);
        field.onInputValueChange({value: 'Oak'});
        expect(field.cls).toContain('neo-repaired');

        field.reset();

        expect(field.cls).not.toContain('neo-repaired');
        expect(field.cls).not.toContain('neo-invalid')
    });

    test('reset() to a valid value on a field that always shows errors is no repair either', async () => {
        const field = await createField({clean: false, required: true, value: 'Maple'});

        breakField(field);
        field.reset('Oak');

        expect(field.value).toBe('Oak');
        expect(field.cls).not.toContain('neo-repaired');
        expect(field.cls).not.toContain('neo-invalid')
    });

    test('readOnly and disabled keep the mark', async () => {
        const field = await createField({required: true, value: 'Maple'});

        breakField(field);
        field.onInputValueChange({value: 'Oak'});

        field.readOnly = true;
        expect(field.cls).toContain('neo-repaired');
        field.readOnly = false;

        field.disabled = true;
        expect(field.cls).toContain('neo-repaired');
        field.disabled = false;

        expect(field.cls).toContain('neo-repaired')
    });

    test('the mark is the only difference from a field whose error never showed', async () => {
        const
            repaired = await createField({required: true, value: 'Maple'}),
            pristine = await createField({required: true, value: 'Maple'});

        breakField(repaired);
        repaired.onInputValueChange({value: 'Oak'});
        pristine.onInputValueChange({value: 'Oak'});

        const
            repairedCls = repaired.cls,
            pristineCls = pristine.cls,
            input       = field => JSON.stringify(field.getInputEl()).replaceAll(field.id, 'field');

        expect(repairedCls.filter(name => !pristineCls.includes(name))).toEqual(['neo-repaired']);
        expect(pristineCls.filter(name => !repairedCls.includes(name))).toEqual([]);
        expect(input(repaired)).toBe(input(pristine))
    });
});
