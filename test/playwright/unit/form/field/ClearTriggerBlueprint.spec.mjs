import {setup} from '../../../setup.mjs';

const appName = 'ClearTriggerBlueprintTest';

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

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import DateField       from '../../../../../src/form/field/Date.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';
import NumberField     from '../../../../../src/form/field/Number.mjs';
import TextField       from '../../../../../src/form/field/Text.mjs';

const clearTriggers = field => (field.triggers || []).filter(trigger => trigger.type === 'clear');

test.describe('Saved form field Clear triggers (#25330)', () => {
    let fields = [],
        addedDomEventsStub;

    const create = config => {
        const field = Neo.create({...config, appName});

        fields.push(field);
        return field
    };

    const save = field => JSON.parse(JSON.stringify(field.toConfig({missing: []})));

    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        addedDomEventsStub = !main.DomEvents;

        if (addedDomEventsStub) {
            main.DomEvents = {registerDisabledInputChars() {}, unregisterDisabledInputChars() {}}
        }
    });

    test.afterAll(() => {
        if (addedDomEventsStub) {
            delete Neo.ns('Neo.main', true).DomEvents
        }
    });

    test.afterEach(() => {
        fields.forEach(field => !field.isDestroyed && field.destroy());
        fields = []
    });

    [
        {className: TextField.config.className, value: 'Kai', triggers: [
            {className: 'Neo.form.field.trigger.Base', type: 'custom', iconCls: 'fa fa-plus'}
        ]},
        {className: DateField.config.className, value: '2026-12-27'},
        {className: NumberField.config.className, value: 42, useSpinButtons: true, triggerPosition: 'sides'}
    ].forEach(config => {
        test(`${config.className}: two successive saves keep one Clear trigger`, () => {
            let field  = create(config),
                counts = [];

            for (let round = 0; round <= 2; round++) {
                counts.push(clearTriggers(field).length);
                const data = save(field);

                if (round < 2) {
                    field.destroy();
                    field = create(data)
                }
            }

            expect(counts).toEqual([1, 1, 1]);
            expect(new Set(field.triggers.map(trigger => trigger.id)).size).toBe(field.triggers.length);
            expect(field.triggers.every(trigger => Neo.get(trigger.id) === trigger)).toBe(true);

            if (field instanceof NumberField) {
                expect(field.getTrigger('spindown').align).toBe('start');
                expect(field.getTrigger('spinup').align).toBe('end');
                field.getTrigger('spinup').onTriggerClick({});
                expect(field.value).toBe(43)
            } else if (field instanceof TextField && config.value === 'Kai') {
                expect(field.getTrigger('custom').iconCls).toBe('fa fa-plus');
                clearTriggers(field).at(-1).onTriggerClick({});
                expect(field.value).toBe(field.emptyValue);
                expect(field.getTrigger('custom')).not.toBeNull()
            }
        })
    });

    test('an authored Clear keeps its icon instead of gaining an automatic copy', () => {
        let field = create({className: TextField.config.className, value: 'Kai', triggers: [
            {className: 'Neo.form.field.trigger.Clear', iconCls: 'fa fa-trash', align: 'start'}
        ]});

        const data = save(field);
        field.destroy();
        field = create(data);

        expect(clearTriggers(field).map(trigger => trigger.iconCls)).toEqual(['fa fa-trash']);
        expect(clearTriggers(field)[0].align).toBe('start')
    });

    test('turning clearability off and on and replacing authored triggers does not export an automatic Clear', () => {
        const field = create({className: TextField.config.className, value: 'Kai', clearable: false});

        expect(clearTriggers(field)).toHaveLength(0);
        field.clearable = true;
        expect(clearTriggers(field)).toHaveLength(1);
        field.clearable = false;
        expect(clearTriggers(field)).toHaveLength(0);

        field.triggers = [{className: 'Neo.form.field.trigger.Base', type: 'custom', iconCls: 'fa fa-plus'}];
        field.clearable = true;

        let changes = 0;
        field.on({changeTriggers: () => changes++});

        const triggers = field.triggers.slice(),
              count    = InstanceManager.items.length,
              data     = save(field);

        expect(data.triggers.map(trigger => trigger.className)).toEqual(['Neo.form.field.trigger.Base']);
        expect(save(field)).toEqual(data);
        expect(field.triggers).toEqual(triggers);
        expect(field.triggers.every(trigger => Neo.get(trigger.id) === trigger)).toBe(true);
        expect(InstanceManager.items.length).toBe(count);
        expect(changes).toBe(0);
        field.readOnly = true;
        expect(field.getTrigger('clear').hidden).toBe(true)
    });

    test('replacing the generated Clear with an authored Clear keeps the replacement in the blueprint', () => {
        const field     = create({className: TextField.config.className, value: 'Kai'}),
              generated = field.getTrigger('clear');

        field.triggers = [{className: 'Neo.form.field.trigger.Clear', iconCls: 'fa fa-trash'}];

        expect(field.triggers).not.toContain(generated);
        expect(save(field).triggers).toMatchObject([{className: 'Neo.form.field.trigger.Clear', iconCls: 'fa fa-trash'}]);
        expect(clearTriggers(field)).toHaveLength(1)
    })
});
