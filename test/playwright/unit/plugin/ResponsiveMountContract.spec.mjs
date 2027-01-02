import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'NeoPluginResponsiveMountContractTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Responsive     from '../../../../src/plugin/Responsive.mjs';
import Viewport       from '../../../../src/container/Viewport.mjs';
import '../../../../src/manager/Instance.mjs';

/**
 * `plugin.Base#construct` already runs `onOwnerMounted()` when the owner is mounted and always
 * registers `owner.on('mounted', …)`. A stale Responsive override that re-subscribed the same
 * handler on an already-mounted owner produced `Duplicate event handler attached: mounted`.
 *
 * These arms pin the single-subscription contract and the remount re-apply that Base requires.
 */
function createOwner(cfg = {}) {
    return Neo.create(Component, {appName: 'NeoPluginResponsiveMountContractTest', ...cfg})
}

/**
 * @param {Neo.core.Base} owner
 * @param {Neo.plugin.Responsive} plugin
 * @returns {Number}
 */
function mountedListenerCount(owner, plugin) {
    const eventMap = owner[Object.getOwnPropertySymbols(owner).find(symbol => symbol.description === 'eventMap')] || {};

    return (eventMap.mounted || []).filter(listener => listener.scope === plugin).length
}

test.describe('Neo.plugin.Responsive — mounted subscription contract', () => {
    test('an already-mounted owner gets one mounted listener and no duplicate-handler error', () => {
        const errors        = [],
              originalError = console.error;

        let mountCalls = 0;

        class CountingResponsive extends Responsive {
            static config = {className: 'Neo.plugin.ResponsiveMountContractCounter'}

            onOwnerMounted(...args) {
                mountCalls++;
                return super.onOwnerMounted(...args)
            }
        }

        Neo.setupClass(CountingResponsive);

        console.error = (...args) => errors.push(args.map(String).join(' '));

        try {
            const owner  = createOwner({mounted: true}),
                  plugin = Neo.create(CountingResponsive, {owner});

            expect(mountCalls, 'Base runs onOwnerMounted once for a mounted owner').toBe(1);
            expect(mountedListenerCount(owner, plugin), 'exactly one mounted subscription').toBe(1);
            expect(
                errors.filter(message => message.includes('Duplicate event handler attached: mounted')),
                'no duplicate mounted handler warning'
            ).toEqual([]);

            plugin.destroy();
            owner.destroy()
        } finally {
            console.error = originalError
        }
    });

    test('unmount then remount still re-invokes onOwnerMounted', () => {
        let mountCalls = 0;

        class RemountResponsive extends Responsive {
            static config = {className: 'Neo.plugin.ResponsiveMountContractRemount'}

            onOwnerMounted(...args) {
                mountCalls++;
                return super.onOwnerMounted(...args)
            }
        }

        Neo.setupClass(RemountResponsive);

        const owner  = createOwner({mounted: true}),
              plugin = Neo.create(RemountResponsive, {owner});

        expect(mountCalls, 'construct already applied once').toBe(1);

        owner.mounted = false;
        owner.mounted = true;

        expect(mountCalls, 'the retained mounted subscription re-applies on remount').toBe(2);
        expect(mountedListenerCount(owner, plugin), 'still a single mounted subscription').toBe(1);

        plugin.destroy();
        owner.destroy()
    })
});

/**
 * @param {Number} windowId
 * @param {String} id
 * @returns {Neo.container.Viewport}
 */
function createWindowViewport(windowId, id) {
    const viewport = Neo.create(Viewport, {
        appName     : 'NeoPluginResponsiveMountContractTest',
        applyBodyCls: false,
        autoMount   : false,
        id,
        windowId
    });

    Neo.apps[windowId] = {
        fire     : () => {},
        isMounted: () => true,
        mainView : viewport,
        name     : 'NeoPluginResponsiveMountContractTest',
        on       : () => {},
        un       : () => {},
        windowId
    };

    return viewport
}

/**
 * @param {Neo.container.Viewport} viewport
 * @param {Number} width
 * @param {Number} height
 */
function fireViewportResize(viewport, width, height) {
    viewport.fire('resize', {
        contentRect: {height, width},
        rect       : {height, width}
    })
}

test.describe('Neo.plugin.Responsive — Viewport-owned body orientation classes', () => {
    let bodyDeltas,
        errors,
        originalApplyDeltas,
        originalError;

    test.beforeEach(() => {
        bodyDeltas          = [];
        errors              = [];
        originalApplyDeltas = Neo.applyDeltas;
        originalError       = console.error;

        Neo.applyDeltas = async (windowId, delta) => {
            bodyDeltas.push({delta, windowId})
        };

        console.error = (...args) => errors.push(args.map(String).join(' '))
    });

    test.afterEach(() => {
        Neo.applyDeltas = originalApplyDeltas;
        console.error   = originalError
    });

    test('destroying the first of two plugins still updates the window orientation class on Viewport resize', () => {
        const viewport = createWindowViewport(21, 'responsive-orientation-vp-21');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 21});
            p1     = Neo.create(Responsive, {owner: owner1});
            owner2 = createOwner({mounted: true, windowId: 21});
            p2     = Neo.create(Responsive, {owner: owner2});

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas, 'two plugins attach only one body orientation listener').toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 21
            }]);

            bodyDeltas.length = 0;
            p1.destroy();

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas, 'resizing the Viewport still updates window 21 after p1 is destroyed').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 21
            }]);
            expect(errors, 'no duplicate-handler errors').toEqual([])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport.destroy();
            delete Neo.apps[21]
        }
    });

    test('destroying the only plugin keeps the Viewport updating orientation, and a later plugin does not double-subscribe', () => {
        const viewport = createWindowViewport(22, 'responsive-orientation-vp-22');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 22});
            p1     = Neo.create(Responsive, {owner: owner1});

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 22
            }]);

            bodyDeltas.length = 0;
            p1.destroy();

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas, 'Viewport keeps updating orientation even with no live plugin').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 22
            }]);

            bodyDeltas.length = 0;
            owner2 = createOwner({mounted: true, windowId: 22});
            p2     = Neo.create(Responsive, {owner: owner2});

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas, 'new plugin on the same Viewport emits a single orientation delta').toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 22
            }]);
            expect(errors, 'no duplicate-handler errors').toEqual([])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport.destroy();
            delete Neo.apps[22]
        }
    });

    test('moving an owner to another window keeps the old window updating on its Viewport and registers the new window', () => {
        const viewport1 = createWindowViewport(23, 'responsive-orientation-vp-23'),
              viewport2 = createWindowViewport(24, 'responsive-orientation-vp-24');

        let owner, plugin;

        try {
            owner  = createOwner({mounted: true, windowId: 23});
            plugin = Neo.create(Responsive, {owner});

            // Even if owner.windowId mutates before remount, viewport1 still addresses window 23
            owner.windowId = 24;

            fireViewportResize(viewport1, 500, 900);
            expect(bodyDeltas, 'old Viewport targets window 23 before remount, never misrouting to window 24').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 23
            }]);

            bodyDeltas.length = 0;
            owner.mounted     = false;
            owner.mounted     = true;

            fireViewportResize(viewport1, 1000, 600);
            expect(bodyDeltas, 'old Viewport still updates window 23 after the owner moves away').toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 23
            }]);

            bodyDeltas.length = 0;
            fireViewportResize(viewport2, 500, 900);
            expect(bodyDeltas, 'new Viewport updates window 24 after the owner mounts there').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 24
            }]);
            expect(errors, 'no duplicate-handler errors').toEqual([])
        } finally {
            plugin && !plugin.isDestroyed && plugin.destroy();
            owner?.destroy();
            viewport1.destroy();
            viewport2.destroy();
            delete Neo.apps[23];
            delete Neo.apps[24]
        }
    });

    test('replacing a window Viewport registers the replacement Viewport without double-subscribing it', () => {
        const viewport1 = createWindowViewport(25, 'responsive-orientation-vp-25-a');

        let owner1, owner2, owner3, p1, p2, p3, viewport2;

        try {
            owner1 = createOwner({mounted: true, windowId: 25});
            p1     = Neo.create(Responsive, {owner: owner1});

            fireViewportResize(viewport1, 1000, 600);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 25
            }]);

            bodyDeltas.length = 0;
            viewport1.destroy();

            viewport2 = createWindowViewport(25, 'responsive-orientation-vp-25-b');
            owner2    = createOwner({mounted: true, windowId: 25});
            p2        = Neo.create(Responsive, {owner: owner2});

            fireViewportResize(viewport2, 500, 900);
            expect(bodyDeltas, 'replacement Viewport updates window 25 orientation').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 25
            }]);

            bodyDeltas.length = 0;
            owner3 = createOwner({mounted: true, windowId: 25});
            p3     = Neo.create(Responsive, {owner: owner3});

            fireViewportResize(viewport2, 1000, 600);
            expect(bodyDeltas, 'second plugin on the replacement Viewport does not double-subscribe').toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 25
            }]);
            expect(errors, 'no duplicate-handler errors').toEqual([])
        } finally {
            p3 && !p3.isDestroyed && p3.destroy();
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner3?.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport2?.destroy();
            !viewport1.isDestroyed && viewport1.destroy();
            delete Neo.apps[25]
        }
    })
});
