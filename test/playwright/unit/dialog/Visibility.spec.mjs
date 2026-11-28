/**
 * @file test/playwright/unit/dialog/Visibility.spec.mjs
 * @summary Pins `Neo.dialog.Base` to the `component.Base` visibility contract: `show()` and `hide()` keep `hidden`
 * in step, a dialog mounts in one flight at a time, and an explicit `autoMount: false` holds.
 *
 * A kept dialog (`closeAction: 'hide'`) is reopened with `show()` by every engine example, and its owners read
 * `hidden` to know whether it is open, so `show()` must write it back to `false` before Escape hides it again. Animated
 * dialogs mount through `animateShow()`, which is a mount flight of its own. The `component.Base` side of the same
 * contract is pinned in `component/MountFlight.spec.mjs`.
 */

import {setup} from '../../setup.mjs';

const appName = 'DialogVisibilityTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Dialog         from '../../../../src/dialog/Base.mjs';
import VdomHelper     from '../../../../src/vdom/Helper.mjs';

// Imported for its side effect: `manager/Instance.mjs` assigns `Neo.get`, which teardown needs.
import '../../../../src/manager/Instance.mjs';

const tick = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));

test.describe('dialog.Base: show() and hide() follow the component.Base visibility contract', () => {
    let applyDeltas, domAccess, inserts, instances, ownMethods, removes;

    test.beforeEach(() => {
        applyDeltas = Neo.applyDeltas;
        inserts     = [];
        instances   = [];
        removes     = [];

        Neo.applyDeltas = async (windowId, deltas) => {
            for (const delta of [deltas].flat()) {
                delta.action === 'insertNode' && inserts.push(delta.id);
                delta.action === 'removeNode' && removes.push(delta.id)
            }
        };

        // setup() stands in for most of DomAccess, not for the two remotes a dialog syncs on every show and hide
        domAccess  = Neo.main.DomAccess;
        ownMethods = ['syncModalMask', 'trapFocus'].map(name => [name, Object.hasOwn(domAccess, name), domAccess[name]]);

        ownMethods.forEach(([name]) => {domAccess[name] = () => {}})
    });

    test.afterEach(() => {
        Neo.applyDeltas = applyDeltas;

        ownMethods.forEach(([name, own, method]) => {own ? domAccess[name] = method : delete domAccess[name]});

        instances.forEach(instance => !instance.isDestroyed && instance.destroy())
    });

    /**
     * @summary A hidden, unmounted dialog whose `initVnode()` stands in for a mount that lands immediately.
     * @param {Object} [config]
     * @returns {Neo.dialog.Base}
     */
    const create = config => {
        const dialog = Neo.create(Dialog, {
            appName,
            autoInitVnode: false,
            autoMount    : false,
            closeAction  : 'hide',
            draggable    : false,
            hidden       : true,
            resizable    : false,
            windowId     : 1,
            ...config
        });

        instances.push(dialog);

        return dialog
    };

    /**
     * @summary Replaces `initVnode()` with a mount that lands when the main thread confirms it.
     * @param {Neo.dialog.Base} dialog
     */
    const landingMounts = dialog => {
        dialog.initVnode = () => {
            // The confirmation is a silent write, as the real insert's
            dialog._mounted = true;
            return Promise.resolve()
        }
    };

    test('show() after hide() leaves hidden false, so Escape still closes a reopened dialog', async () => {
        const dialog = create();

        landingMounts(dialog);

        dialog.hidden = false;
        await tick();
        dialog.hide();   // the header X with closeAction 'hide'
        await tick();
        dialog.show();   // a reopen, as examples/stateProvider/dialog does
        await tick();

        expect(dialog.hidden, 'show() writes hidden').toBe(false);

        const before = removes.length;

        dialog.onKeyDownEscape();
        await tick();

        expect(removes.length - before, 'Escape removes the reopened dialog').toBe(1);
        expect(dialog.hidden).toBe(true)
    });

    test('show, hide, show while the first mount is in flight start one mount and remove nothing', () => {
        const dialog = create();
        let   mounts = 0, unmounts = 0;

        dialog.initVnode = () => {mounts++; return new Promise(() => {})};
        dialog.unmount   = () => {unmounts++};

        dialog.hidden = false;
        dialog.hidden = true;
        dialog.hidden = false;

        expect({mounts, unmounts}).toEqual({mounts: 1, unmounts: 0})
    });

    test('an animated show is one flight, and a mounted dialog is not shown again', async () => {
        const dialog = create({animateTargetId: 'dialog-visibility-opener', autoShow: false});
        let   land, shows = 0;

        dialog.animateShow = () => {
            shows++;
            return new Promise(resolve => {land = () => {dialog._mounted = true; resolve()}})
        };

        dialog.show();
        dialog.show();

        expect(shows, 'a second show() during the flight starts no second animation').toBe(1);

        land();
        await tick();
        dialog.show();

        expect(shows, 'a mounted dialog has nothing to animate').toBe(1);
        expect(dialog.hidden).toBe(false)
    });

    test('a hide() during an animated show lands on the hide, without animating a node that is not there', async () => {
        const dialog         = create({animateTargetId: 'dialog-visibility-opener', autoShow: false});
        let   hideAnimations = 0, land, unmounts = 0;

        dialog.animateShow = () => new Promise(resolve => {land = () => {dialog._mounted = true; resolve()}});
        dialog.animateHide = () => {hideAnimations++};
        dialog.unmount     = () => {unmounts++; dialog._mounted = false};

        dialog.show();
        dialog.hide();

        expect({hideAnimations, unmounts}, 'nothing to animate or remove before the landing').toEqual({hideAnimations: 0, unmounts: 0});

        land();
        await tick();

        expect({hideAnimations, unmounts}, 'the flight lands on the latest hidden').toEqual({hideAnimations: 0, unmounts: 1});
        expect(dialog.hidden).toBe(true)
    });

    test('an explicit autoMount: false holds without an animateTargetId, until the dialog is shown', async () => {
        const dialog = create();

        await tick();

        expect({autoInitVnode: dialog.autoInitVnode, autoMount: dialog.autoMount, inserts: inserts.length, mounted: dialog.mounted})
            .toEqual({autoInitVnode: false, autoMount: false, inserts: 0, mounted: false});

        dialog.hidden = false;
        await tick();

        expect({inserts: inserts.length, mounted: dialog.mounted}).toEqual({inserts: 1, mounted: true})
    });

    test('an animateTargetId still creates the dialog unmounted', async () => {
        const dialog = create({animateTargetId: 'dialog-visibility-opener', autoInitVnode: true, autoMount: true, autoShow: false});

        await tick();

        expect({autoInitVnode: dialog.autoInitVnode, autoMount: dialog.autoMount, inserts: inserts.length})
            .toEqual({autoInitVnode: false, autoMount: false, inserts: 0})
    });

    test('a dialog its parent renders shows and hides through the parent, never mounting itself', async () => {
        const parent = Neo.create(Container, {
            appName,
            autoMount: true,
            items    : [{module: Dialog, autoInitVnode: false, autoMount: false, closeAction: 'hide', draggable: false, reference: 'host', resizable: false}],
            windowId : 1
        });
        let ownMounts = 0;

        instances.push(parent);

        await parent.initVnode(true);

        const dialog = parent.getItem('host');

        dialog.initVnode = () => {ownMounts++; return Promise.resolve()};

        expect(dialog.mounted, 'its parent renders it').toBe(true);

        dialog.hide();   // the header X with closeAction 'hide'
        await tick(100);

        expect({hidden: dialog.hidden, mounted: dialog.mounted}, 'the parent update removes it').toEqual({hidden: true, mounted: false});

        dialog.hidden = false;   // a reopen by the owner that holds the dialog
        await tick(100);

        expect({hidden: dialog.hidden, mounted: dialog.mounted, ownMounts}, 'the parent renders it again')
            .toEqual({hidden: false, mounted: true, ownMounts: 0});

        dialog.onKeyDownEscape();
        await tick(100);

        expect({hidden: dialog.hidden, mounted: dialog.mounted}).toEqual({hidden: true, mounted: false})
    });

    test('afterSetWindowId releases old window mask/trap/DOM and remounts visible dialogs in the target window', async () => {
        const calls  = [],
              dialog = create({modal: true, trapFocus: true}),
              hidden = create({modal: true, trapFocus: true});

        domAccess.syncModalMask = ({id, modal, windowId}) => {calls.push(`mask:${windowId}:${id}:${modal}`)};
        domAccess.trapFocus     = ({id, trap, windowId})  => {calls.push(`trap:${windowId}:${id}:${trap}`)};

        const originalApplyDeltas = Neo.applyDeltas;

        Neo.applyDeltas = async (windowId, deltas) => {
            for (const delta of [deltas].flat()) {
                delta.action === 'insertNode' && calls.push(`insert:${windowId}:${delta.id}`);
                delta.action === 'removeNode' && calls.push(`remove:${windowId}:${delta.id}`)
            }
        };

        try {
            // Hidden dialog updates windowId without mounting
            hidden.windowId = 2;
            expect(hidden.windowId).toBe(2);
            expect(hidden.headerToolbar.windowId).toBe(2);
            expect(hidden.mounted).toBe(false);
            expect(calls).toEqual([]);

            // Visible mounted dialog releases old window resources and remounts in new window
            dialog.show(false);
            await expect.poll(() => dialog.mounted).toBe(true);
            calls.length = 0;

            dialog.windowId = 2;
            expect(calls.slice(0, 3)).toEqual([
                `mask:1:${dialog.id}:false`,
                `trap:1:${dialog.id}:false`,
                `remove:1:${dialog.id}`
            ]);

            await expect.poll(() => dialog.mounted).toBe(true);
            expect(dialog.windowId).toBe(2);
            expect(dialog.headerToolbar.windowId).toBe(2);
            expect(calls).toContain(`insert:2:${dialog.id}`);
            expect(calls).toContain(`mask:2:${dialog.id}:true`);
            expect(calls).toContain(`trap:2:${dialog.id}:true`)
        } finally {
            dialog.destroy();
            hidden.destroy();
            Neo.applyDeltas = originalApplyDeltas
        }
    })
});
