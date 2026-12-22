import {setup} from '../../../setup.mjs';

const appName = 'FormFieldSliderUnitTest';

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

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../src/Neo.mjs';
import * as core               from '../../../../../src/core/_export.mjs';
import ComponentManager        from '../../../../../src/manager/Component.mjs';
import FormContainer           from '../../../../../src/form/Container.mjs';
import {Slider as SliderField} from '../../../../../src/form/field/_export.mjs';

test.describe('Neo.form.field.Slider unit contract (#23124)', () => {
    const createField = (config={}) => Neo.create(SliderField, {
        appName,
        ...config
    });

    test('instantiates with ntype sliderfield, exports from form.field, and serializes toJSON()', () => {
        const field = createField({
            labelText: 'Gain',
            maxValue : 200,
            minValue : 10,
            snapMode : 'continuous',
            step     : 5,
            value    : 50
        });

        expect(field.ntype).toBe('sliderfield');
        expect(field.slider.ntype).toBe('slider');
        expect(field.value).toBe(50);
        expect(field.slider.value).toBe(50);
        expect(field.isDirty).toBe(false);

        const json = field.toJSON();

        expect(json.ntype).toBe('sliderfield');
        expect(json.sliderId).toBe(field.slider.id);
        expect(json.labelText).toBe('Gain');
        expect(json.minValue).toBe(10);
        expect(json.maxValue).toBe(200);
        expect(json.step).toBe(5);
        expect(json.snapMode).toBe('continuous');

        field.destroy()
    });

    test('merges subclass sliderDefaults with instance sliderConfig via [isDescriptor]/[mergeFrom] and supports live sliderConfig updates', () => {
        class CustomSliderField extends SliderField {
            static config = {
                className     : 'Test.form.field.CustomSlider',
                ntype         : 'custom-sliderfield',
                sliderDefaults: {
                    largeStep: 20,
                    showFill : false
                }
            }

            customMethod() {
                return 'preserved'
            }
        }

        const CustomClass = Neo.setupClass(CustomSliderField);

        const field = Neo.create(CustomClass, {
            appName,
            labelText   : 'Range',
            sliderConfig: {
                allowCross : true,
                minDistance: 15,
                value      : [20, 80]
            }
        });

        expect(field.customMethod()).toBe('preserved');
        expect(field.slider.showFill).toBe(false);
        expect(field.slider.largeStep).toBe(20);
        expect(field.slider.minDistance).toBe(15);
        expect(field.slider.allowCross).toBe(true);
        expect(field.value).toEqual([20, 80]);
        expect(field.isDirty).toBe(false);

        // Live sliderConfig update updates wrapped slider and ARIA label ownership cleanly
        field.sliderConfig = {
            ariaLabel  : ['Low bound', 'High bound'],
            minDistance: 25
        };

        expect(field.slider.minDistance).toBe(25);
        expect(field.slider.ariaLabel).toEqual(['Low bound', 'High bound']);
        expect(field.slider.ariaLabelledBy).toBeNull();
        expect(field.hasExplicitAriaLabel).toBe(true);

        // Clearing explicit ARIA attributes restores automatic label linkage
        field.sliderConfig = {
            ariaLabel     : null,
            ariaLabelledBy: null
        };

        expect(field.hasExplicitAriaLabel).toBe(false);
        expect(field.slider.ariaLabelledBy).toBe(field.getLabelId());

        field.destroy()
    });

    test('restores automatic ARIA ownership after an app clears ariaLabelledBy on a hidden label', () => {
        const field = createField({
            hideLabel: true,
            labelText: 'Volume',
            value    : 30
        });

        expect(field.slider.ariaLabel).toBe('Volume');

        field.sliderConfig = {ariaLabelledBy: 'my-heading'};
        expect(field.slider.ariaLabelledBy).toBe('my-heading');
        expect(field.hasExplicitAriaLabel).toBe(true);

        field.sliderConfig = {ariaLabelledBy: null};
        expect(field.hasExplicitAriaLabel).toBe(false);

        field.labelText = 'Loudness';
        expect(field.slider.ariaLabel).toBe('Loudness');

        field.hideLabel = false;
        expect(field.slider.ariaLabel).toBeNull();
        expect(field.slider.ariaLabelledBy).toBe(field.getLabelId());

        field.destroy()
    });

    test('forwards initial and live proxy configs without clobbering sliderConfig defaults', () => {
        const field = createField({
            marks       : [0, 50, 100],
            maxValue    : 100,
            minValue    : 0,
            orientation : 'horizontal',
            sliderConfig: {
                minDistance: 10,
                showFill   : false
            },
            snapMode: 'step',
            step    : 5,
            value   : 80
        });

        expect(field.slider.showFill).toBe(false);
        expect(field.slider.minDistance).toBe(10);
        expect(field.slider.maxValue).toBe(100);
        expect(field.slider.step).toBe(5);
        expect(field.slider.marks).toEqual([0, 50, 100]);

        // Live proxy updates preserve sliderConfig and align clamped values
        field.set({
            marks      : true,
            maxValue   : 50,
            minValue   : 10,
            orientation: 'vertical',
            snapMode   : 'continuous',
            step       : 2
        });

        expect(field.slider.showFill).toBe(false);
        expect(field.slider.minDistance).toBe(10);
        expect(field.slider.marks).toBe(true);
        expect(field.slider.maxValue).toBe(50);
        expect(field.slider.minValue).toBe(10);
        expect(field.slider.orientation).toBe('vertical');
        expect(field.slider.snapMode).toBe('continuous');
        expect(field.slider.step).toBe(2);
        expect(field.value).toBe(50);
        expect(field.slider.value).toBe(50);

        // Unset field remains null when bounds change
        const unsetField = createField({minValue: 0, maxValue: 100});

        unsetField.minValue = 20;
        expect(unsetField.value).toBeNull();
        expect(unsetField.clean).toBe(true);

        field.destroy();
        unsetField.destroy()
    });

    test('manages labelText, labelPosition, labelWidth, hideLabel, and ARIA label linkage', () => {
        const field = createField({
            labelCls     : ['custom-label'],
            labelPosition: 'left',
            labelText    : 'Volume',
            labelWidth   : 180,
            value        : 30
        });

        const labelEl = field.getLabelEl();

        expect(field.cls).toContain('neo-label-left');
        expect(labelEl.text).toBe('Volume');
        expect(labelEl.width).toBe(180);
        expect(labelEl.cls).toContain('neo-sliderfield-label');
        expect(labelEl.cls).toContain('custom-label');
        expect(labelEl.removeDom).toBe(false);
        expect(field.slider.ariaLabelledBy).toBe(field.getLabelId());

        const thumbs = field.slider.vdom.cn[0].cn[1].cn;

        expect(thumbs[0]['aria-labelledby']).toBe(field.getLabelId());

        // Switch to top clears inline width and updates class
        field.labelPosition = 'top';
        expect(field.cls).toContain('neo-label-top');
        expect(field.cls).not.toContain('neo-label-left');
        expect(field.getLabelEl().width).toBeUndefined();

        // Hiding replaces the label linkage with its string text and follows live changes
        field.hideLabel = true;
        expect(field.getLabelEl().removeDom).toBe(true);
        expect(field.slider.ariaLabel).toBe('Volume');
        expect(field.slider.ariaLabelledBy).toBeNull();
        expect(field.slider.vdom.cn[0].cn[1].cn[0]['aria-label']).toBe('Volume');
        expect(field.slider.vdom.cn[0].cn[1].cn[0]['aria-labelledby']).toBeUndefined();

        field.labelText = 'Updated Volume';
        expect(field.slider.ariaLabel).toBe('Updated Volume');

        field.labelText = {text: 'Volume'};
        expect(field.slider.ariaLabel).toBeNull();

        field.labelText = 'Volume';
        field.hideLabel = false;
        expect(field.getLabelEl().removeDom).toBe(false);
        expect(field.slider.ariaLabel).toBeNull();
        expect(field.slider.ariaLabelledBy).toBe(field.getLabelId());

        // Explicit sliderConfig.ariaLabel is preserved across labelText/hideLabel updates
        const explicitField = createField({
            labelText   : 'Visual Label',
            sliderConfig: {ariaLabel: 'Explicit ARIA Name'},
            value       : 10
        });

        expect(explicitField.slider.ariaLabelledBy).toBeNull();
        expect(explicitField.slider.ariaLabel).toBe('Explicit ARIA Name');
        explicitField.labelText = 'Updated Visual Label';
        expect(explicitField.slider.ariaLabelledBy).toBeNull();
        explicitField.hideLabel = true;
        expect(explicitField.slider.ariaLabel).toBe('Explicit ARIA Name');
        explicitField.hideLabel = false;
        expect(explicitField.slider.ariaLabel).toBe('Explicit ARIA Name');
        expect(explicitField.slider.ariaLabelledBy).toBeNull();

        field.destroy();
        explicitField.destroy()
    });

    test('integrates with Neo.form.Container for scalar and dual-thumb values, dirty isolation, fieldDefaults, and single-fire events', async () => {
        const initialRange = [20, 80],
              formEvents   = [],
              scalarEvents = [],
              rangeEvents  = [];

        const form = Neo.create(FormContainer, {
            appName,
            fieldDefaults: {
                labelPosition: 'top',
                step         : 5
            },
            items: [{
                module   : SliderField,
                labelText: 'Volume',
                name     : 'volume',
                value    : 35
            }, {
                module   : SliderField,
                labelText: 'Price Range',
                name     : 'priceRange',
                step     : 10,
                value    : initialRange
            }]
        });

        const volumeField = await form.getField('volume'),
              rangeField  = await form.getField('priceRange');

        expect(volumeField.labelPosition).toBe('top');
        expect(volumeField.step).toBe(5);
        expect(rangeField.step).toBe(10); // explicit config overrides fieldDefaults

        // Mutating caller input array must not alias field, baseline, or slider
        initialRange[0] = 999;
        expect(rangeField.value).toEqual([20, 80]);
        expect(rangeField.isDirty).toBe(false);

        const submitted = await form.getValues();

        expect(submitted).toEqual({priceRange: [20, 80], volume: 35});

        // Mutating submitted array must not alias internal field value
        submitted.priceRange[1] = 0;
        expect(rangeField.value).toEqual([20, 80]);
        expect(rangeField.isDirty).toBe(false);

        form.on('fieldChange', e => formEvents.push({name: e.component.name, oldValue: e.oldValue, value: e.value}));
        volumeField.on('change', e => scalarEvents.push({oldValue: e.oldValue, value: e.value}));
        rangeField.on('change', e => rangeEvents.push({oldValue: e.oldValue, value: e.value}));

        // Programmatic form.setValues fires change + fieldChange exactly once per changed field
        await form.setValues({priceRange: [30, 70], volume: 55});

        expect(scalarEvents).toEqual([{oldValue: 35, value: 55}]);
        expect(rangeEvents).toEqual([{oldValue: [20, 80], value: [30, 70]}]);
        expect(formEvents).toEqual([
            {name: 'volume',     oldValue: 35,       value: 55},
            {name: 'priceRange', oldValue: [20, 80], value: [30, 70]}
        ]);
        expect(volumeField.isDirty).toBe(true);
        expect(rangeField.isDirty).toBe(true);

        // Slider-driven interaction (keyboard/thumb update) fires change + fieldChange exactly once
        volumeField.slider.updateThumbValue({nextValue: 65, snap: true, thumbIndex: 0});
        rangeField.slider.updateThumbValue({nextValue: 90, snap: true, thumbIndex: 1});

        expect(volumeField.value).toBe(65);
        expect(rangeField.value).toEqual([30, 90]);
        expect(scalarEvents).toHaveLength(2);
        expect(rangeEvents).toHaveLength(2);
        expect(formEvents).toHaveLength(4);

        // Reset restores values, clears dirty state, and preserves array isolation
        await form.reset({priceRange: [10, 90], volume: 25});

        expect(await form.getSubmitValues()).toEqual({priceRange: [10, 90], volume: 25});
        expect(volumeField.isDirty).toBe(false);
        expect(rangeField.isDirty).toBe(false);
        expect(volumeField.clean).toBe(true);
        expect(rangeField.clean).toBe(true);

        form.destroy()
    });

    test('enforces required validation, error configs, and propagates ariaInvalid/ariaDescribedBy onto slider thumbs', () => {
        const field = createField({
            labelText: 'Threshold',
            required : true,
            value    : null
        });

        expect(field.value).toBeNull();
        expect(field.isValid()).toBe(false);
        // Clean until explicit validate(false) or interaction
        expect(field.cls).not.toContain('neo-invalid');
        expect(field.slider.ariaInvalid).toBe(false);
        expect(field.slider.ariaDescribedBy).toBeNull();

        expect(field.validate(false)).toBe(false);
        expect(field.clean).toBe(false);
        expect(field.error).toBe('Required');
        expect(field.cls).toContain('neo-invalid');
        expect(field.vdom.cn[1].removeDom).toBe(false);
        expect(field.vdom.cn[1].cn[0].text).toBe('Required');
        expect(field.slider.ariaInvalid).toBe(true);
        expect(field.slider.ariaDescribedBy).toBe(field.getErrorId());

        const invalidThumb = field.slider.vdom.cn[0].cn[1].cn[0];

        expect(invalidThumb['aria-invalid']).toBe('true');
        expect(invalidThumb['aria-describedby']).toBe(field.getErrorId());

        // showErrorTexts: false hides error DOM and aria-describedby while keeping aria-invalid
        field.showErrorTexts = false;
        expect(field.vdom.cn[1].removeDom).toBe(true);
        expect(field.slider.ariaInvalid).toBe(true);
        expect(field.slider.ariaDescribedBy).toBeNull();

        field.showErrorTexts = true;
        expect(field.vdom.cn[1].removeDom).toBe(false);
        expect(field.slider.ariaDescribedBy).toBe(field.getErrorId());

        // errorPositionAbsolute adds neo-absolute to .neo-error
        field.errorPositionAbsolute = true;
        expect(field.vdom.cn[1].cn[0].cls).toContain('neo-absolute');

        // Setting a valid value (including 0) clears error and ARIA invalid attributes
        field.value = 0;
        expect(field.isValid()).toBe(true);
        expect(field.error).toBeNull();
        expect(field.cls).not.toContain('neo-invalid');
        expect(field.vdom.cn[1].removeDom).toBe(true);
        expect(field.slider.ariaInvalid).toBe(false);
        expect(field.slider.ariaDescribedBy).toBeNull();

        // Explicit external error and reset()
        field.error = 'Server rejected value';
        expect(field.isValid()).toBe(false);
        expect(field.slider.ariaInvalid).toBe(true);
        expect(field.slider.ariaDescribedBy).toBe(field.getErrorId());

        field.reset();
        expect(field.value).toBeNull();
        expect(field.clean).toBe(true);
        expect(field.error).toBeNull();
        expect(field.cls).not.toContain('neo-invalid');
        expect(field.slider.ariaInvalid).toBe(false);
        expect(field.slider.ariaDescribedBy).toBeNull();

        field.destroy()
    });

    test('propagates disabled, readOnly, appName, windowId and destroys wrapped Slider cleanly', () => {
        const field = createField({
            disabled : true,
            labelText: 'Level',
            readOnly : true,
            value    : 40
        });

        const sliderId = field.slider.id;

        expect(field.slider.disabled).toBe(true);
        expect(field.slider.readOnly).toBe(true);
        expect(field.cls).toContain('neo-disabled');
        expect(field.cls).toContain('neo-readonly');
        expect(field.slider.appName).toBe(appName);

        field.set({
            appName : 'UpdatedSliderApp',
            disabled: false,
            readOnly: false,
            windowId: 7
        });

        expect(field.slider.appName).toBe('UpdatedSliderApp');
        expect(field.slider.disabled).toBe(false);
        expect(field.slider.readOnly).toBe(false);
        expect(field.slider.windowId).toBe(7);

        expect(ComponentManager.get(sliderId)).toBeTruthy();

        field.destroy();

        expect(field.isDestroyed).toBe(true);
        expect(ComponentManager.get(sliderId)).toBeNull()
    });

    test('defines cleared scalar and range resting state on reset() and commits unset values once on explicit interaction', async () => {
        const events = [];

        const form = Neo.create(FormContainer, {
            appName,
            items: [{
                module   : SliderField,
                labelText: 'Offset',
                maxValue : 50,
                minValue : -50,
                name     : 'offset',
                required : true,
                step     : 5,
                value    : null
            }, {
                module   : SliderField,
                labelText: 'Band',
                maxValue : 100,
                minValue : 0,
                name     : 'band',
                required : true,
                step     : 10,
                value    : [20, 80]
            }]
        });

        const offsetField = await form.getField('offset'),
              bandField   = await form.getField('band');

        // Unset scalar starts cleanly at minValue even with negative bounds
        expect(offsetField.value).toBeNull();
        expect(offsetField.cls).toContain('neo-empty');
        expect(offsetField.slider.value).toBe(-50);

        // Resetting a populated range clears submitted value to null and resets visible thumbs to [min, effectiveMax]
        await form.reset();

        expect(await form.getValues()).toEqual({band: null, offset: null});
        expect(bandField.cls).toContain('neo-empty');
        expect(bandField.slider.value).toEqual([0, 100]);
        expect(bandField.isValid()).toBe(false);

        // Bounds change while cleared keeps cleared range parked at updated [min, effectiveMax]
        bandField.maxValue = 90;
        expect(bandField.value).toBeNull();
        expect(bandField.slider.value).toEqual([0, 90]);

        form.on('fieldChange', e => events.push({name: e.component.name, oldValue: e.oldValue, value: e.value}));

        // Explicit dragEnd at displayed resting value commits once and clears neo-empty
        offsetField.slider.fire('dragEnd', {component: offsetField.slider, rawValue: -50, thumbIndex: 0, value: -50});
        offsetField.slider.fire('dragEnd', {component: offsetField.slider, rawValue: -50, thumbIndex: 0, value: -50});

        expect(offsetField.value).toBe(-50);
        expect(offsetField.cls).not.toContain('neo-empty');
        expect(offsetField.isValid()).toBe(true);
        expect(events).toEqual([{name: 'offset', oldValue: null, value: -50}]);

        // Explicit keydown at displayed endpoint commits cleared range once
        bandField.onSliderKeyDown({
            key : 'Home',
            path: [{id: bandField.slider.getThumbId(0)}]
        });
        bandField.onSliderKeyDown({
            key : 'Home',
            path: [{id: bandField.slider.getThumbId(0)}]
        });

        expect(bandField.value).toEqual([0, 90]);
        expect(bandField.cls).not.toContain('neo-empty');
        expect(bandField.isValid()).toBe(true);
        expect(events).toEqual([
            {name: 'offset', oldValue: null, value: -50},
            {name: 'band',   oldValue: null, value: [0, 90]}
        ]);

        form.destroy()
    });

    test('preserves wrapper disabled, readOnly, and identity across live sliderConfig updates', () => {
        const field = createField({
            labelText: 'Gain',
            step     : 5,
            value    : 5
        });

        const originalSliderId = field.slider.id;

        field.disabled     = true;
        field.sliderConfig = {
            appName : 'RogueApp',
            disabled: false,
            id      : 'rogue-id',
            parentId: 'rogue-parent',
            readOnly: true,
            showFill: false,
            windowId: 999
        };

        expect(field.disabled).toBe(true);
        expect(field.slider.disabled).toBe(true);
        expect(field.slider.readOnly).toBe(false);
        expect(field.slider.showFill).toBe(false);
        expect(field.slider.id).toBe(originalSliderId);
        expect(field.slider.parentId).toBe(field.id);
        expect(field.slider.appName).toBe(appName);

        field.disabled = false;
        expect(field.slider.disabled).toBe(false);

        field.readOnly     = true;
        field.sliderConfig = {readOnly: false};

        expect(field.readOnly).toBe(true);
        expect(field.slider.readOnly).toBe(true);

        field.readOnly = false;
        expect(field.slider.readOnly).toBe(false);

        field.destroy()
    })
});
