import {setup} from '../../../setup.mjs';

const appName = 'ComboBoxColorSyncTest';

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

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import ColorField         from '../../../../../src/form/field/Color.mjs';
import ColorList          from '../../../../../src/list/Color.mjs';
import ComboBox           from '../../../../../src/form/field/ComboBox.mjs';
import Model              from '../../../../../src/data/Model.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import VDomUtil           from '../../../../../src/util/VDom.mjs';

class ColorTestModel extends Model {
    static config = {
        className: 'Test.Unit.Form.Field.Color.ColorTestModel',
        fields   : [
            {name: 'id',   type: 'Integer'},
            {name: 'name', type: 'String'}
        ]
    }
}

ColorTestModel = Neo.setupClass(ColorTestModel);

class CustomKeyColorModel extends Model {
    static config = {
        className  : 'Test.Unit.Form.Field.Color.CustomKeyColorModel',
        keyProperty: 'code',
        fields     : [
            {name: 'code', type: 'String'},
            {name: 'hex',  type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}

CustomKeyColorModel = Neo.setupClass(CustomKeyColorModel);

const colorRecords = [
    {id: 1, name: 'red'},
    {id: 2, name: 'orange'},
    {id: 3, name: 'blue'}
];

const customKeyRecords = [
    {code: 'r', name: 'Crimson', hex: '#dc143c'},
    {code: 'g', name: 'Emerald', hex: '#50c878'},
    {code: 'b', name: 'Cobalt',  hex: '#0047ab'}
];

/**
 * @summary Neutralizes DOM mounting on a field's floating picker so `showPicker()`/`hidePicker()` stay deterministic in unit tests.
 * @param {Neo.form.field.Picker} field
 * @returns {Neo.container.Base}
 */
function preparePicker(field) {
    const picker = field.getPicker();

    picker.initVnode = async () => {
        picker._mounted = true;
        return picker
    };
    picker.unmount = () => {
        picker._mounted = false
    };

    return picker
}

test.describe('Neo.form.field.ComboBox: open-picker selection sync (#24900)', () => {
    const instances = [];

    async function createCombo(config={}) {
        const combo = Neo.create(ComboBox, {
            appName,
            displayField : 'name',
            labelPosition: 'top',
            store        : {model: ColorTestModel, data: colorRecords},
            valueField   : 'id',
            ...config
        });

        instances.push(combo);
        await combo.initVnode();
        combo.mounted = true;

        return combo
    }

    test.afterEach(() => instances.splice(0).reverse().forEach(instance => !instance.isDestroyed && instance.destroy()));

    test('afterSetValue syncs selectionModel while pickerIsMounted without closing picker or firing select', async () => {
        const combo        = await createCombo({value: 1}),
              selectEvents = [];

        preparePicker(combo);
        combo.on('select', data => selectEvents.push(data));

        combo.showPicker();
        expect(combo.pickerIsMounted).toBe(true);

        const {list}           = combo,
              {selectionModel} = list,
              orange           = combo.store.get(2),
              blue             = combo.store.get(3);

        combo.value = 2;

        expect(combo.value).toBe(orange);
        expect(selectionModel.getSelection()).toEqual([list.getItemId(orange)]);
        expect(combo.pickerIsMounted, 'programmatic value change keeps an open picker open').toBe(true);
        expect(combo.picker.hidden).toBe(false);
        expect(selectEvents, 'programmatic value change does not emit a user select event').toEqual([]);

        combo.value = blue;

        expect(selectionModel.getSelection()).toEqual([list.getItemId(blue)]);
        expect(combo.pickerIsMounted).toBe(true);
        expect(selectEvents).toEqual([]);

        combo.value = null;

        expect(selectionModel.getSelection()).toEqual([]);
        expect(combo.pickerIsMounted, 'clearing value keeps an open picker open').toBe(true);
        expect(combo.picker.hidden).toBe(false);
        expect(selectEvents).toEqual([]);

        // Clearing an already-empty value must not emit noChange -> hidePicker()
        combo.value = 'nonexistent';
        expect(combo.pickerIsMounted).toBe(true)
    });
});

test.describe('Neo.form.field.Color: selection sync, swatch, construct, and boundary guards (#24900)', () => {
    const instances = [];

    async function createColorField(config={}) {
        const field = Neo.create(ColorField, {
            appName,
            displayField : 'name',
            labelPosition: 'top',
            store        : {model: ColorTestModel, data: colorRecords},
            valueField   : 'id',
            ...config
        });

        instances.push(field);
        await field.initVnode();
        field.mounted = true;

        return field
    }

    test.afterEach(() => instances.splice(0).reverse().forEach(instance => !instance.isDestroyed && instance.destroy()));

    test('afterSetValue selects the matching record (never wiping via nonexistent me.record) with picker open or closed', async () => {
        const field        = await createColorField({value: 1}),
              selectEvents = [];

        preparePicker(field);
        field.on('select', data => selectEvents.push(data));

        const {list}           = field,
              {selectionModel} = list,
              red              = field.store.get(1),
              orange           = field.store.get(2),
              blue             = field.store.get(3),
              indicator        = () => VDomUtil.find(field.vdom, field.getColorIndicatorId())?.vdom,
              iconCls          = index => list.vdom.cn[index].cn[0].cls;

        // 1. Picker closed, list already created
        expect(field.pickerIsMounted).toBe(false);
        field.value = 2;

        expect(field.value).toBe(orange);
        expect(indicator().style.backgroundColor).toBe('orange');
        expect(selectionModel.getSelection()).toEqual([list.getItemId(orange)]);
        expect(iconCls(1)).toContain('fa-check-square');
        expect(iconCls(0)).toContain('fa-square');
        expect(selectEvents).toEqual([]);

        // 2. Picker open: value change syncs once without double-selection or closing picker
        field.showPicker();
        expect(field.pickerIsMounted).toBe(true);

        let   selectCalls = 0;
        const origSelect  = selectionModel.select.bind(selectionModel);

        selectionModel.select = (...args) => {
            selectCalls++;
            return origSelect(...args)
        };

        field.value = 3;

        expect(selectCalls, 'picker-open value change invokes selectionModel.select once').toBe(1);
        expect(field.value).toBe(blue);
        expect(indicator().style.backgroundColor).toBe('blue');
        expect(selectionModel.getSelection()).toEqual([list.getItemId(blue)]);
        expect(iconCls(2)).toContain('fa-check-square');
        expect(iconCls(1)).toContain('fa-square');
        expect(field.pickerIsMounted).toBe(true);
        expect(selectEvents).toEqual([]);

        // 3. Clearing value while picker open deselects and restores fa-square icon
        field.value = null;

        expect(indicator().style.backgroundColor).toBeNull();
        expect(selectionModel.getSelection()).toEqual([]);
        expect(iconCls(2)).toContain('fa-square');
        expect(field.pickerIsMounted).toBe(true);

        // 4. Simulated user selection via onListItemSelectionChange preserves list selection
        await field.onListItemSelectionChange({selection: [list.getItemId(red)]});

        expect(field.value).toBe(red);
        expect(indicator().style.backgroundColor).toBe('red');
        expect(selectionModel.getSelection()).toEqual([list.getItemId(red)]);
        expect(selectEvents).toHaveLength(1)
    });

    test('afterSetValue works with custom model keyProperty, colorField, and useInternalId: false', async () => {
        const field = await createColorField({
            colorField  : 'hex',
            displayField: 'name',
            listConfig  : {
                module            : ColorList,
                colorField        : '@config:colorField',
                colorFormatter    : '@config:colorFormatter',
                silentSelectUpdate: true,
                useInternalId     : false
            },
            store     : {keyProperty: 'code', model: CustomKeyColorModel, data: customKeyRecords},
            value     : 'r',
            valueField: 'code'
        });

        preparePicker(field);

        const {list}           = field,
              {selectionModel} = list,
              emerald          = field.store.get('g'),
              indicator        = VDomUtil.find(field.vdom, field.getColorIndicatorId())?.vdom;

        expect(indicator.style.backgroundColor).toBe('#dc143c');

        field.value = 'g';

        expect(field.value).toBe(emerald);
        expect(indicator.style.backgroundColor).toBe('#50c878');
        expect(selectionModel.getSelection()).toEqual([`${list.id}__g`]);
        expect(list.vdom.cn[1].cn[0].cls).toContain('fa-check-square')
    });

    test('construct does not throw when triggers is empty and inputWrapper is absent', async () => {
        const field = await createColorField({clearable: false, triggers: []});

        expect(VDomUtil.find(field.vdom, field.getInputWrapperId())).toBeNull();
        expect(VDomUtil.find(field.vdom, field.getColorIndicatorId())).toBeNull()
    });

    test('onSelectPostLastItem and onSelectPreFirstItem refresh boundary items without calling missing super methods', async () => {
        const field = await createColorField();

        preparePicker(field);
        const {list} = field;
        list.vdom.cn[0] = null;
        list.vdom.cn[2] = null;

        expect(() => field.onSelectPreFirstItem()).not.toThrow();
        expect(list.vdom.cn[0]?.id).toBe(list.getItemId(field.store.getAt(0)));

        expect(() => field.onSelectPostLastItem()).not.toThrow();
        expect(list.vdom.cn[2]?.id).toBe(list.getItemId(field.store.getAt(2)))
    });

    test('onSelectPostLastItem and onSelectPreFirstItem guard missing list or empty store', async () => {
        const field = await createColorField();

        expect(field.list).toBeNull();
        expect(() => field.onSelectPostLastItem()).not.toThrow();
        expect(() => field.onSelectPreFirstItem()).not.toThrow();

        preparePicker(field);
        field.store.clear();
        expect(field.list.store.getCount()).toBe(0);
        expect(() => field.onSelectPostLastItem()).not.toThrow();
        expect(() => field.onSelectPreFirstItem()).not.toThrow()
    });
});

test.describe('Neo.list.Color: onSelect focus guard and icon selection state (#24900)', () => {
    let list;

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    test('onSelect does not call focus(undefined) on empty items and focuses first item when non-empty', () => {
        list = Neo.create(ColorList, {
            appName,
            store: {model: ColorTestModel, data: colorRecords}
        });

        const focusCalls = [];

        list.focus = target => focusCalls.push(target);

        list.onSelect([]);
        expect(focusCalls, 'empty items must never invoke focus(undefined)').toHaveLength(0);

        list.onSelect();
        list.onSelect(null);
        expect(focusCalls, 'missing items must never invoke focus(undefined)').toHaveLength(0);

        const firstItemId = list.getItemId(list.store.getAt(0));

        list.onSelect([firstItemId]);
        expect(focusCalls).toStrictEqual([firstItemId]);

        list.silentSelect = true;
        list.onSelect([firstItemId]);
        expect(focusCalls, 'silentSelect suppresses focus').toStrictEqual([firstItemId]);

        // Selecting an item then clearing via selectionModel.select([]) must not focus undefined
        list.silentSelect = false;
        list.selectionModel.select(list.store.getAt(1));
        focusCalls.length = 0;

        list.selectionModel.select([]);
        expect(focusCalls, 'clearing selection via select([]) must not call focus(undefined)').toHaveLength(0)
    });

    test('createItemContent marks selected item with fa-check-square under default useInternalId', () => {
        list = Neo.create(ColorList, {
            appName,
            store: {model: ColorTestModel, data: colorRecords}
        });

        expect(list.useInternalId).toBe(true);

        list.selectionModel.select(list.store.getAt(1));

        expect(list.vdom.cn[0].cn[0].cls).toContain('fa-square');
        expect(list.vdom.cn[1].cn[0].cls).toContain('fa-check-square');
        expect(list.vdom.cn[2].cn[0].cls).toContain('fa-square')
    })
});
