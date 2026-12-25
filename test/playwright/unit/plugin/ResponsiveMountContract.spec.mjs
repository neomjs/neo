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

test.describe('Neo.plugin.Responsive — apps[windowId] teardown, handoff, and cross-window isolation', () => {
    let bodyDeltas,
        originalApplyDeltas;

    test.beforeEach(() => {
        bodyDeltas          = [];
        originalApplyDeltas = Neo.applyDeltas;

        Neo.applyDeltas = async (windowId, delta) => {
            bodyDeltas.push({delta, windowId})
        }
    });

    test.afterEach(() => {
        Neo.applyDeltas = originalApplyDeltas
    });

    test('single plugin mount -> destroy -> re-mount clears apps[windowId] and re-registers cleanly', () => {
        const viewport = createWindowViewport(21, 'responsive-lifecycle-vp-21');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 21});
            p1     = Neo.create(Responsive, {owner: owner1});

            expect(Responsive.apps[21]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport.id
            });

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 21
            }]);

            bodyDeltas.length = 0;
            p1.destroy();

            expect(Object.hasOwn(Responsive.apps, 21), 'apps[21] removed after last plugin destroys').toBe(false);
            expect(Responsive.apps[21]).toBeUndefined();

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas, 'destroyed owner emits no body deltas on viewport resize').toEqual([]);

            p1.onResizeBody({contentRect: {height: 600, width: 1000}});
            expect(bodyDeltas, 'direct onResizeBody call on destroyed plugin is ignored').toEqual([]);

            owner2 = createOwner({mounted: true, windowId: 21});
            p2     = Neo.create(Responsive, {owner: owner2});

            expect(Responsive.apps[21]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport.id
            });

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 21
            }])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport.destroy();
            delete Neo.apps[21];
            delete Responsive.apps[21]
        }
    });

    test('destroying the active owner hands off onResizeBody to another live plugin in the same window', () => {
        const viewport = createWindowViewport(22, 'responsive-handoff-vp-22');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 22});
            p1     = Neo.create(Responsive, {owner: owner1});
            owner2 = createOwner({mounted: true, windowId: 22});
            p2     = Neo.create(Responsive, {owner: owner2});

            expect(Responsive.apps[22]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport.id
            });

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas, 'only one body delta fires per viewport resize').toHaveLength(1);
            expect(bodyDeltas[0].windowId).toBe(22);

            bodyDeltas.length = 0;
            p1.destroy();

            expect(Responsive.apps[22], 'apps[22] remains active after handoff to p2').toEqual({
                activeBodyUpdate: true,
                appId           : viewport.id
            });

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas, 'promoted p2 updates document.body on viewport resize').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 22
            }]);

            bodyDeltas.length = 0;
            p2.destroy();

            expect(Object.hasOwn(Responsive.apps, 22), 'apps[22] removed once last plugin destroys').toBe(false);

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas).toEqual([])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport.destroy();
            delete Neo.apps[22];
            delete Responsive.apps[22]
        }
    });

    test('destroying a standby plugin leaves the active owner intact and avoids stale promotion', () => {
        const viewport = createWindowViewport(23, 'responsive-standby-vp-23');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 23});
            p1     = Neo.create(Responsive, {owner: owner1});
            owner2 = createOwner({mounted: true, windowId: 23});
            p2     = Neo.create(Responsive, {owner: owner2});

            p2.destroy();

            expect(Responsive.apps[23]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport.id
            });

            fireViewportResize(viewport, 1000, 600);
            expect(bodyDeltas).toHaveLength(1);
            expect(bodyDeltas[0].windowId).toBe(23);

            bodyDeltas.length = 0;
            p1.destroy();

            expect(Object.hasOwn(Responsive.apps, 23)).toBe(false);

            fireViewportResize(viewport, 500, 900);
            expect(bodyDeltas).toEqual([])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport.destroy();
            delete Neo.apps[23];
            delete Responsive.apps[23]
        }
    });

    test('moving the sole owner across windows detaches viewport1, clears apps[win1], and isolates window 2', () => {
        const viewport1 = createWindowViewport(24, 'responsive-move-vp-24'),
              viewport2 = createWindowViewport(25, 'responsive-move-vp-25');

        let owner, plugin;

        try {
            owner  = createOwner({mounted: true, windowId: 24});
            plugin = Neo.create(Responsive, {owner});

            expect(Responsive.apps[24]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport1.id
            });
            expect(Responsive.apps[25]).toBeUndefined();

            owner.mounted  = false;
            owner.windowId = 25;
            owner.mounted  = true;

            expect(Object.hasOwn(Responsive.apps, 24), 'previous window entry cleared when sole owner leaves').toBe(false);
            expect(Responsive.apps[25]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport2.id
            });

            fireViewportResize(viewport1, 500, 900);
            expect(bodyDeltas, 'resizing viewport1 emits zero deltas to window 2 or window 1').toEqual([]);

            fireViewportResize(viewport2, 500, 900);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 25
            }])
        } finally {
            plugin && !plugin.isDestroyed && plugin.destroy();
            owner?.destroy();
            viewport1.destroy();
            viewport2.destroy();
            delete Neo.apps[24];
            delete Neo.apps[25];
            delete Responsive.apps[24];
            delete Responsive.apps[25]
        }
    });

    test('moving the active owner across windows hands off viewport1 to a remaining plugin and isolates window 2', () => {
        const viewport1 = createWindowViewport(26, 'responsive-move-handoff-vp-26'),
              viewport2 = createWindowViewport(27, 'responsive-move-handoff-vp-27');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 26});
            p1     = Neo.create(Responsive, {owner: owner1});
            owner2 = createOwner({mounted: true, windowId: 26});
            p2     = Neo.create(Responsive, {owner: owner2});

            owner1.mounted  = false;
            owner1.windowId = 27;
            owner1.mounted  = true;

            expect(Responsive.apps[26]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport1.id
            });
            expect(Responsive.apps[27]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport2.id
            });

            fireViewportResize(viewport1, 500, 900);
            expect(bodyDeltas, 'viewport1 resize updates only window 26 via promoted p2').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 26
            }]);

            bodyDeltas.length = 0;
            fireViewportResize(viewport2, 1000, 600);
            expect(bodyDeltas, 'viewport2 resize updates only window 27 via moved p1').toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 27
            }])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport1.destroy();
            viewport2.destroy();
            delete Neo.apps[26];
            delete Neo.apps[27];
            delete Responsive.apps[26];
            delete Responsive.apps[27]
        }
    });

    test('onResizeBody targets the bound viewport window even if owner.windowId mutates before rebind', () => {
        const viewport1 = createWindowViewport(28, 'responsive-pre-rebind-vp-28'),
              viewport2 = createWindowViewport(29, 'responsive-pre-rebind-vp-29');

        let owner, plugin;

        try {
            owner  = createOwner({mounted: true, windowId: 28});
            plugin = Neo.create(Responsive, {owner});

            // Mutate owner.windowId before onOwnerMounted(true) rebinds onto viewport2
            owner.windowId = 29;

            fireViewportResize(viewport1, 500, 900);
            expect(bodyDeltas, 'bound viewport1 still targets window 28, never moved owner.windowId 29').toEqual([{
                delta   : {cls: {add: ['neo-portrait'], remove: ['neo-landscape']}, id: 'document.body'},
                windowId: 28
            }]);

            bodyDeltas.length = 0;
            owner.mounted     = false;
            owner.mounted     = true;

            fireViewportResize(viewport1, 1000, 600);
            expect(bodyDeltas).toEqual([]);

            fireViewportResize(viewport2, 1000, 600);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 29
            }])
        } finally {
            plugin && !plugin.isDestroyed && plugin.destroy();
            owner?.destroy();
            viewport1.destroy();
            viewport2.destroy();
            delete Neo.apps[28];
            delete Neo.apps[29];
            delete Responsive.apps[28];
            delete Responsive.apps[29]
        }
    });

    test('moving a standby plugin across windows removes it from window 1 so p1.destroy() clears apps[win1]', () => {
        const viewport1 = createWindowViewport(30, 'responsive-standby-move-vp-30'),
              viewport2 = createWindowViewport(31, 'responsive-standby-move-vp-31');

        let owner1, owner2, p1, p2;

        try {
            owner1 = createOwner({mounted: true, windowId: 30});
            p1     = Neo.create(Responsive, {owner: owner1});
            owner2 = createOwner({mounted: true, windowId: 30});
            p2     = Neo.create(Responsive, {owner: owner2});

            owner2.mounted  = false;
            owner2.windowId = 31;
            owner2.mounted  = true;

            p1.destroy();

            expect(Object.hasOwn(Responsive.apps, 30), 'apps[30] cleared instead of promoting moved p2').toBe(false);
            expect(Responsive.apps[31]).toEqual({
                activeBodyUpdate: true,
                appId           : viewport2.id
            });

            fireViewportResize(viewport1, 500, 900);
            expect(bodyDeltas).toEqual([]);

            fireViewportResize(viewport2, 1000, 600);
            expect(bodyDeltas).toEqual([{
                delta   : {cls: {add: ['neo-landscape'], remove: ['neo-portrait']}, id: 'document.body'},
                windowId: 31
            }])
        } finally {
            p2 && !p2.isDestroyed && p2.destroy();
            p1 && !p1.isDestroyed && p1.destroy();
            owner2?.destroy();
            owner1?.destroy();
            viewport1.destroy();
            viewport2.destroy();
            delete Neo.apps[30];
            delete Neo.apps[31];
            delete Responsive.apps[30];
            delete Responsive.apps[31]
        }
    })
});
