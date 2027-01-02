/**
 * @file test/playwright/unit/dialog/ClsState.spec.mjs
 * @summary Pins that the state-derived `neo-maximized` and `neo-modal` classes of a `Neo.dialog.Base`
 * survive later `cls` writes, which rebuild `vdom.cls` from `getBaseClass()`.
 */
import {setup} from '../../setup.mjs';

const appName = 'DialogClsStateTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, useVdomWorker: false},
    appConfig: {name: appName}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Dialog         from '../../../../src/dialog/Base.mjs';

test.describe('Neo.dialog.Base cls state', () => {
    test('AC-1: maximized + modal classes survive a cls write', () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true, modal: true});

        expect(dialog.vdom.cls).toContain('neo-maximized');
        expect(dialog.vdom.cls).toContain('neo-modal');

        dialog.cls = [...dialog.cls, 'my-class'];

        expect(dialog.vdom.cls).toContain('my-class');
        expect(dialog.vdom.cls).toContain('neo-maximized');
        expect(dialog.vdom.cls).toContain('neo-modal');

        dialog.destroy()
    });

    test('AC-2: toggling maximized + modal off removes the classes', () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true, modal: true});

        dialog.maximized = false;
        dialog.modal     = false;
        dialog.cls       = [...dialog.cls, 'my-class'];

        expect(dialog.vdom.cls).not.toContain('neo-maximized');
        expect(dialog.vdom.cls).not.toContain('neo-modal');

        dialog.destroy()
    });

    test('cls replaced wholesale keeps state classes', () => { const dialog = Neo.create({module: Dialog, appName, maximized: true, modal: true}); dialog.cls = ['replaced']; expect(dialog.vdom.cls).toContain('replaced'); expect(dialog.vdom.cls).toContain('neo-maximized'); expect(dialog.vdom.cls).toContain('neo-modal'); dialog.destroy() });
    test('AC-3: first call does not animate', () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true});

        expect(dialog.vdom.cls).not.toContain('animated-hiding-showing');

        dialog.destroy()
    })
});
