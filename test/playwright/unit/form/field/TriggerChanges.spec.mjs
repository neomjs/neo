import {setup} from '../../../setup.mjs';

const appName = 'FormFieldTriggerChangesTest';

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

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';
import ChipField       from '../../../../../src/form/field/Chip.mjs';
import ColorField      from '../../../../../src/form/field/Color.mjs';
import ComboBox        from '../../../../../src/form/field/ComboBox.mjs';
import CountryField    from '../../../../../src/form/field/Country.mjs';
import NumberField     from '../../../../../src/form/field/Number.mjs';
import TextArea        from '../../../../../src/form/field/TextArea.mjs';
import TextField       from '../../../../../src/form/field/Text.mjs';

/**
 * @summary Everything between label and error text, without ids: classes, tags, widths and the type of each trigger.
 * @param {Object} node
 * @returns {Object|String}
 */
const describeNode = ({cls, cn, componentId, tag, width}) => componentId
    ? Neo.getComponent(componentId).type || 'chips'
    : {cls, cn: cn?.map(describeNode), tag, width};

test.describe('Neo.form.field: a field whose triggers change looks like one created that way', () => {
    let fields = [],
        hasStub;

    const createField = (Field, config) => {
        const field = Neo.create(Field, {appName, labelWidth: 80, width: 300, ...config});

        fields.push(field);
        return field
    };

    const inputArea = field => describeNode(field.vdom.cn[2]);

    // Number fields register their disabled characters with the main thread, which Node does not have
    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        hasStub = !main.DomEvents;

        if (hasStub) {
            main.DomEvents = {registerDisabledInputChars() {}, unregisterDisabledInputChars() {}}
        }
    });

    test.afterAll(() => {
        if (hasStub) {
            delete Neo.ns('Neo.main', true).DomEvents
        }
    });

    test.afterEach(() => {
        fields.forEach(field => field.destroy());
        fields = []
    });

    [
        ['Text',     TextField,    {}],
        ['TextArea', TextArea,     {}],
        ['ComboBox', ComboBox,     {store: {data: [{id: 1, name: 'One'}]}}],
        ['Color',    ColorField,   {store: {data: [{id: 1, name: 'red'}]}}],
        ['Country',  CountryField, {showFlags: true}],
        ['Chip',     ChipField,    {store: {data: [{id: 1, name: 'One'}]}}]
    ].forEach(([name, Field, config]) => {
        test(`${name}: the Clear button goes, comes back and goes again`, () => {
            const
                field         = createField(Field, {...config, clearable: true}),
                withButton    = inputArea(createField(Field, {...config, clearable: true})),
                withoutButton = inputArea(createField(Field, {...config, clearable: false}));

            field.clearable = false;
            expect(inputArea(field)).toEqual(withoutButton);

            field.clearable = true;
            expect(inputArea(field)).toEqual(withButton);

            field.clearable = false;
            expect(inputArea(field)).toEqual(withoutButton)
        })
    });

    test('Number: the spin buttons change their place, go and come back', () => {
        const states = [
            {triggerPosition: 'sides', useSpinButtons: true},
            {triggerPosition: 'right', useSpinButtons: true},
            {triggerPosition: 'sides', useSpinButtons: false},
            {triggerPosition: 'right', useSpinButtons: false}
        ];

        states.forEach(from => {
            states.filter(to => to !== from).forEach(to => {
                const
                    field    = createField(NumberField, {...from, value: 7}),
                    triggers = field.triggers;

                field.set(to);

                expect(inputArea(field), `${JSON.stringify(from)} → ${JSON.stringify(to)}`)
                    .toEqual(inputArea(createField(NumberField, {...to, value: 7})));
                expect(field.value).toBe(7);

                triggers.forEach(item => expect(Boolean(item.isDestroyed)).toBe(!field.triggers.includes(item)))
            })
        });

        expect(inputArea(createField(NumberField, states[0])).cn)
            .toEqual(['spindown', expect.objectContaining({tag: 'input'}), 'clear', 'spinup'])
    });

    test('ComboBox: typing still shows the hint after the Clear button went away', () => {
        const field = createField(ComboBox, {store: {data: [{id: 1, name: 'One'}]}});

        field.clearable = false;
        field.updateTypeAheadValue('O', true);

        expect(field.getInputHintEl().value).toBe('One')
    });

    test('Text: the last trigger leaves the bare input behind, a field without a trigger can get one', () => {
        const field = createField(TextField, {clearable: true});

        field.triggers = [];

        expect(field.vdom.cn[2]).toBe(field.getInputEl());
        expect(field.vdom.cn[2].width).toBe(220);

        field.clearable = false;
        field.clearable = true;

        expect(field.vdom.cn[2].cn).toEqual([field.getInputEl(), {componentId: field.getTrigger('clear').id}]);
        expect(field.vdom.cn[2].width).toBe(220);
        expect(field.getInputEl().width).toBeUndefined()
    });

    [
        ['ComboBox', ComboBox,  {cls: ['neo-input-field-wrapper'], cn: [{tag: 'input'}, {tag: 'input'}]}],
        ['Chip',     ChipField, {cls: ['neo-chipfield-flow'],      cn: ['chips',        {tag: 'input'}]}]
    ].forEach(([name, Field, content]) => {
        test(`${name}: created without a trigger, it keeps its content when it gets one and loses it again`, () => {
            const field = createField(Field, {clearable: false, store: {data: [{id: 1, name: 'One'}]}, triggers: []});

            expect(inputArea(field)).toMatchObject(content);

            field.clearable = true;
            expect(inputArea(field)).toMatchObject({cls: ['neo-input-wrapper'], cn: [content, 'clear']});

            field.clearable = false;
            expect(inputArea(field)).toMatchObject({cls: ['neo-input-wrapper'], cn: [content]})
        })
    })
});
