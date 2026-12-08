import {setup} from '../../setup.mjs';

const appName = 'ClockUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Clock          from '../../../../src/component/Clock.mjs';

class PresetClock extends Clock {
    static config = {
        className: 'Test.Unit.Component.Clock.PresetClock',
        fontSize : 8
    }
}
PresetClock = Neo.setupClass(PresetClock);

class FixedTwentyClock extends Clock {
    static config = {
        className: 'Test.Unit.Component.Clock.FixedTwentyClock',
        fontSize : 20
    }
}
FixedTwentyClock = Neo.setupClass(FixedTwentyClock);

test.describe('Neo.component.Clock fontSize resolution', () => {
    test('preserves a registered subclass declared fontSize with and without numeric size overrides', () => {
        const scaledPreset  = Neo.create(PresetClock, {appName, size: 110}),
              defaultPreset = Neo.create(PresetClock, {appName}),
              fixedTwenty   = Neo.create(FixedTwentyClock, {appName, size: 110});

        try {
            expect(scaledPreset.fontSize).toBe(8);
            expect(scaledPreset.style.fontSize).toBe('8px');
            expect(defaultPreset.fontSize).toBe(8);
            expect(defaultPreset.style.fontSize).toBe('8px');
            expect(fixedTwenty.fontSize).toBe(20);
            expect(fixedTwenty.style.fontSize).toBe('20px')
        } finally {
            scaledPreset.destroy();
            defaultPreset.destroy();
            fixedTwenty.destroy()
        }
    });

    test('scales plain Clock fontSize proportionally from numeric size while preserving explicit instance and runtime values', () => {
        const plainDefault  = Neo.create(Clock, {appName}),
              plainScaled   = Neo.create(Clock, {appName, size: 110}),
              plainExplicit = Neo.create(Clock, {appName, size: 110, fontSize: 8}),
              plainNullSize = Neo.create(Clock, {appName, size: null});

        try {
            expect(plainDefault.fontSize).toBe(20);
            expect(plainDefault.style.fontSize).toBe('20px');
            expect(plainScaled.fontSize).toBe(4.4);
            expect(plainScaled.style.fontSize).toBe('4.4px');
            expect(plainExplicit.fontSize).toBe(8);
            expect(plainExplicit.style.fontSize).toBe('8px');
            expect(plainNullSize.fontSize).toBe(20);
            expect(plainNullSize.style.fontSize).toBe('20px');

            plainScaled.fontSize = 12;
            plainScaled.size     = 200;
            expect(plainScaled.fontSize).toBe(12);
            expect(plainScaled.style.fontSize).toBe('12px');

            plainScaled.fontSize = null;
            expect(plainScaled.fontSize).toBe(8);
            expect(plainScaled.style.fontSize).toBe('8px')
        } finally {
            plainDefault.destroy();
            plainScaled.destroy();
            plainExplicit.destroy();
            plainNullSize.destroy()
        }
    })
});
