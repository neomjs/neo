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
import FloatingAction        from '../../../../src/button/FloatingAction.mjs';
import MenuButton            from '../../../../src/button/Menu.mjs';
import SplitButton           from '../../../../src/button/Split.mjs';
import ToggleOperatorsButton from '../../../../src/filter/ToggleOperatorsButton.mjs';
import AddColumnButton       from '../../../../src/gantt/AddColumnButton.mjs';
import TabHeaderButton       from '../../../../src/tab/header/Button.mjs';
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

    test('opted-in subclasses preserve untoned fallback, reconcile neo-button-<ui> while toned, and restore original cls on clear', async () => {
        // 1. Pre-change default Gantt AddColumnButton (ui: 'ghost', tone: null)
        const defaultAddCol = Neo.create(AddColumnButton, {appName});

        await defaultAddCol.initVnode();
        defaultAddCol.mounted = true;

        const defaultCls = [...defaultAddCol.cls];
        expect(defaultAddCol.cls, 'untoned default AddColumnButton retains subclass ghost cls').toContain('neo-gantt-add-column-button-ghost');
        expect(defaultAddCol.cls, 'untoned default AddColumnButton omits neo-button-ghost').not.toContain('neo-button-ghost');

        await defaultAddCol.set({tone: 'danger'});
        expect(defaultAddCol.cls, 'toned default AddColumnButton adds neo-button-ghost').toContain('neo-button-ghost');
        expect(defaultAddCol.cls, 'toned default AddColumnButton retains subclass ghost cls').toContain('neo-gantt-add-column-button-ghost');
        expect(defaultAddCol.cls, 'toned default AddColumnButton adds neo-tone-danger').toContain('neo-tone-danger');

        await defaultAddCol.set({ui: 'primary'});
        expect(defaultAddCol.cls).toContain('neo-gantt-add-column-button-primary');
        expect(defaultAddCol.cls).toContain('neo-button-primary');
        expect(defaultAddCol.cls).not.toContain('neo-gantt-add-column-button-ghost');
        expect(defaultAddCol.cls).not.toContain('neo-button-ghost');
        expect(defaultAddCol.cls).toContain('neo-tone-danger');

        await defaultAddCol.set({tone: null, ui: 'ghost'});
        expect([...defaultAddCol.cls].sort(), 'cleared default AddColumnButton restores exact untoned cls').toEqual([...defaultCls].sort());
        defaultAddCol.destroy();

        // 2. Untoned ui: 'primary' across all three opted-in subclasses -> tone -> swap ui -> clear tone
        for (const [label, Cls, ntype, extra] of [
            ['ActionButton',          ActionButton,          'toolbar-action-button',       {text: 'Delete'}],
            ['ToggleOperatorsButton', ToggleOperatorsButton, 'filter-toggleoperatorsbutton', {}],
            ['AddColumnButton',       AddColumnButton,       'gantt-add-column-button',     {}]
        ]) {
            const instance = Neo.create(Cls, {
                appName,
                ui: 'primary',
                ...extra
            });

            await instance.initVnode();
            instance.mounted = true;

            const untonedCls = [...instance.cls];
            expect(instance.cls, `${label} untoned keeps subclass primary class`).toContain(`neo-${ntype}-primary`);
            expect(instance.cls, `${label} untoned omits neo-button-primary`).not.toContain('neo-button-primary');

            await instance.set({tone: 'danger'});
            expect(instance.cls, `${label} toned primary adds neo-button-primary`).toContain('neo-button-primary');
            expect(instance.cls, `${label} toned primary keeps subclass primary class`).toContain(`neo-${ntype}-primary`);
            expect(instance.cls, `${label} toned primary adds tone class`).toContain('neo-tone-danger');

            await instance.set({ui: 'secondary'});
            expect(instance.cls, `${label} swaps neo-button-secondary`).toContain('neo-button-secondary');
            expect(instance.cls, `${label} swaps subclass secondary class`).toContain(`neo-${ntype}-secondary`);
            expect(instance.cls, `${label} drops prior neo-button-primary`).not.toContain('neo-button-primary');
            expect(instance.cls, `${label} preserves tone class`).toContain('neo-tone-danger');

            await instance.set({ui: null});
            expect(instance.cls, `${label} clears neo-button-secondary on null ui`).not.toContain('neo-button-secondary');
            expect(instance.cls, `${label} retains tone on null ui`).toContain('neo-tone-danger');

            await instance.set({tone: 'warning', ui: 'primary'});
            expect(instance.cls).toContain('neo-button-primary');
            expect(instance.cls).toContain(`neo-${ntype}-primary`);
            expect(instance.cls).toContain('neo-tone-warning');

            await instance.set({tone: null});
            expect([...instance.cls].sort(), `${label} clearing tone restores exact untoned cls`).toEqual([...untonedCls].sort());
            expect(instance.cls, `${label} clearing tone removes neo-button-primary`).not.toContain('neo-button-primary');

            // Simultaneous ui swap + tone clear must leave zero mirrored neo-button-* classes
            await instance.set({tone: 'info', ui: 'primary'});
            await instance.set({tone: null, ui: 'secondary'});
            expect(instance.cls).toContain(`neo-${ntype}-secondary`);
            expect(instance.cls.filter(cls => cls.startsWith('neo-button-'))).toEqual([]);
            expect(instance.cls.filter(cls => cls.startsWith('neo-tone-'))).toEqual([]);

            instance.destroy()
        }

        // 3. Self-painted subclasses remain outside the mapping even when both ui and tone are set
        for (const [label, Cls, ntype] of [
            ['FloatingAction',  FloatingAction,  'floating-action-button'],
            ['TabHeaderButton', TabHeaderButton, 'tab-header-button']
        ]) {
            const instance = Neo.create(Cls, {
                appName,
                text: 'Self',
                tone: 'danger',
                ui  : 'primary'
            });

            await instance.initVnode();
            expect(instance.mapToneUiCls, `${label} stays opted out`).toBe(false);
            expect(instance.cls, `${label} keeps subclass ui class`).toContain(`neo-${ntype}-primary`);
            expect(instance.cls, `${label} never mirrors neo-button-primary`).not.toContain('neo-button-primary');

            instance.destroy()
        }
    })
});
