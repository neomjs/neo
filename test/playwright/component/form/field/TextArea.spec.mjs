import {test, expect}      from '@playwright/test';
import {recordValueWrites} from '../../../util/valueWrites.mjs';

let fieldsetId;

async function createFieldsetWithTextArea(page, config={}) {
    const result = await page.evaluate(async (config) => {
        return Neo.worker.App.createNeoInstance({
            importPath: '../form/Fieldset.mjs',
            ntype     : 'fieldset',
            parentId  : 'component-test-viewport',
            title     : 'Details',
            width     : 420,
            items     : [{
                importPath: '../form/field/TextArea.mjs',
                ntype     : 'textarea',
                labelText : 'Notes',
                labelWidth: 80,
                rows      : 5,
                width     : 360,
                ...config
            }]
        });
    }, config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    return result.id;
}

/**
 * A form which is taller than its box, with a growing text area as its last field. No scroll anchoring, as in the Engine's own lists and grids.
 */
async function createFormWithGrowingTextArea(page, config) {
    const result = await page.evaluate(config => Neo.worker.App.createNeoInstance({
        importPath: '../container/Base.mjs',
        ntype     : 'container',
        parentId  : 'component-test-viewport',
        flex      : 'none',
        layout    : 'base',
        style     : {height: '160px', overflowAnchor: 'none', overflowY: 'auto'},
        items     : [
            {ntype: 'component', style: {height: '400px'}},
            {importPath: '../form/field/TextArea.mjs', ntype: 'textarea', autoGrow: true, labelText: 'Notes', rows: 1, ...config}
        ]
    }), config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    return result.id;
}

test.describe('Neo.form.field.TextArea', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', { state: 'attached' });
        await page.evaluate(async () => Neo.worker.App.loadModule({path: '../form/field/TextArea.mjs'}));
    });

    test.afterEach(async ({page}) => {
        if (fieldsetId) {
            await page.evaluate(async (id) => {
                const result = await Neo.worker.App.destroyNeoInstance(id);

                if (!result.success) {
                    console.error(`Failed to destroy component ${id}:`, result.error);
                }
            }, fieldsetId);
            fieldsetId = null;
        }
    });

    test('Fieldset grows to fit TextArea rows', async ({page}) => {
        fieldsetId = await createFieldsetWithTextArea(page);

        const fieldset = page.locator(`#${fieldsetId}`);
        const textArea = fieldset.locator('.neo-textarea');
        const input    = textArea.locator('textarea.neo-textfield-input');

        await expect(input).toHaveAttribute('rows', '5');

        const sizes = await page.evaluate(id => {
            const fieldset = document.getElementById(id),
                  textArea = fieldset.querySelector('.neo-textarea'),
                  input    = fieldset.querySelector('textarea.neo-textfield-input');

            return {
                fieldsetHeight: fieldset.getBoundingClientRect().height,
                inputHeight   : input.getBoundingClientRect().height,
                textAreaHeight: textArea.getBoundingClientRect().height
            };
        }, fieldsetId);

        expect(sizes.textAreaHeight).toBeGreaterThan(sizes.inputHeight);
        expect(sizes.fieldsetHeight).toBeGreaterThan(sizes.textAreaHeight);
        expect(sizes.textAreaHeight).toBeGreaterThan(60);
    });

    // A render that writes the value back while the user types is harmless only while the App Worker keeps up: once it
    // lags, the write carries an older value than the DOM holds. The wrapped setter sees every programmatic write, and
    // none of the typing. The field's own label is the barrier: a render after the last key has landed when it shows.
    test('typing causes no programmatic write of the value, and a value set in code still arrives', async ({page}) => {
        fieldsetId = await createFieldsetWithTextArea(page, {id: 'textarea-sync-probe'});

        const input = page.locator(`#${fieldsetId} textarea.neo-textfield-input`);

        await input.click();

        const valueWrites = await recordValueWrites(page);

        await page.keyboard.type('two lines\nof notes');

        await page.evaluate(() => Neo.worker.App.setConfigs({id: 'textarea-sync-probe', labelText: 'Rendered'}));
        await expect(page.locator(`#${fieldsetId} .neo-textfield-label`)).toHaveText('Rendered');

        await expect(input).toHaveValue('two lines\nof notes');
        expect(await valueWrites(), 'no render wrote the text area').toEqual([]);

        // CONTROL: the instrument sees a write, and a value set in code is one
        await page.evaluate(() => Neo.worker.App.setConfigs({id: 'textarea-sync-probe', value: 'set in code'}));
        await expect(input).toHaveValue('set in code');
        expect(await valueWrites()).toEqual(['set in code']);
    });

    test('a text area which code emptied gets one write, and none over the typing that follows', async ({page}) => {
        fieldsetId = await createFieldsetWithTextArea(page, {emptyValue: '', id: 'textarea-empty-probe', value: 'sent'});

        const input = page.locator(`#${fieldsetId} textarea.neo-textfield-input`);

        await expect(input).toHaveValue('sent');

        const valueWrites = await recordValueWrites(page);

        await page.evaluate(() => Neo.worker.App.setConfigs({id: 'textarea-empty-probe', value: ''}));
        await expect(input).toHaveValue('');

        // The focus renders the field. The label behind the typing is the barrier, as above
        await input.click();
        await page.keyboard.type('Undo that change.');
        await page.evaluate(() => Neo.worker.App.setConfigs({id: 'textarea-empty-probe', labelText: 'Rendered'}));
        await expect(page.locator(`#${fieldsetId} .neo-textfield-label`)).toHaveText('Rendered');

        await expect(input).toHaveValue('Undo that change.');
        expect(await valueWrites()).toEqual([''])
    });

    for (const labelPosition of ['left', 'top']) {
        test(`typing into a growing text area leaves the scroller around it where it is, label: ${labelPosition}`, async ({page}) => {
            // The minimum height is below one line, because a higher one would hide the fold
            fieldsetId = await createFormWithGrowingTextArea(page, {id: 'textarea-grow-probe', labelPosition, maxHeight: 150, minHeight: 20});

            const scroller = page.locator(`#${fieldsetId}`),
                  field    = page.locator('#textarea-grow-probe'),
                  input    = field.locator('textarea'),
                  tall     = async () => (await field.boundingBox()).height;

            await input.click();

            const end = await scroller.evaluate(node => {
                node.scrollTop = node.scrollHeight;
                return node.scrollTop
            });

            expect(end).toBeGreaterThan(200);

            await page.keyboard.type('one line');
            await expect.poll(() => page.evaluate(() => Neo.worker.App.getConfigs({id: 'textarea-grow-probe', keys: 'value'}))).toBe('one line');
            expect(await scroller.evaluate(node => node.scrollTop)).toBe(end);

            // CONTROL: the field still grows up to its maximum, shrinks with its text, and keeps the minimum height it was given
            const oneLine = await tall();

            await input.fill(Array(12).fill('line').join('\n'));
            await expect.poll(tall).toBe(150);
            await input.fill('one line');
            await expect.poll(tall).toBe(oneLine);
            expect(await field.evaluate(node => node.style.minHeight)).toBe('20px')
        })
    }

    for (const [name, config, minBlockSize] of [
        ['minHeight',                 {minHeight: 120},                                 ['',      '']],
        ['min-block-size',            {style: {minBlockSize: '120px'}},                 ['120px', '']],
        ['min-block-size !important', {style: {'min-block-size': '120px !important'}}, ['120px', 'important']]
    ]) {
        test(`a growing text area below its label is as tall as the minimum it was given, and not taller: ${name}`, async ({page}) => {
            fieldsetId = await createFormWithGrowingTextArea(page, {id: 'textarea-min-probe', labelPosition: 'top', ...config});

            const field = page.locator('#textarea-min-probe');

            await field.locator('textarea').fill('one line');
            await expect.poll(() => page.evaluate(() => Neo.worker.App.getConfigs({id: 'textarea-min-probe', keys: 'value'}))).toBe('one line');
            expect((await field.boundingBox()).height).toBe(120);
            expect(await field.evaluate(({style}) => [style.minBlockSize, style.getPropertyPriority('min-block-size')])).toEqual(minBlockSize)
        })
    }

    test('a Clear button which comes at run time keeps the typed text, empties it, and can go again', async ({page}) => {
        fieldsetId = await createFieldsetWithTextArea(page, {id: 'textarea-clear-probe'});

        const textArea     = page.locator('#textarea-clear-probe'),
              clear        = textArea.locator('.neo-trigger-clear'),
              input        = textArea.locator('textarea'),
              setClearable = clearable => page.evaluate(clearable =>
                  Neo.worker.App.setConfigs({clearable, id: 'textarea-clear-probe'}), clearable);

        await input.click();
        await page.keyboard.type('two lines\nof notes');

        await setClearable(true);
        await expect(clear).toHaveCount(1);
        await expect(input).toHaveValue('two lines\nof notes');

        await textArea.hover();
        await clear.click();
        await expect(input).toHaveValue('');

        await setClearable(false);
        await expect(clear).toHaveCount(0);

        await input.click();
        await page.keyboard.type('again');
        await expect(input).toHaveValue('again');
    });
});
