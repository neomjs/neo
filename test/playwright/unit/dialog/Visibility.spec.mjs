/**
 * @file test/playwright/unit/dialog/Visibility.spec.mjs
 * @summary Pins `Neo.dialog.Base` to the `component.Base` visibility contract: `show()` and `hide()` keep `hidden`
 * in step and fire one event each, a dialog mounts in one flight at a time, an animation ends on the latest call, and
 * an explicit `autoMount: false` holds.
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
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Dialog         from '../../../../src/dialog/Base.mjs';
import Tooltip        from '../../../../src/tooltip/Base.mjs';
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

    test('hidden, hide() and show() fire one event each, for a component, a tooltip and a dialog', () => {
        for (const module of [Component, Tooltip, Dialog]) {
            const events    = [],
                  component = Neo.create(module, {
                      appName,
                      autoInitVnode: false,
                      autoMount    : false,
                      hidden       : true,
                      parentId     : 'document.body',
                      windowId     : 1
                  });

            instances.push(component);
            landingMounts(component);

            component.on({hide: data => events.push(`hide ${data?.id}`), show: data => events.push(`show ${data?.id}`)});

            component.hidden = false;
            component.hidden = true;
            component.show();
            component.hide();

            expect(events, module.prototype.className).toEqual(['show', 'hide', 'show', 'hide'].map(name => `${name} ${component.id}`))
        }
    });

    for (const closeAction of ['close', 'hide']) {
        test(`an animated dialog hides on hide() and is destroyed by close(), with closeAction '${closeAction}'`, async () => {
            const events = [],
                  opened = action => {
                      const dialog = create({animateTargetId: 'dialog-visibility-opener', autoShow: false, closeAction}),
                            rect   = {height: 1, left: 0, top: 0, width: 1};

                      dialog.getDomRect = async () => [rect, rect];
                      dialog._hidden    = false;
                      dialog._mounted   = true;

                      dialog.on({close: () => events.push(`${action}: close`), hide: () => events.push(`${action}: hide`)});

                      return dialog
                  },
                  closed = opened('close()'),
                  hidden = opened('hide()'),
                  config = opened('hidden');

            closed.close();
            hidden.hide();
            config.hidden = true;

            expect(events, 'nothing is reported before the animation has ended').toEqual([]);

            await expect.poll(() => events.length).toBe(3);
            await tick();

            expect(events.sort()).toEqual(['close(): close', 'hidden: hide', 'hide(): hide']);
            expect([closed, hidden, config].map(dialog => !!dialog.isDestroyed)).toEqual([true, false, false]);
            expect([hidden, config].map(dialog => dialog.hidden)).toEqual([true, true])
        })
    }

    /**
     * @summary An animated dialog whose waits end by hand, so that a call lands in a chosen phase of an animation.
     * @param {Boolean} shown
     * @returns {Object} The dialog, `log` with its events and what happens to its node, and `step()` to end the waits
     */
    const onHandClock = shown => {
        const dialog    = create({animateTargetId: 'dialog-visibility-opener', autoShow: false}),
              log       = [],
              rect      = {height: 1, left: 0, top: 0, width: 1},
              waits     = [],
              {unmount} = dialog;

        dialog.getDomRect     = async id => Array.isArray(id) ? [rect, rect] : rect;
        dialog.initVnode      = async () => {log.push('insert'); dialog._mounted = true};
        dialog.timeout        = () => new Promise(resolve => {waits.push(resolve)});
        dialog.unmount        = () => {log.push('remove'); return unmount.call(dialog)};
        dialog.waitForDomRect = async () => [rect, rect];

        shown && Object.assign(dialog, {_hidden: false, _mounted: true});

        ['close', 'hide', 'show'].forEach(name => dialog.on(name, () => log.push(name)));

        return {dialog, log, step: () => {waits.splice(0).forEach(resolve => resolve()); return tick(0)}}
    };

    /**
     * @summary Makes the calls `phase` waits apart, then lets every animation end.
     * @param {Object}   clock From {@link onHandClock}
     * @param {String[]} calls `close()`, `hide()` and `show()` name a method, `hidden = true` a write
     * @param {Number}   phase
     */
    const overlap = async ({dialog, step}, calls, phase) => {
        for (const call of calls) {
            call.endsWith(')') ? dialog[call.slice(0, -2)]() : dialog.hidden = call.endsWith('true');

            for (let i = 0; i < phase; i++) {
                await step()
            }
        }

        for (let i = 0; i < 8; i++) {
            await step()
        }
    };

    for (const [show, hide] of [['show()', 'hide()'], ['hidden = false', 'hidden = true'], ['show()', 'hidden = true'], ['hidden = false', 'hide()']]) {
        test(`an animated dialog ends on the latest call and reports only that one: ${show}, ${hide}`, async () => {
            const cases = [
                {calls: [hide, show],       shown: true,  log: ['remove', 'insert', 'show']},
                {calls: [hide, hide],       shown: true,  log: ['remove', 'hide']},
                {calls: [hide, show, hide], shown: true,  log: ['remove', 'hide']},
                {calls: [show, hide],       shown: false, log: ['insert', 'remove', 'hide']},
                {calls: [show, show],       shown: false, log: ['insert', 'show']},
                {calls: [show, hide, show], shown: false, log: ['insert', 'show']}
            ];

            for (const {calls, log, shown} of cases) {
                // In the same tick, and while the first of an animation's two waits runs
                for (const phase of [0, 1]) {
                    const clock     = onHandClock(shown),
                          {dialog}  = clock,
                          endsShown = calls.at(-1) === show;

                    await overlap(clock, calls, phase);

                    expect(clock.log, `${calls.join(', ')} in phase ${phase}`).toEqual(log);
                    expect({hidden: dialog.hidden, mounted: dialog.mounted}).toEqual({hidden: !endsShown, mounted: endsShown})
                }
            }
        })
    }

    test('a close during an animation still closes, once, and nothing takes it back', async () => {
        for (const calls of [['hide()', 'close()'], ['show()', 'close()'], ['close()', 'show()'], ['close()', 'hidden = true'], ['close()', 'close()']]) {
            const clock = onHandClock(calls[0] !== 'show()');

            await overlap(clock, calls, 1);

            expect(clock.log.filter(entry => entry !== 'insert'), calls.join(', ')).toEqual(['close']);
            expect(clock.dialog.isDestroyed).toBe(true)
        }
    });

    test('close(false) and destroy() do not wait for an animation, which then reports nothing', async () => {
        for (const [method, log] of [['close', ['close']], ['destroy', []]]) {
            const clock = onHandClock(true);

            clock.dialog.hide();
            await clock.step();
            clock.dialog[method](false);

            expect(clock.dialog.isDestroyed).toBe(true);

            await overlap(clock, [], 0);
            expect(clock.log).toEqual(log)
        }
    })
});
