import {setup} from '../../setup.mjs';

const appName = 'ButtonToneUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../src/Neo.mjs';
import * as core             from '../../../../src/core/_export.mjs';
import Button                from '../../../../src/button/Base.mjs';
import MenuButton            from '../../../../src/button/Menu.mjs';
import SplitButton           from '../../../../src/button/Split.mjs';
import ToggleOperatorsButton from '../../../../src/filter/ToggleOperatorsButton.mjs';
import AddColumnButton       from '../../../../src/gantt/AddColumnButton.mjs';
import ActionButton          from '../../../../src/toolbar/ActionButton.mjs';

test.describe('Neo.button.Base#tone_ and subclass parity (Node.js)', () => {
    test('accepts valid tones, swaps reactively, clears on null, and rejects invalid values', async () => {
        const button = Neo.create(Button, {
            appName,
            text: 'Delete',
            tone: 'danger',
            ui  : 'primary'
        });

        let {vnode} = await button.initVnode();
        button.mounted = true;

        expect(Button.tones).toEqual([null, 'danger', 'warning', 'success', 'info']);
        expect(button.tone).toBe('danger');
        expect(vnode.className).toContain('neo-tone-danger');
        expect(vnode.className).toContain('neo-button-primary');

        for (const tone of ['warning', 'success', 'info']) {
            ({vnode} = await button.set({tone}));
            expect(button.tone).toBe(tone);
            expect(vnode.className).toContain(`neo-tone-${tone}`);
            expect(vnode.className.filter(cls => cls.startsWith('neo-tone-'))).toEqual([`neo-tone-${tone}`])
        }

        const error = console.error;
        console.error = () => {};
        button.tone   = 'critical';
        console.error = error;

        expect(button.tone).toBe('info');
        expect(button.cls).toContain('neo-tone-info');
        expect(button.cls).not.toContain('neo-tone-critical');

        ({vnode} = await button.set({tone: null}));
        expect(button.tone).toBeNull();
        expect(vnode.className.filter(cls => cls.startsWith('neo-tone-'))).toEqual([]);
        expect(vnode.className).toContain('neo-button-primary');

        button.destroy()
    });

    test('keeps tone orthogonal to ui, size, and the inner .neo-button-text node', async () => {
        const button = Neo.create(Button, {
            appName,
            size: 'large',
            text: 'Remove',
            tone: 'danger',
            ui  : 'secondary'
        });

        let {vnode} = await button.initVnode();
        button.mounted = true;

        expect(vnode.className).toContain('neo-button-secondary');
        expect(vnode.className).toContain('neo-size-large');
        expect(vnode.className).toContain('neo-tone-danger');
        expect(vnode.childNodes[0].className).toEqual(['neo-button-text']);
        expect(vnode.childNodes[0].textContent).toBe('Remove');

        ({vnode} = await button.set({ui: null}));
        expect(vnode.className).toContain('neo-tone-danger');
        expect(vnode.className).toContain('neo-size-large');
        expect(vnode.className).not.toContain('neo-button-secondary');

        ({vnode} = await button.set({tone: 'warning', ui: 'ghost'}));
        expect(vnode.className).toContain('neo-button-ghost');
        expect(vnode.className).toContain('neo-tone-warning');
        expect(vnode.childNodes[0].className).toEqual(['neo-button-text']);

        button.destroy()
    });

    test('Split and Menu forward tone on construction, respect triggerButtonConfig.tone, and update reactively', async () => {
        const split = Neo.create(SplitButton, {
            appName,
            text: 'Delete all',
            tone: 'danger',
            ui  : 'primary'
        });

        await split.initVnode();
        split.mounted = true;

        expect(split.cls).toContain('neo-tone-danger');
        expect(split.triggerButton.tone).toBe('danger');
        expect(split.triggerButton.cls).toContain('neo-tone-danger');

        await split.set({tone: 'warning'});
        expect(split.cls).toContain('neo-tone-warning');
        expect(split.cls).not.toContain('neo-tone-danger');
        expect(split.triggerButton.tone).toBe('warning');
        expect(split.triggerButton.cls).toContain('neo-tone-warning');
        expect(split.triggerButton.cls).not.toContain('neo-tone-danger');

        await split.set({tone: null});
        expect(split.cls.filter(cls => cls.startsWith('neo-tone-'))).toEqual([]);
        expect(split.triggerButton.tone).toBeNull();
        expect(split.triggerButton.cls.filter(cls => cls.startsWith('neo-tone-'))).toEqual([]);

        const overridden = Neo.create(SplitButton, {
            appName,
            text               : 'Archive',
            tone               : 'danger',
            triggerButtonConfig: {tone: 'info'},
            ui                 : 'primary'
        });

        expect(overridden.tone).toBe('danger');
        expect(overridden.triggerButton.tone).toBe('info');
        expect(overridden.triggerButton.cls).toContain('neo-tone-info');

        const clearedTrigger = Neo.create(SplitButton, {
            appName,
            text               : 'Archive',
            tone               : 'danger',
            triggerButtonConfig: {tone: null}
        });

        expect(clearedTrigger.tone).toBe('danger');
        expect(clearedTrigger.triggerButton.tone).toBeNull();

        const menuBtn = Neo.create(MenuButton, {
            appName,
            text: 'Actions',
            tone: 'success',
            ui  : 'secondary'
        });

        expect(menuBtn.tone).toBe('success');
        expect(menuBtn.triggerButton.tone).toBe('success');
        menuBtn.tone = 'info';
        expect(menuBtn.triggerButton.tone).toBe('info');

        split.destroy();
        overridden.destroy();
        clearedTrigger.destroy();
        menuBtn.destroy()
    });

    test('ActionButton, ToggleOperatorsButton, and AddColumnButton stamp neo-button-<ui> alongside neo-tone-<tone>', async () => {
        const actionBtn = Neo.create(ActionButton, {
                  appName,
                  text: 'Delete',
                  tone: 'danger',
                  ui  : 'primary'
              }),
              toggleBtn = Neo.create(ToggleOperatorsButton, {
                  appName,
                  tone: 'warning',
                  ui  : 'primary'
              }),
              addColBtn = Neo.create(AddColumnButton, {
                  appName,
                  tone: 'danger',
                  ui  : 'primary'
              });

        for (const [label, instance, expectedTone] of [
            ['ActionButton',          actionBtn, 'danger'],
            ['ToggleOperatorsButton', toggleBtn, 'warning'],
            ['AddColumnButton',       addColBtn, 'danger']
        ]) {
            const {vnode} = await instance.initVnode();
            instance.mounted = true;

            expect(vnode.className, `${label} primary class`).toContain('neo-button-primary');
            expect(vnode.className, `${label} tone class`).toContain(`neo-tone-${expectedTone}`);

            await instance.set({ui: 'secondary'});
            expect(instance.cls, `${label} swaps ui class`).toContain('neo-button-secondary');
            expect(instance.cls, `${label} removes prior ui class`).not.toContain('neo-button-primary');
            expect(instance.cls, `${label} preserves tone class`).toContain(`neo-tone-${expectedTone}`);

            await instance.set({ui: null});
            expect(instance.cls, `${label} clears ui class`).not.toContain('neo-button-secondary');
            expect(instance.cls, `${label} retains tone on null ui`).toContain(`neo-tone-${expectedTone}`);

            instance.destroy()
        }

        const defaultAddCol = Neo.create(AddColumnButton, {appName});
        expect(defaultAddCol.cls, 'AddColumnButton default ui: ghost stamps neo-button-ghost').toContain('neo-button-ghost');
        defaultAddCol.destroy()
    })
});
