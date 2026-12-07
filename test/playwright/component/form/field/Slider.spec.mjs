import {test, expect}    from '@playwright/test';
import {themeSheetHrefs} from '../../../util/themeSheets.mjs';

let componentIds = [],
    sequence     = 0;

async function loadSliderFieldStyles(page) {
    await page.evaluate(async hrefs => {
        for (const href of hrefs) {
            if (document.querySelector(`link[href="${href}"]`)) {
                continue
            }

            const link = document.createElement('link');

            link.rel  = 'stylesheet';
            link.href = href;

            await new Promise((resolve, reject) => {
                link.onload  = resolve;
                link.onerror = () => reject(new Error(`stylesheet did not load: ${href}`));
                document.head.appendChild(link)
            })
        }
    }, [
        '/dist/development/css/theme-base/Global.css',
        ...themeSheetHrefs(['neo-theme-neo-light', 'neo-theme-neo-dark'], ['component.Slider', 'form.field.Slider']),
        '/dist/development/css/src/form/Container.css',
        '/dist/development/css/src/component/Slider.css',
        '/dist/development/css/src/form/field/Slider.css'
    ])
}

async function mountSliderForm(page, config={}) {
    const id = `slider-form-${++sequence}`;

    await page.evaluate(async () => {
        await Neo.worker.App.loadModule({path: '../form/Container.mjs'});
        await Neo.worker.App.loadModule({path: '../form/field/Slider.mjs'})
    });

    const result = await page.evaluate(({config, id}) => Neo.worker.App.createNeoInstance({
        importPath: '../form/Container.mjs',
        id,
        ntype     : 'form-container',
        parentId  : 'component-test-viewport',
        style     : {width: '420px'},
        ...config
    }), {config, id});

    if (!result.success) {
        throw new Error(`Form creation failed: ${result.error.message}`)
    }

    componentIds.push(result.id);
    await page.locator(`#${result.id}`).waitFor({state: 'visible'});
    await expect.poll(() => page.evaluate(() => typeof Neo.main.addon?.Gesture?.register)).toBe('function');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    return result.id
}

test.describe('Neo.form.field.Slider browser contract (#23124)', () => {
    let consoleErrors = [],
        pageErrors    = [];

    test.beforeEach(async ({page}) => {
        componentIds  = [];
        consoleErrors = [];
        pageErrors    = [];

        page.on('console', msg => {
            msg.type() === 'error' && consoleErrors.push(msg.text())
        });
        page.on('pageerror', err => {
            pageErrors.push(err.message)
        });

        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await loadSliderFieldStyles(page)
    });

    test.afterEach(async ({page}) => {
        for (const id of componentIds.reverse()) {
            await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id)
        }

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([])
    });

    test('renders single-thumb left-label, dual-thumb top-label, and required unset slider fields in a Neo.form.Container', async ({page}) => {
        const formId = await mountSliderForm(page, {
            items: [{
                ntype        : 'sliderfield',
                id           : 'volume-field',
                labelPosition: 'left',
                labelText    : 'Volume',
                labelWidth   : 120,
                maxValue     : 100,
                minValue     : 0,
                name         : 'volume',
                step         : 5,
                value        : 25
            }, {
                ntype        : 'sliderfield',
                id           : 'range-field',
                labelPosition: 'top',
                labelText    : 'Price Range',
                maxValue     : 100,
                minValue     : 0,
                name         : 'priceRange',
                step         : 10,
                value        : [20, 80]
            }, {
                ntype        : 'sliderfield',
                id           : 'required-field',
                labelPosition: 'left',
                labelText    : 'Threshold',
                labelWidth   : 120,
                maxValue     : 100,
                minValue     : 0,
                name         : 'threshold',
                required     : true,
                step         : 10,
                value        : null
            }]
        });

        const worker        = page.workers().find(item => item.url().includes('/worker/App')),
              volumeField   = page.locator('#volume-field'),
              rangeField    = page.locator('#range-field'),
              requiredField = page.locator('#required-field'),
              volumeLabel   = volumeField.locator('.neo-sliderfield-label'),
              volumeThumb   = volumeField.getByRole('slider', {name: 'Volume'}),
              rangeThumbs   = rangeField.getByRole('slider', {name: 'Price Range'}),
              reqThumb      = requiredField.getByRole('slider', {name: 'Threshold'});

        // DOM label + aria-labelledby linkage on every role="slider" thumb
        await expect(volumeLabel).toHaveText('Volume');
        await expect(volumeThumb).toHaveAttribute('aria-labelledby', 'volume-field__label');
        await expect(volumeThumb).toHaveAttribute('aria-valuenow', '25');

        await expect(rangeThumbs).toHaveCount(2);
        await expect(rangeThumbs.nth(0)).toHaveAttribute('aria-labelledby', 'range-field__label');
        await expect(rangeThumbs.nth(1)).toHaveAttribute('aria-labelledby', 'range-field__label');
        await expect(rangeThumbs.nth(0)).toHaveAttribute('aria-valuenow', '20');
        await expect(rangeThumbs.nth(1)).toHaveAttribute('aria-valuenow', '80');

        // Layout check: left label sits beside control, top label sits above control
        const [vLabelBox, vCtrlBox, rLabelBox, rCtrlBox] = await Promise.all([
            volumeLabel.boundingBox(),
            volumeField.locator('.neo-sliderfield-control').boundingBox(),
            rangeField.locator('.neo-sliderfield-label').boundingBox(),
            rangeField.locator('.neo-sliderfield-control').boundingBox()
        ]);

        expect(Math.round(vLabelBox.width)).toBe(120);
        expect(vCtrlBox.x).toBeGreaterThanOrEqual(vLabelBox.x + vLabelBox.width);
        expect(rCtrlBox.y).toBeGreaterThanOrEqual(rLabelBox.y + rLabelBox.height - 1);

        // Attach fieldChange listener in App worker
        await worker.evaluate(fid => {
            const form = Neo.getComponent(fid);

            globalThis.__sliderFieldChanges = [];
            form.on('fieldChange', e => globalThis.__sliderFieldChanges.push({
                name    : e.component.name,
                oldValue: e.oldValue,
                value   : e.value
            }))
        }, formId);

        // Clicking label focuses thumb 0
        await volumeLabel.click();
        await expect(volumeThumb).toBeFocused();

        // Keyboard ArrowRight updates value, getValues(), isDirty, and fires fieldChange exactly once
        await page.keyboard.press('ArrowRight');
        await expect(volumeThumb).toHaveAttribute('aria-valuenow', '30');

        let state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__sliderFieldChanges,
                dirty  : (await form.getField('volume')).isDirty,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.volume).toBe(30);
        expect(state.dirty).toBe(true);
        expect(state.changes).toEqual([{name: 'volume', oldValue: 25, value: 30}]);

        // Pointer drag on dual-thumb range upper thumb (80 -> 60) updates value, getValues(), isDirty, and fires fieldChange once
        const rangeTrackBox = await rangeField.locator('.neo-slider-track').boundingBox();

        await page.mouse.move(rangeTrackBox.x + rangeTrackBox.width * 0.8, rangeTrackBox.y + rangeTrackBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(rangeTrackBox.x + rangeTrackBox.width * 0.6, rangeTrackBox.y + rangeTrackBox.height / 2, {steps: 6});
        await page.mouse.up();

        await expect(rangeThumbs.nth(1)).toHaveAttribute('aria-valuenow', '60');

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__sliderFieldChanges,
                dirty  : (await form.getField('priceRange')).isDirty,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.priceRange).toEqual([20, 60]);
        expect(state.dirty).toBe(true);
        expect(state.changes).toHaveLength(3); // 1 from volume + 2 step ticks during drag from 80 -> 70 -> 60 (each firing once)
        expect(state.changes.at(-1)).toEqual({name: 'priceRange', oldValue: [20, 70], value: [20, 60]});

        // Required validation renders .neo-error, sets aria-invalid="true" & aria-describedby, and clears on value or reset
        const validBefore = await worker.evaluate(fid => Neo.getComponent(fid).validate(), formId);

        expect(validBefore).toBe(false);
        await expect(requiredField).toHaveClass(/neo-invalid/);
        await expect(requiredField.locator('.neo-error')).toHaveText('Required');
        await expect(reqThumb).toHaveAttribute('aria-invalid', 'true');
        await expect(reqThumb).toHaveAttribute('aria-describedby', 'required-field__error');

        // Verify visible paints in both Light and Dark themes while error is visible
        for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
            await page.evaluate(t => {
                document.body.className = t
            }, theme);

            const styles = await requiredField.evaluate(el => {
                const label = getComputedStyle(el.querySelector('.neo-sliderfield-label')),
                      error = getComputedStyle(el.querySelector('.neo-error')),
                      track = getComputedStyle(el.querySelector('.neo-slider-track')),
                      thumb = getComputedStyle(el.querySelector('.neo-slider-thumb'));

                return {
                    errorColor: error.color,
                    labelColor: label.color,
                    thumbBg   : thumb.backgroundColor,
                    trackBg   : track.backgroundColor
                }
            });

            expect(styles.errorColor).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.labelColor).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.trackBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.thumbBg).not.toBe('rgba(0, 0, 0, 0)')
        }

        // Setting a value clears error and ARIA invalid attributes
        await worker.evaluate(async fid => {
            const field = await Neo.getComponent(fid).getField('threshold');
            field.value = 40
        }, formId);

        await expect(requiredField).not.toHaveClass(/neo-invalid/);
        await expect(requiredField.locator('.neo-error')).toHaveCount(0);
        await expect(reqThumb).not.toHaveAttribute('aria-invalid');
        await expect(reqThumb).not.toHaveAttribute('aria-describedby');
        expect(await worker.evaluate(fid => Neo.getComponent(fid).isValid(), formId)).toBe(true);

        // Validate again after resetting to null, then verify reset() clears error UI cleanly
        await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);
            await form.reset();
            await form.validate()
        }, formId);

        await expect(requiredField).toHaveClass(/neo-invalid/);
        await expect(reqThumb).toHaveAttribute('aria-invalid', 'true');

        await worker.evaluate(fid => Neo.getComponent(fid).reset(), formId);
        await expect(requiredField).not.toHaveClass(/neo-invalid/);
        await expect(requiredField.locator('.neo-error')).toHaveCount(0);
        await expect(reqThumb).not.toHaveAttribute('aria-invalid');
        await expect(reqThumb).not.toHaveAttribute('aria-describedby')
    });

    test('commits displayed minimum and cleared range once on explicit interaction after form.reset() without double-firing on changing keys', async ({page}) => {
        const formId = await mountSliderForm(page, {
            items: [{
                ntype    : 'sliderfield',
                id       : 'reset-gain-field',
                labelText: 'Gain',
                maxValue : 100,
                minValue : 0,
                name     : 'gain',
                required : true,
                step     : 5,
                value    : 0
            }, {
                ntype    : 'sliderfield',
                id       : 'reset-range-field',
                labelText: 'Band',
                maxValue : 100,
                minValue : 0,
                name     : 'band',
                required : true,
                step     : 10,
                value    : [20, 80]
            }]
        });

        const worker      = page.workers().find(item => item.url().includes('/worker/App')),
              gainField   = page.locator('#reset-gain-field'),
              rangeField  = page.locator('#reset-range-field'),
              gainThumb   = gainField.getByRole('slider', {name: 'Gain'}),
              rangeThumbs = rangeField.getByRole('slider', {name: 'Band'});

        // Reset both fields to null and verify visible + submitted cleared state
        await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            await form.reset();

            globalThis.__resetFieldChanges = [];
            form.on('fieldChange', e => globalThis.__resetFieldChanges.push({
                name    : e.component.name,
                oldValue: e.oldValue,
                value   : e.value
            }))
        }, formId);

        await expect(gainField).toHaveClass(/neo-empty/);
        await expect(rangeField).toHaveClass(/neo-empty/);
        await expect(gainThumb).toHaveAttribute('aria-valuenow', '0');
        await expect(rangeThumbs.nth(0)).toHaveAttribute('aria-valuenow', '0');
        await expect(rangeThumbs.nth(1)).toHaveAttribute('aria-valuenow', '100');

        const clearedOpacity = await rangeField.locator('.neo-slider-fill').evaluate(el => getComputedStyle(el).opacity);

        expect(clearedOpacity).toBe('0');

        const clearedState = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                valid : await form.validate(),
                values: await form.getValues()
            }
        }, formId);

        expect(clearedState.values).toEqual({band: null, gain: null});
        expect(clearedState.valid).toBe(false);
        await expect(gainField).toHaveClass(/neo-invalid/);
        await expect(rangeField).toHaveClass(/neo-invalid/);

        // Focusing cleared scalar at 0 and pressing Home commits 0 exactly once and passes required validation
        await gainThumb.focus();
        await page.keyboard.press('Home');
        await expect(gainField).not.toHaveClass(/neo-empty/);
        await expect(gainField).not.toHaveClass(/neo-invalid/);

        // Repeating Home on the already-committed minimum must not fire a second change
        await page.keyboard.press('Home');

        let state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes  : globalThis.__resetFieldChanges,
                gainValid: (await form.getField('gain')).validate(false),
                values   : await form.getValues()
            }
        }, formId);

        expect(state.values.gain).toBe(0);
        expect(state.gainValid).toBe(true);
        expect(state.changes).toEqual([{name: 'gain', oldValue: null, value: 0}]);

        // Focusing cleared range thumb 0 at 0 and pressing Home commits [0, 100] once and restores visible fill
        await rangeThumbs.nth(0).focus();
        await page.keyboard.press('Home');
        await expect(rangeField).not.toHaveClass(/neo-empty/);
        await expect(rangeField).not.toHaveClass(/neo-invalid/);

        const activeOpacity = await rangeField.locator('.neo-slider-fill').evaluate(el => getComputedStyle(el).opacity);

        expect(activeOpacity).toBe('1');

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__resetFieldChanges,
                valid  : await form.validate(),
                values : await form.getValues()
            }
        }, formId);

        expect(state.values).toEqual({band: [0, 100], gain: 0});
        expect(state.valid).toBe(true);
        expect(state.changes).toEqual([
            {name: 'gain', oldValue: null, value: 0},
            {name: 'band', oldValue: null, value: [0, 100]}
        ]);

        // Ordinary changing-value control after reset: ArrowRight from cleared 0 commits 5 exactly once
        await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            await form.reset();
            globalThis.__resetFieldChanges = []
        }, formId);

        await expect(gainField).toHaveClass(/neo-empty/);
        await gainThumb.focus();
        await page.keyboard.press('ArrowRight');
        await expect(gainThumb).toHaveAttribute('aria-valuenow', '5');
        await expect(gainField).not.toHaveClass(/neo-empty/);

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__resetFieldChanges,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.gain).toBe(5);
        expect(state.changes).toEqual([{name: 'gain', oldValue: null, value: 5}]);

        // Pointer click directly on thumb at displayed minimum 0 after reset commits 0 once
        await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            await form.reset();
            globalThis.__resetFieldChanges = []
        }, formId);

        await expect(gainField).toHaveClass(/neo-empty/);
        await gainThumb.click();
        await expect(gainField).not.toHaveClass(/neo-empty/);

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__resetFieldChanges,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.gain).toBe(0);
        expect(state.changes).toEqual([{name: 'gain', oldValue: null, value: 0}])
    });

    test('preserves wrapper disabled and readOnly state across live sliderConfig updates and restores keyboard input once re-enabled', async ({page}) => {
        const formId = await mountSliderForm(page, {
            items: [{
                ntype    : 'sliderfield',
                id       : 'guard-gain-field',
                labelText: 'Gain',
                maxValue : 100,
                minValue : 0,
                name     : 'gain',
                step     : 5,
                value    : 5
            }]
        });

        const worker    = page.workers().find(item => item.url().includes('/worker/App')),
              gainField = page.locator('#guard-gain-field'),
              gainThumb = gainField.getByRole('slider', {name: 'Gain'});

        await worker.evaluate(async fid => {
            const form  = Neo.getComponent(fid),
                  field = await form.getField('gain');

            globalThis.__guardFieldChanges = [];
            form.on('fieldChange', e => globalThis.__guardFieldChanges.push({
                name    : e.component.name,
                oldValue: e.oldValue,
                value   : e.value
            }));

            field.disabled     = true;
            field.sliderConfig = {disabled: false}
        }, formId);

        await expect(gainField).toHaveClass(/neo-disabled/);
        await expect(gainThumb).toHaveAttribute('aria-disabled', 'true');
        await expect(gainThumb).toHaveAttribute('tabindex', '-1');

        // Dispatch keyboard ArrowRight directly against the thumb while disabled
        await gainThumb.dispatchEvent('keydown', {bubbles: true, key: 'ArrowRight'});
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        let state = await worker.evaluate(async fid => {
            const form  = Neo.getComponent(fid),
                  field = await form.getField('gain');

            return {
                changes       : globalThis.__guardFieldChanges,
                sliderDisabled: field.slider.disabled,
                values        : await form.getValues()
            }
        }, formId);

        expect(state.sliderDisabled).toBe(true);
        expect(state.values.gain).toBe(5);
        expect(state.changes).toEqual([]);

        // Re-enabling on the field itself restores keyboard edits
        await worker.evaluate(async fid => {
            const field = await Neo.getComponent(fid).getField('gain');
            field.disabled = false
        }, formId);

        await expect(gainField).not.toHaveClass(/neo-disabled/);
        await expect(gainThumb).toHaveAttribute('tabindex', '0');

        await gainThumb.focus();
        await page.keyboard.press('ArrowRight');
        await expect(gainThumb).toHaveAttribute('aria-valuenow', '10');

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__guardFieldChanges,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.gain).toBe(10);
        expect(state.changes).toEqual([{name: 'gain', oldValue: 5, value: 10}]);

        // readOnly wrapper blocks keyboard edits across live sliderConfig {readOnly: false} and resumes when cleared
        await worker.evaluate(async fid => {
            const field = await Neo.getComponent(fid).getField('gain');

            field.readOnly     = true;
            field.sliderConfig = {readOnly: false}
        }, formId);

        await expect(gainField).toHaveClass(/neo-readonly/);
        await expect(gainThumb).toHaveAttribute('aria-readonly', 'true');

        await gainThumb.focus();
        await page.keyboard.press('ArrowRight');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        state = await worker.evaluate(async fid => {
            const form  = Neo.getComponent(fid),
                  field = await form.getField('gain');

            return {
                changes       : globalThis.__guardFieldChanges,
                sliderReadOnly: field.slider.readOnly,
                values        : await form.getValues()
            }
        }, formId);

        expect(state.sliderReadOnly).toBe(true);
        expect(state.values.gain).toBe(10);
        expect(state.changes).toHaveLength(1);

        await worker.evaluate(async fid => {
            const field = await Neo.getComponent(fid).getField('gain');
            field.readOnly = false
        }, formId);

        await expect(gainField).not.toHaveClass(/neo-readonly/);
        await expect(gainThumb).not.toHaveAttribute('aria-readonly');

        await gainThumb.focus();
        await page.keyboard.press('ArrowRight');
        await expect(gainThumb).toHaveAttribute('aria-valuenow', '15');

        state = await worker.evaluate(async fid => {
            const form = Neo.getComponent(fid);

            return {
                changes: globalThis.__guardFieldChanges,
                values : await form.getValues()
            }
        }, formId);

        expect(state.values.gain).toBe(15);
        expect(state.changes).toEqual([
            {name: 'gain', oldValue: 5,  value: 10},
            {name: 'gain', oldValue: 10, value: 15}
        ])
    })
});
