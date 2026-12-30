import {setup} from '../../../setup.mjs';

const appName = 'TextToConfigTest';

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
import NumberField     from '../../../../../src/form/field/Number.mjs';
import SpinUpDown      from '../../../../../src/form/field/trigger/SpinUpDown.mjs';
import TextField       from '../../../../../src/form/field/Text.mjs';
import TriggerBase     from '../../../../../src/form/field/trigger/Base.mjs';
import CopyToClipboard from '../../../../../src/form/field/trigger/CopyToClipboard.mjs';

/**
 * @summary A saved text field says its label and value, not its inner parts.
 */
test.describe('Saved text field config', () => {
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

    test('a plain field says only what somebody wrote, and nothing is unrepresentable', () => {
        const field   = create({module: TextField, labelText: 'Name', value: 'x'}),
              missing = [],
              data    = field.toConfig({missing});

        expect(JSON.parse(JSON.stringify(data))).toEqual({className: TextField.config.className, labelText: 'Name', value: 'x'});
        expect(missing, 'the AC-1 falsifier reads the array the call mutates').toEqual([]);
        expect(data).not.toHaveProperty('missing')
    });

    test('a number field with triggerPosition sides says that and no triggers, and its arrows count', () => {
        const field = create({module: NumberField, triggerPosition: 'sides', value: 3});
        const data  = save(field);

        expect(data.triggerPosition).toBe('sides');
        expect(data).not.toHaveProperty('triggers');

        const rebuilt = create({...data, appName});

        expect(rebuilt.triggers.filter(trigger => ['spinup', 'spindown'].includes(trigger.type)).map(trigger => trigger.type), 'both arrows stand on their sides').toEqual(['spindown', 'spinup']);
        expect(rebuilt.toConfig({missing: []}).triggers, 'the save still says no triggers').toBeUndefined();

        rebuilt.getTrigger('spinup').onTriggerClick({});
        expect(rebuilt.value, 'the up arrow counts').toBe(4);

        rebuilt.getTrigger('spindown').onTriggerClick({});
        expect(rebuilt.value, 'the down arrow counts').toBe(3)
    });

    test('a spin trigger somebody supplied survives the save', () => {
        const field = create({module: NumberField, value: 5, triggers: [{module: SpinUpDown, weight: 99}]});
        const data  = save(field);

        expect(data.triggers, 'only the authored arrow is in the save').toHaveLength(1);
        expect(data.triggers[0].className).toBe(SpinUpDown.config.className);
        expect(data.triggers[0].weight).toBe(99);

        const rebuilt = create({...data, appName});

        expect(rebuilt.getTrigger('spinupdown')?.weight).toBe(99)
    });

    test('a trigger somebody added comes back once, with its handler, as a module and as an ntype', () => {
        for (const variant of [
            {module: TriggerBase, iconCls: 'fa fa-star', handler: 'onStar', type: 'custom'},
            {ntype: 'trigger', iconCls: 'fa fa-star', handler: 'onStar', type: 'custom'}
        ]) {
            const field = create({module: TextField, labelText: 'Name', value: 'x', triggers: [variant]});
            const data  = save(field);

            expect(data.triggers).toHaveLength(1);
            expect(data.triggers[0].handler).toBe('onStar');
            expect(data.triggers[0].iconCls).toBe('fa fa-star');

            const rebuilt = create({...data, appName});
            const kept    = rebuilt.triggers.filter(trigger => trigger.type === 'custom');

            expect(kept, 'the own trigger stands again').toHaveLength(1);
            expect(kept[0].handler).toBe('onStar');

            if (variant.module) {
                expect(kept[0].id, 'the id follows the trigger type').toBe(rebuilt.id + '-trigger-custom')
            }
        }
    });

    test('two distinct custom triggers stay distinct through a save', () => {
        const field = create({module: TextField, labelText: 'Name', value: 'x', triggers: [
            {module: TriggerBase, type: 'star', handler: 'onStar', iconCls: 'fa fa-star'},
            {module: TriggerBase, type: 'bell', handler: 'onBell', iconCls: 'fa fa-bell'}
        ]});
        const data = save(field);

        expect(data.triggers.map(trigger => trigger.handler), 'nothing collapses into one').toEqual(['onStar', 'onBell']);

        const rebuilt = create({...data, appName});

        expect(rebuilt.getTrigger('star').handler).toBe('onStar');
        expect(rebuilt.getTrigger('bell').handler).toBe('onBell')
    });

    test('a copy button keeps its ntype, comes back without hidden, and answers the pointer', () => {
        const field = create({module: TextField, labelText: 'Name', value: 'x', triggers: [
            {module: CopyToClipboard}
        ]});
        const data = save(field);

        expect(data.triggers).toHaveLength(1);
        expect(data.triggers[0]).not.toHaveProperty('hidden');

        const rebuilt = create({...data, appName});
        const copy    = rebuilt.triggers.find(trigger => trigger.type === 'copyToClipboard');

        expect(copy.ntype, 'the subclass ntype survives the round trip').toBe('trigger-copytoclipboard');
        expect(copy.hidden, 'hidden while the pointer is away').toBe(true);

        copy.onMouseEnter();
        expect(copy.hidden, 'shows up when the pointer is over the field').toBe(false);

        copy.onMouseLeave();
        expect(copy.hidden, 'hides again when the pointer leaves').toBe(true)
    });

    test('a rebuilt field takes a new value and a new label position', () => {
        const field   = create({module: TextField, labelText: 'Name', value: 'x'}),
              data    = save(field),
              rebuilt = create({...data, appName});

        rebuilt.value = 'y';
        expect(rebuilt.inputValue, 'the input shows the new value').toBe('y');

        rebuilt.labelPosition = 'top';
        expect(rebuilt.cls.includes('label-top'), 'the label moved').toBe(true)
    })
});
