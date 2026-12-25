import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TidewatchDispatchUnit'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Ledger         from '../../../../examples/tidewatch/Ledger.mjs';
import SchedulePane   from '../../../../examples/tidewatch/SchedulePane.mjs';

test('filing never transiently validates a removed native slot', async () => {
    Ledger.snapshot = {revision: 0, start: 510};
    const pane = Neo.create(SchedulePane, {appName: 'TidewatchDispatchUnit'});
    try {
        await pane.ready();
        const slot         = pane.getReference('slot'),
              validate     = slot.validate,
              observations = [];
        await slot.ready();
        pane.onSelectStart({value: 505});
        expect(slot.value).toBe(505);
        slot.validate = function(...args) {
            const result = validate.apply(this, args);
            observations.push({value: this.value, error: this.error, invalid: this.cls.includes('neo-invalid')});
            return result
        };
        pane.onFile();
        expect(Ledger.snapshot).toEqual({revision: 1, start: 505});
        expect(slot.value).toBeNull();
        expect(observations.length).toBeGreaterThan(0);
        expect(observations.filter(({invalid}) => invalid)).toEqual([])
    } finally {
        pane.destroy();
        Ledger.snapshot = {revision: 0, start: 510}
    }
});

test('a rejected stale filing keeps the draft available for discard', async () => {
    Ledger.snapshot = {revision: 0, start: 510};
    const pane = Neo.create(SchedulePane, {appName: 'TidewatchDispatchUnit'});
    try {
        await pane.ready();
        pane.onSelectStart({value: 505});
        Ledger.advance();
        pane.onFile();
        expect(Ledger.snapshot).toEqual({revision: 1, start: 510});
        expect(pane.getReference('slot').value).toBe(505);
        expect(pane.getReference('status').text).toContain('Discard this stale draft');
        expect(pane.getReference('file').disabled).toBe(true);
        expect(pane.getReference('discard').disabled).toBe(false);
        pane.onDiscard();
        expect(pane.getReference('slot').value).toBeNull()
    } finally {
        pane.destroy();
        Ledger.snapshot = {revision: 0, start: 510}
    }
});
