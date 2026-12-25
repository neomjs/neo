/**
 * @file test/playwright/unit/dialog/ClsState.spec.mjs
 * @summary Pins that the state-derived `neo-maximized` and `neo-modal` classes of a `Neo.dialog.Base`
 * survive later `cls` writes, which rebuild `vdom.cls` from `getBaseClass()` (#24842).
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

test.describe('dialog cls state (#24842)', () => {
    test('maximized and modal survive a cls write', async () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true, modal: true});

        expect(dialog.vdom.cls).toContain('neo-maximized');
        expect(dialog.vdom.cls).toContain('neo-modal');

        dialog.cls = [...dialog.cls, 'my-class'];

        expect(dialog.vdom.cls).toContain('my-class');
        expect(dialog.vdom.cls).toContain('neo-maximized');
        expect(dialog.vdom.cls).toContain('neo-modal');

        dialog.destroy()
    });

    test('toggling maximized and modal off removes the classes', async () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true, modal: true});

        dialog.maximized = false;
        dialog.modal     = false;
        dialog.cls       = [...dialog.cls, 'my-class'];

        expect(dialog.vdom.cls).not.toContain('neo-maximized');
        expect(dialog.vdom.cls).not.toContain('neo-modal');

        dialog.destroy()
    });

    test('first call does not animate', async () => {
        const dialog = Neo.create({module: Dialog, appName, maximized: true});

        expect(dialog.vdom.cls).not.toContain('animated-hiding-showing');

        dialog.destroy()
    })
});
