import {setup} from '../../setup.mjs';

const appName = 'NeoPluginAppNamePropagationUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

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
        ntype    : 'plugin-app-name-tracked'
    }
}
TrackedPlugin = Neo.setupClass(TrackedPlugin);

class MockTableOwner extends Component {
    static config = {
        className: 'Test.Unit.Plugin.AppNamePropagation.MockTableOwner'
    }

    body           = {keys: {add: Neo.emptyFn}, on: Neo.emptyFn}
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
 * @summary Verifies `Neo.plugin.Base` tracks `owner.appName` across headless construction, late
 * assignment, Resizable dragZone forwarding, CellEditing editors, standalone `{owner}` plugins,
 * and `plugin.destroy()` unsubscription.
 */
test.describe('Neo.plugin.Base appName propagation', () => {
    test('AC-1: owner.plugins and late owner.appName seed and update plugin.appName', () => {
        const host = Neo.create(Component, {
            appName : null,
            windowId: 1,
            plugins : [{module: TrackedPlugin}]
        });

        const plugin = host.getPlugin('app-name-tracked');

        expect(plugin.appName).toBeNull();

        host.appName = appName;
        expect(plugin.appName).toBe(appName);

        host.appName = 'NeoPluginAppNamePropagationUnitTest-B';
        expect(plugin.appName).toBe('NeoPluginAppNamePropagationUnitTest-B');

        host.destroy()
    });

    test('AC-2: plugin.destroy() stops observing owner.appName', () => {
        const owner  = Neo.create(Component, {appName: null, windowId: 1}),
              plugin = Neo.create(TrackedPlugin, {owner});

        expect(plugin.appName).toBeNull();

        owner.appName = appName;
        expect(plugin.appName).toBe(appName);

        plugin.destroy();

        owner.appName = 'NeoPluginAppNamePropagationUnitTest-C';
        expect(plugin.appName).toBe(appName);

        owner.destroy()
    });

    test('AC-3: Resizable inherits appName_ and forwards changes onto dragZone.appName', () => {
        const host   = Neo.create(Component, {appName: null, windowId: 1, plugins: [{module: Resizable}]}),
              plugin = host.getPlugin('resizable');

        expect(plugin.isConfig('appName')).toBeTruthy();
        expect(plugin.appName).toBeNull();

        plugin.dragZone = {appName: null, destroy: Neo.emptyFn};

        host.appName = appName;
        expect(plugin.appName).toBe(appName);
        expect(plugin.dragZone.appName).toBe(appName);

        host.appName = 'NeoPluginAppNamePropagationUnitTest-D';
        expect(plugin.dragZone.appName).toBe('NeoPluginAppNamePropagationUnitTest-D');

        plugin.dragZone = null;
        host.destroy()
    });

    test('AC-4: table.plugin.CellEditing seeds and updates cached editors.appName', () => {
        const tableOwner  = Neo.create(MockTableOwner, {appName, windowId: 1, plugins: [{module: TableCellEditing}]}),
              cellEditing = tableOwner.getPlugin('table-cell-editing'),
              nameEditor  = Neo.create(TextField, {appName, windowId: 1});

        expect(cellEditing.appName).toBe(appName);

        cellEditing.editors.name = nameEditor;

        tableOwner.appName = 'NeoPluginAppNamePropagationUnitTest-E';
        expect(cellEditing.appName).toBe('NeoPluginAppNamePropagationUnitTest-E');
        expect(nameEditor.appName).toBe('NeoPluginAppNamePropagationUnitTest-E');

        tableOwner.destroy()
    });

    test('AC-5: explicit plugin.appName is preserved across owner construction', () => {
        const host = Neo.create(Component, {
            appName,
            windowId: 1,
            plugins : [{module: TrackedPlugin, appName: 'NeoPluginAppNamePropagationUnitTest-Explicit'}]
        });

        const plugin = host.getPlugin('app-name-tracked');

        expect(plugin.appName).toBe('NeoPluginAppNamePropagationUnitTest-Explicit');

        host.appName = 'NeoPluginAppNamePropagationUnitTest-G';
        expect(plugin.appName).toBe('NeoPluginAppNamePropagationUnitTest-G');

        host.destroy()
    });

    test('AC-1/AC-2: standalone Neo.create(Plugin, {owner}) follows owner.appName; bare owners skip observeConfig', () => {
        const owner      = Neo.create(Component, {appName: null, windowId: 1}),
              standalone = Neo.create(TrackedPlugin, {owner});

        expect(standalone.appName).toBeNull();

        owner.appName = appName;
        expect(standalone.appName).toBe(appName);

        standalone.destroy();

        owner.appName = 'NeoPluginAppNamePropagationUnitTest-F';
        expect(standalone.appName).toBe(appName);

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

        owner.destroy()
    })
});
