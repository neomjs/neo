import {setup} from '../../setup.mjs';

const appName = 'NeoPluginAppNamePropagationUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {readFileSync}   from 'node:fs';
import {test, expect}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Component        from '../../../../src/component/Base.mjs';
import Plugin           from '../../../../src/plugin/Base.mjs';
import Resizable        from '../../../../src/plugin/Resizable.mjs';
import TableCellEditing from '../../../../src/table/plugin/CellEditing.mjs';
import TextField        from '../../../../src/form/field/Text.mjs';
import '../../../../src/manager/Instance.mjs';

class TrackedPlugin extends Plugin {
    static config = {
        className: 'Test.Unit.Plugin.AppNamePropagation.TrackedPlugin',
        ntype    : 'plugin-appname-tracked'
    }
}
TrackedPlugin = Neo.setupClass(TrackedPlugin);

class MockTableOwner extends Component {
    static config = {
        className: 'Test.Unit.Plugin.AppNamePropagation.MockTableOwner'
    }

    body           = {keys: {add: Neo.emptyFn}}
    selectionModel = null
}
MockTableOwner = Neo.setupClass(MockTableOwner);

class ObservableBareOwner extends core.Base {
    static observable = true

    static config = {
        className: 'Test.Unit.Plugin.AppNamePropagation.ObservableBareOwner'
    }
}
ObservableBareOwner = Neo.setupClass(ObservableBareOwner);

/**
 * @summary Verifies `Neo.plugin.Base` tracks `owner.appName` symmetrically to `owner.windowId`:
 * construction seeding through `owner.plugins` and standalone `{owner}` instances, late
 * `owner.appName` assignment, `Resizable` and `table.plugin.CellEditing` forwarding, and
 * unsubscription on `plugin.destroy()`.
 */
test.describe('Neo.plugin.Base appName propagation', () => {
    test('AC-1: a plugin seeds appName from owner.appName and follows later owner.appName changes', () => {
        const owner = Neo.create(Component, {
            appName,
            plugins: [{module: TrackedPlugin}]
        });

        const plugin = owner.getPlugin('plugin-appname-tracked');

        expect(plugin.appName).toBe(appName);

        owner.appName = 'NeoPluginAppNamePropagationSeeded';

        expect(plugin.appName).toBe('NeoPluginAppNamePropagationSeeded');

        owner.destroy()
    });

    test('AC-1: standalone Neo.create(Plugin, {owner}) seeds appName from its owner', () => {
        const owner      = Neo.create(Component, {appName}),
              standalone = Neo.create(TrackedPlugin, {owner});

        expect(standalone.appName).toBe(appName);

        owner.appName = 'NeoPluginAppNamePropagationStandalone';

        expect(standalone.appName).toBe('NeoPluginAppNamePropagationStandalone');

        standalone.destroy();
        owner.destroy()
    });

    test('AC-1: seeding keeps an explicitly passed appName (control)', () => {
        const owner  = Neo.create(Component, {appName}),
              plugin = Neo.create(TrackedPlugin, {appName: 'NeoPluginAppNamePropagationExplicit', owner});

        expect(plugin.appName).toBe('NeoPluginAppNamePropagationExplicit');

        plugin.destroy();
        owner.destroy()
    });

    test('AC-2: plugin.destroy() stops observing owner.appName', () => {
        const owner      = Neo.create(Component, {appName}),
              standalone = Neo.create(TrackedPlugin, {owner});

        owner.appName = 'NeoPluginAppNamePropagationBeforeDestroy';
        expect(standalone.appName).toBe('NeoPluginAppNamePropagationBeforeDestroy');

        standalone.destroy();

        owner.appName = 'NeoPluginAppNamePropagationAfterDestroy';
        expect(standalone.appName).toBe('NeoPluginAppNamePropagationBeforeDestroy');

        owner.destroy()
    });

    test('AC-2: a bare owner without a reactive appName config is safe and warns nothing', () => {
        const warnings     = [],
              originalWarn = console.warn;

        console.warn = (...args) => warnings.push(args.join(' '));
        try {
            const bareOwner  = Neo.create(ObservableBareOwner),
                  mockPlugin = Neo.create(TrackedPlugin, {owner: bareOwner});

            expect(mockPlugin.appName).toBeNull();
            expect(warnings).toEqual([]);

            mockPlugin.destroy();
            bareOwner.destroy()
        } finally {
            console.warn = originalWarn
        }
    });

    test('AC-3: Resizable inherits appName_ from plugin.Base and forwards owner.appName onto dragZone.appName', () => {
        // setupClass merges inherited keys into `config`, so both classes report `appName` there.
        // The declaration itself is what AC-3 asks to be removed, so read the sources.
        const read = path => readFileSync(new URL(`../../../../src/plugin/${path}`, import.meta.url), 'utf8');

        expect(read('Base.mjs')).toContain('appName_: null');
        expect(read('Resizable.mjs')).not.toContain('appName_: null');

        const comp   = Neo.create(Component, {appName, plugins: [{module: Resizable}]}),
              plugin = comp.getPlugin('resizable');

        plugin.dragZone = {appName: null, destroy: Neo.emptyFn};

        expect(plugin.appName).toBe(appName);
        expect(plugin.dragZone.appName).toBeNull();

        comp.appName = 'NeoPluginAppNamePropagationResizable';

        expect(plugin.appName).toBe('NeoPluginAppNamePropagationResizable');
        expect(plugin.dragZone.appName).toBe('NeoPluginAppNamePropagationResizable');

        plugin.dragZone = null;
        comp.destroy()
    });

    test('AC-4: table.plugin.CellEditing seeds appName and forwards it to cached column editors', () => {
        const tableOwner  = Neo.create(MockTableOwner, {appName, plugins: [{module: TableCellEditing}]}),
              cellEditing = tableOwner.getPlugin('table-cell-editing'),
              nameEditor  = Neo.create(TextField, {appName: null});

        expect(cellEditing.appName).toBe(appName);

        cellEditing.editors.name = nameEditor;

        tableOwner.appName = 'NeoPluginAppNamePropagationCellEditing';

        expect(cellEditing.appName).toBe('NeoPluginAppNamePropagationCellEditing');
        expect(nameEditor.appName).toBe('NeoPluginAppNamePropagationCellEditing');

        tableOwner.destroy()
    })
});
