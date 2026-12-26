import {setup} from '../../setup.mjs';

const appName = 'NeoPluginPopoverUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import Button         from '../../../../src/button/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Popover        from '../../../../src/plugin/Popover.mjs';
import '../../../../src/manager/Instance.mjs';

test.describe('Neo.plugin.Popover teardown and detached-owner safety', () => {
    let popoverCalls,
        originalPopoverAddon;

    test.beforeEach(() => {
        popoverCalls        = [];
        originalPopoverAddon = Neo.main?.addon?.Popover;

        Neo.ns('Neo.main.addon', true);
        Neo.main.addon.Popover = {
            hide: payload => (popoverCalls.push({op: 'hide', ...payload}), true),
            show: payload => (popoverCalls.push({op: 'show', ...payload}), true)
        };
    });

    test.afterEach(() => {
        if (Neo.main?.addon) {
            if (originalPopoverAddon === undefined) {
                delete Neo.main.addon.Popover
            } else {
                Neo.main.addon.Popover = originalPopoverAddon
            }
        }
    });

    /**
     * @param {Object} plugin
     * @returns {Object|null} the sibling popover container while it is alive
     */
    const siblingPopover = plugin => Neo.getComponent(plugin.popoverId);

    test('AC-1: standalone plugin.destroy() removes the sibling popover, detaches DOM listeners and cleans the owner target', () => {
        const host = Neo.create(Container, {
                  appName,
                  items: [{
                      module : Button,
                      text   : 'Info',
                      plugins: [{
                          module: Popover,
                          items : [{ntype: 'component', text: 'Details'}]
                      }]
                  }]
              }),
              button = host.items[0],
              plugin = button.getPlugin('popover');

        // the sibling popover was created next to the button inside the host
        expect(siblingPopover(plugin)?.id).toBe(plugin.popoverId);
        expect(host.items.some(item => item.id === plugin.popoverId)).toBe(true);

        // the real DomEvents#removeDomListeners() path: the plugin-owned descriptors leave the owner
        const pluginListenerCount = () => button.domListeners.filter(listener => listener.scope === plugin).length;

        expect(pluginListenerCount()).toBe(2);

        plugin.destroy();

        expect(pluginListenerCount()).toBe(0);
        expect(siblingPopover(plugin)).toBeFalsy();
        expect(host.items.some(item => item.id === plugin.popoverId)).toBe(false);
        expect(button.cls.includes(plugin.popovertargetCls)).toBe(false);
        expect(button.vdom.popovertarget).toBeUndefined();
        expect(button.style?.anchorName).toBeUndefined();

        // a destroyed plugin no longer forwards hover events
        plugin.onTargetMouseOver({component: button});
        plugin.onTargetMouseOut({component: button});
        expect(popoverCalls).toEqual([]);

        host.destroy()
    });

    test('AC-2: destroying the owner inside a surviving parent cleans the sibling popover up', () => {
        const host = Neo.create(Container, {
                  appName,
                  items: [{
                      module : Button,
                      text   : 'Info',
                      plugins: [{module: Popover, items: [{html: 'Popover body'}]}]
                  }]
              }),
              button = host.items[0],
              plugin = button.getPlugin('popover');

        expect(siblingPopover(plugin)).toBeTruthy();

        button.destroy();

        expect(siblingPopover(plugin)).toBeFalsy();
        expect(host.items.some(item => item.id === plugin.popoverId)).toBe(false);

        host.destroy()
    });

    test('AC-3: a detached owner defers addPopover() and creates the sibling exactly once after parenting', () => {
        const button = Neo.create(Button, {
                  appName,
                  text   : 'Late',
                  plugins: [{module: Popover, items: [{html: 'Deferred'}]}]
              }),
              plugin = button.getPlugin('popover');

        // a standalone component defaults to the document.body parent: deferred, no crash, nothing created yet
        expect(button.parentId).toBe('document.body');
        expect(siblingPopover(plugin)).toBeFalsy();

        const host = Neo.create(Container, {appName, items: [button]});

        expect(siblingPopover(plugin)).toBeFalsy();

        // the mounted event fires once the owner is mounted with a parent
        plugin.onOwnerMounted();

        expect(siblingPopover(plugin)?.id).toBe(plugin.popoverId);

        // remounts and repeat calls stay idempotent
        plugin.onOwnerMounted();
        plugin.onOwnerMounted();

        expect(host.items.filter(item => item.id === plugin.popoverId)).toHaveLength(1);

        host.destroy()
    });

    test('AC-4: main.addon.Popover hide/show/toggle survive missing DOM targets and succeed on present ones', async () => {
        const elementCalls = [],
              elements     = {
                  'popover-addon-host': {
                      nodeType    : 1,
                      getAttribute: name => name === 'popovertarget' ? 'popover-addon-el' : null
                  },
                  'popover-addon-el'  : {
                      nodeType     : 1,
                      getAttribute : () => null,
                      hidePopover  : () => elementCalls.push('hide'),
                      showPopover  : () => elementCalls.push('show'),
                      togglePopover: () => elementCalls.push('toggle')
                  },
                  'popover-addon-orphan': {
                      nodeType    : 1,
                      getAttribute: () => null
                  },
                  'popover-addon-host-ghost': {
                      nodeType    : 1,
                      getAttribute: name => name === 'popovertarget' ? 'popover-addon-ghost-el' : null
                  }
                  // 'popover-addon-ghost-el' is deliberately absent: the attribute names a popover that left the DOM
              },
              originalDocument = globalThis.document;

        // the engine installs a plain-object Neo.main.DomAccess mock, and beforeEach installs one for
        // Neo.main.addon.Popover: unitTestMode turns re-registering the real classes over either mock
        // into a namespace collision, so both entries step aside for the import. The addon's module
        // scope builds the DomAccess singleton, whose document listeners the Node-side unit engine
        // has no real document for: a minimal document stub covers the import and the lookups.
        const savedDomAccessMock = Neo.main.DomAccess,
              savedAddonMock     = Neo.main.addon.Popover;

        delete Neo.main.DomAccess;
        delete Neo.main.addon.Popover;

        globalThis.document = {
            addEventListener   : Neo.emptyFn,
            removeEventListener: Neo.emptyFn,
            body               : {appendChild: Neo.emptyFn},
            createElement      : Neo.emptyFn,
            getElementById     : id => elements[id] || null,
            querySelector      : () => null
        };

        try {
            const {default: PopoverAddon} = await import('../../../../src/main/addon/Popover.mjs');
            const addon                   = Object.create(PopoverAddon.prototype);

            // missing parent: no element carries the id, getPopover() returns null directly
            expect(addon.getPopover('does-not-exist')).toBeNull();
            expect(addon.hide({id: 'does-not-exist'})).toBe(false);
            expect(addon.show({id: null})).toBe(false);
            expect(addon.toggle({id: 'does-not-exist'})).toBe(false);

            // missing popovertarget attribute: the parent element is there, but names no popover
            expect(addon.getPopover('popover-addon-orphan')).toBeNull();
            expect(addon.show({id: 'popover-addon-orphan'})).toBe(false);

            // missing popover element: the attribute names a popover that is not in the DOM
            expect(addon.getPopover('popover-addon-host-ghost')).toBeNull();
            expect(addon.hide({id: 'popover-addon-host-ghost'})).toBe(false);
            expect(addon.toggle({id: 'popover-addon-host-ghost'})).toBe(false);

            expect(elementCalls).toEqual([]);

            expect(addon.show({id: 'popover-addon-host'})).toBe(true);
            expect(addon.toggle({id: 'popover-addon-host'})).toBe(true);
            expect(addon.hide({id: 'popover-addon-host'})).toBe(true);
            expect(elementCalls).toEqual(['show', 'toggle', 'hide'])
        } finally {
            Neo.main.DomAccess     = savedDomAccessMock;
            Neo.main.addon.Popover = savedAddonMock;

            if (originalDocument === undefined) {
                delete globalThis.document
            } else {
                globalThis.document = originalDocument
            }
        }
    });

    test('AC-5: attaching Popover to an already-mounted owner creates the sibling once and no ghost survives destroy', () => {
        const host   = Neo.create(Container, {appName, items: []}),
              button = Neo.create(Button, {appName, text: 'Late attach'});

        host.add(button);
        button.mounted = true;

        // the dynamic attach runs onOwnerMounted() inside plugin.Base#construct(), before
        // Popover#construct() initialized popoverId: the sibling creation must defer until
        // construct() finishes instead of minting a ghost container with a "--undefined" anchor
        button.plugins = [{module: Popover, items: [{html: 'Hi'}]}];

        const plugin       = button.getPlugin('popover'),
              siblingCount = () => host.items.filter(item => item !== button).length,
              anchorGhosts = () => host.items.filter(item => item.style?.positionAnchor === '--undefined');

        expect(siblingCount()).toBe(1);
        expect(siblingPopover(plugin)?.id).toBe(plugin.popoverId);
        expect(host.items.find(item => item !== button).style.positionAnchor).toBe(plugin.getAnchorName());
        expect(anchorGhosts()).toHaveLength(0);

        plugin.destroy();

        expect(siblingCount()).toBe(0);
        expect(siblingPopover(plugin)).toBeFalsy();
        expect(anchorGhosts()).toHaveLength(0);

        host.destroy()
    })
});
