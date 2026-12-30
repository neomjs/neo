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
import * as core       from '../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';
import NumberField     from '../../../../../src/form/field/Number.mjs';
import TextField       from '../../../../../src/form/field/Text.mjs';
import TriggerBase     from '../../../../../src/form/field/trigger/Base.mjs';
import CopyToClipboard from '../../../../../src/form/field/trigger/CopyToClipboard.mjs';

/**
 * @summary A saved text field says its label and value, not its inner parts.
 */
test.describe('Saved text field config (#25339)', () => {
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

    test('a plain field says only what somebody wrote', () => {
        const field = create({module: TextField, labelText: 'Name', value: 'x'});

        expect(save(field)).toEqual({className: TextField.config.className, labelText: 'Name', value: 'x'});
        expect(save(field).missing ?? [], 'nothing is unrepresentable here').toEqual([])
    });

    test('a number field with triggerPosition sides says that and no triggers', () => {
        const field = create({module: NumberField, triggerPosition: 'sides', value: 3});
        const data  = save(field);

        expect(data.triggerPosition).toBe('sides');
        expect(data).not.toHaveProperty('triggers');

        const rebuilt = create({...data, appName});

        expect(rebuilt.triggers.filter(trigger => ['spinup', 'spindown'].includes(trigger.type)).map(trigger => trigger.type), 'both arrows stand on their sides').toEqual(['spindown', 'spinup']);
        expect(rebuilt.toConfig({missing: []}).triggers, 'the save still says no triggers').toBeUndefined()
    });

    test('a trigger somebody added comes back once, with its handler and id', () => {
        const star = {module: TriggerBase, iconCls: 'fa fa-star', handler: 'onStar', type: 'custom'};

        for (const variant of [{...star}, {...star, ntype: 'trigger'}]) {
            const field = create({module: TextField, labelText: 'Name', value: 'x', triggers: [variant]});
            const data  = save(field);

            expect(data.triggers).toHaveLength(1);
            expect(data.triggers[0].handler).toBe('onStar');
            expect(data.triggers[0].iconCls).toBe('fa fa-star');

            const rebuilt = create({...data, appName});
            const kept    = rebuilt.triggers.filter(trigger => trigger.type === 'custom');

            expect(kept, 'the own trigger stands again').toHaveLength(1);
            expect(kept[0].id, 'the id follows the field, not a generated one').toBe(rebuilt.id + '-trigger-base')
        }
    });

    test('a copy button comes back without hidden and shows up on hover', () => {
        const field = create({module: TextField, labelText: 'Name', value: 'x', triggers: [
            {module: CopyToClipboard}
        ]});
        const data = save(field);

        expect(data.triggers).toHaveLength(1);
        expect(data.triggers[0]).not.toHaveProperty('hidden');

        const rebuilt = create({...data, appName});
        const copy    = rebuilt.triggers.find(trigger => trigger.type === 'copyToClipboard');

        expect(copy.hidden, 'hidden while the pointer is away').toBe(true)
    });

    test('a rebuilt field takes a new value and a new label position', () => {
        const field   = create({module: TextField, labelText: 'Name', value: 'x'});
        const data    = save(field);
        const rebuilt = create({...data, appName});

        rebuilt.value = 'y';
        expect(rebuilt.inputValue, 'the input shows the new value').toBe('y');

        rebuilt.labelPosition = 'top';
        expect(rebuilt.cls.includes('label-top'), 'the label moved').toBe(true)
    })
});
