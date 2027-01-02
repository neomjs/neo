import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'ComponentUpTraversalTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Component        from '../../../../src/component/Base.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';
import Container        from '../../../../src/container/Base.mjs';
import Dialog           from '../../../../src/dialog/Base.mjs';
import Panel            from '../../../../src/container/Panel.mjs';
import Toolbar          from '../../../../src/toolbar/Base.mjs';

const appName = 'ComponentUpTraversalTest';

/**
 * @summary Custom Dialog subclass for multi-level inherited `ntype` traversal tests.
 * @class Test.Unit.Manager.ComponentUpTraversal.DialogSubclass
 * @extends Neo.dialog.Base
 */
class DialogSubclass extends Dialog {
    static config = {
        /**
         * @member {String} className='Test.Unit.Manager.ComponentUpTraversal.DialogSubclass'
         * @protected
         */
        className: 'Test.Unit.Manager.ComponentUpTraversal.DialogSubclass',
        /**
         * @member {String} ntype='custom-test-dialog'
         * @protected
         */
        ntype: 'custom-test-dialog'
    }
}

DialogSubclass = Neo.setupClass(DialogSubclass);

/**
 * @summary Unit tests for `Neo.manager.Component#up()` inherited `ntype` resolution and missing-id handling.
 */
test.describe('Neo.manager.Component#up() inherited ntype and unknown-id traversal', () => {
    let created = [];

    const track = instance => {
        created.push(instance);
        return instance
    };

    const createDialog = (module, config={}) => track(Neo.create(module, {
        appName,
        autoInitVnode: false,
        autoMount    : false,
        autoShow     : false,
        draggable    : false,
        resizable    : false,
        ...config
    }));

    test.afterEach(() => {
        created.reverse().forEach(instance => !instance.isDestroyed && instance.destroy());
        created = []
    });

    test('up() matches inherited ntypes on Neo.dialog.Base symmetrically with down()', () => {
        const dialog = createDialog(Dialog, {
            items: [{
                module   : Component,
                reference: 'child'
            }]
        });

        const child = dialog.down({reference: 'child'});

        expect(dialog.down('panel'), 'down() resolves inherited panel ntype on Dialog').toBe(dialog);
        expect(child.up('dialog'),   'up() resolves direct dialog ntype').toBe(dialog);
        expect(child.up('panel'),    'up() resolves inherited panel ntype on Dialog').toBe(dialog)
    });

    test('up() resolves multi-level inherited ntypes and multi-key selectors', () => {
        const dialog = createDialog(DialogSubclass, {
            reference: 'dlg',
            items    : [{
                module   : Component,
                reference: 'child'
            }]
        });

        const bodyContainer = dialog.down({reference: 'bodyContainer'}),
              child         = dialog.down({reference: 'child'});

        expect(child.up('custom-test-dialog'),             'matches own subclass ntype').toBe(dialog);
        expect(child.up('dialog'),                         'matches inherited dialog ntype').toBe(dialog);
        expect(child.up('panel'),                          'matches inherited panel ntype').toBe(dialog);
        expect(bodyContainer.up('container'),              'matches inherited container ntype on DialogSubclass').toBe(dialog);
        expect(child.up({ntype: 'panel', reference: 'dlg'}), 'matches multi-key selector combining inherited ntype and own config').toBe(dialog)
    });

    test('up() with returnFirstMatch=false returns all matching ancestors in bottom-up order', () => {
        const dialog = createDialog(DialogSubclass, {
            items: [{
                module   : Panel,
                reference: 'innerPanel',
                items    : [{
                    module   : Toolbar,
                    reference: 'innerToolbar',
                    items    : [{
                        module   : Component,
                        reference: 'leaf'
                    }]
                }]
            }]
        });

        const bodyContainer = dialog.down({reference: 'bodyContainer'}),
              innerPanel    = dialog.down({reference: 'innerPanel'}),
              innerToolbar  = dialog.down({reference: 'innerToolbar'}),
              leaf          = dialog.down({reference: 'leaf'});

        expect(
            ComponentManager.up(innerToolbar.id, 'container', false),
            'Toolbar inside Panel inside DialogSubclass collects all container ancestors bottom-up'
        ).toEqual([innerPanel, bodyContainer, dialog]);

        expect(
            ComponentManager.up(innerToolbar.id, 'panel', false),
            'Toolbar collects both own and inherited panel ancestors bottom-up'
        ).toEqual([innerPanel, dialog]);

        expect(
            ComponentManager.up(leaf.id, 'container', false),
            'leaf inside Toolbar collects Toolbar, Panel, bodyContainer, and DialogSubclass bottom-up'
        ).toEqual([innerToolbar, innerPanel, bodyContainer, dialog])
    });

    test('VdomLifecycle#syncModalPortalOwner() tracks a DialogSubclass owner and clears on re-parent', () => {
        const dialog = createDialog(DialogSubclass, {
            items: [{
                module   : Component,
                reference: 'anchor'
            }]
        });

        const outside = track(Neo.create(Container, {
            appName,
            autoMount: false,
            items    : []
        }));

        const anchor = dialog.down({reference: 'anchor'});

        const portal = track(Neo.create(Component, {
            appName,
            autoMount      : false,
            floating       : true,
            parentComponent: anchor,
            parentId       : 'document.body'
        }));

        portal.syncModalPortalOwner();
        expect(portal.vdom.data?.neoDialogOwner, 'floating portal resolves inherited dialog owner').toBe(dialog.id);

        portal.parentComponent = outside;
        expect(portal.vdom.data?.neoDialogOwner, 're-parenting outside any dialog clears neoDialogOwner').toBeUndefined()
    });

    test('up() returns null or [] for unknown and destroyed component IDs', () => {
        expect(ComponentManager.up('nonexistent-id', 'panel', true),  'unknown id with returnFirstMatch=true returns null').toBeNull();
        expect(ComponentManager.up('nonexistent-id', 'panel', false), 'unknown id with returnFirstMatch=false returns []').toEqual([]);

        const ephemeral   = Neo.create(Component, {appName, autoMount: false}),
              destroyedId = ephemeral.id;

        ephemeral.destroy();

        expect(ComponentManager.get(destroyedId), 'destroyed component is unregistered').toBeFalsy();
        expect(ComponentManager.up(destroyedId, 'panel', true),  'destroyed id with returnFirstMatch=true returns null').toBeNull();
        expect(ComponentManager.up(destroyedId, 'panel', false), 'destroyed id with returnFirstMatch=false returns []').toEqual([])
    });

    test('CONTROL: unmatched ntypes return null/[] and non-ntype keys use strict equality only', () => {
        const dialog = createDialog(DialogSubclass, {
            items: [{
                module   : Component,
                reference: 'child'
            }]
        });

        const child = dialog.down({reference: 'child'});

        expect(child.up('button'),                             'unmatched ntype returns null').toBeNull();
        expect(ComponentManager.up(child.id, 'button', false), 'unmatched ntype with returnFirstMatch=false returns []').toEqual([]);

        // Verify superclass className lives on the prototype chain (making this a true falsifier for non-ntype keys)
        expect(ComponentManager.hasPrototypePropertyValue(dialog, 'className', 'Neo.dialog.Base')).toBe(true);
        expect(ComponentManager.hasPrototypePropertyValue(dialog, 'className', 'Neo.container.Panel')).toBe(true);

        expect(child.up({className: 'Neo.dialog.Base'}),                                    'non-ntype key does not match shadowed superclass prototype value').toBeNull();
        expect(child.up({className: 'Neo.container.Panel'}),                                'non-ntype key does not match shadowed grandparent prototype value').toBeNull();
        expect(ComponentManager.up(child.id, {className: 'Neo.dialog.Base'}, false),        'non-ntype key with returnFirstMatch=false returns []').toEqual([]);
        expect(child.up({className: 'Test.Unit.Manager.ComponentUpTraversal.DialogSubclass'}), 'non-ntype key still matches resolved property value via strict equality').toBe(dialog)
    })
});
