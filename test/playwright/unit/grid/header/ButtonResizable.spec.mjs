/**
 * @file test/playwright/unit/grid/header/ButtonResizable.spec.mjs
 * @summary Turning `resizable` off on a grid header button suspends its resize plugin, and turning it on resumes it.
 *
 * @see Neo.grid.header.Button#afterSetResizable
 * @see Neo.plugin.Resizable#afterSetSuspended
 */
import {setup} from '../../../setup.mjs';

const appName = 'GridHeaderButtonResizableTest';

setup({appConfig: {name: appName}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';
import HeaderButton    from '../../../../../src/grid/header/Button.mjs';
import ResizablePlugin from '../../../../../src/grid/header/plugin/Resizable.mjs';

const pluginNtype = 'plugin-grid-header-resizable';

/**
 * @summary Moves the pointer over the right edge of a 200px wide header button.
 * @param {Neo.grid.header.Button} button
 */
function hoverRightEdge(button) {
    let {cls, id} = button.getVdomRoot();

    button.getPlugin(pluginNtype).onMouseMove({
        clientX: 198,
        clientY: 15,
        path   : [{cls, id, rect: {bottom: 30, height: 30, right: 200, width: 200, x: 0, y: 0}}]
    })
}

/**
 * @summary Counts the resize handles inside the button's VDOM.
 * @param {Neo.grid.header.Button} button
 * @returns {Number}
 */
function countHandles(button) {
    return JSON.stringify(button.vdom).split('"neo-resizable"').length - 1
}

test.describe('Neo.grid.header.Button resizable', () => {
    let button;

    test.beforeEach(() => {
        button = Neo.create(HeaderButton, {appName, dataField: 'name', text: 'Name', width: 200})
    });

    test.afterEach(() => {
        button?.destroy();
        button = null
    });

    test('false removes the mounted handle and blocks new ones, true brings them back on the same plugin', async () => {
        await expect.poll(() => button.getPlugin(pluginNtype)).toBeInstanceOf(ResizablePlugin);

        let plugin = button.getPlugin(pluginNtype);

        hoverRightEdge(button);
        expect(countHandles(button)).toBe(1);

        button.resizable = false;
        expect(plugin.suspended).toBe(true);
        expect(countHandles(button)).toBe(0);

        hoverRightEdge(button);
        expect(countHandles(button)).toBe(0);

        button.resizable = true;
        expect(plugin.suspended).toBe(false);
        expect(button.plugins.filter(item => item.ntype === pluginNtype)).toEqual([plugin]);

        hoverRightEdge(button);
        expect(countHandles(button)).toBe(1)
    });

    test('false cancels a resize which is in flight', async () => {
        await expect.poll(() => button.getPlugin(pluginNtype)).toBeInstanceOf(ResizablePlugin);

        let plugin    = button.getPlugin(pluginNtype),
            cancelled = [];

        plugin.resizeAbortController = new AbortController();
        plugin.dragZone              = {destroy() {}, id: 'drag-zone', onDragCancel: data => cancelled.push(data)};

        button.resizable = false;

        expect(cancelled).toEqual([{dragZoneId: 'drag-zone'}])
    });

    test('false while the plugin import is in flight still prevents the plugin from attaching', async () => {
        // Created here, as the import of the shared button resolves before a test body starts
        button.destroy();
        button = Neo.create(HeaderButton, {appName, dataField: 'name', text: 'Name', width: 200});
        button.resizable = false;

        await import('../../../../../src/grid/header/plugin/Resizable.mjs');
        await button.timeout(20);

        expect(button.getPlugin(pluginNtype)).toBeNull()
    })
});
