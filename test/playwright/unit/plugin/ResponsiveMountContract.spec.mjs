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
