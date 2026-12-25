import {setup} from '../../../../setup.mjs';

const appName = 'TimeTriggerTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useVdomWorker          : false,
        useWorkerManager       : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Time           from '../../../../../../src/form/field/trigger/Time.mjs';

/**
 * @summary Constructing the Time trigger with appName, value, or windowId must not crash before the clock exists
 */
test.describe('form.field.trigger.Time construct', () => {
    test('constructs with appName, value and windowId', () => {
        const trigger = Neo.create(Time, {
            appName,
            value   : '10:30',
            windowId: 1
        });

        expect(trigger.clock).toBeTruthy();
        expect(trigger.clock.appName).toBe(appName);
        expect(trigger.clock.time).toBe('10:30');
        expect(trigger.clock.windowId).toBe(1);

        trigger.value = '11:45';
        expect(trigger.clock.time).toBe('11:45');

        trigger.windowId = 2;
        expect(trigger.clock.windowId).toBe(2);

        trigger.destroy();
    });
});
