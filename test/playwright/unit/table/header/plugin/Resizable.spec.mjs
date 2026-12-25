import {setup} from '../../../../setup.mjs';

const appName = 'TableHeaderPluginResizableTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../../src/manager/Instance.mjs';
import HeaderButton    from '../../../../../../src/table/header/Button.mjs';
import HeaderToolbar   from '../../../../../../src/table/header/Toolbar.mjs';
import ResizablePlugin from '../../../../../../src/table/header/plugin/Resizable.mjs';

/**
 * @summary Guards `toolbar.dragResortable` and `'neo-is-resizing'` lifecycle invariants in
 * `Neo.table.header.plugin.Resizable` across start, cancel, suspend, normal end, early end,
 * spurious end, and teardown before the restore timer settles.
 */

/**
 * Creates a real table header toolbar + button with `Neo.table.header.plugin.Resizable` and stubbed dragZone.
 * @param {Boolean} [dragResortable=true]
 * @returns {Promise<{button: Neo.table.header.Button, dragStartData: Object, plugin: Neo.table.header.plugin.Resizable, toolbar: Neo.table.header.Toolbar}>}
 */
async function createHarness(dragResortable=true) {
    const toolbar = Neo.create({
        module  : HeaderToolbar,
        appName,
        dragResortable,
        sortZone: {id: 'mock-table-sort-zone', destroy() {}},
        items   : [{
            dataField: 'col1',
            text     : 'Col 1',
            width    : 160
        }]
    });

    await toolbar.timeout(20);

    const [button] = toolbar.items,
          plugin   = button.getPlugin('plugin-table-header-resizable'),
          vdom     = button.getVdomRoot(),
          rect     = {bottom: 32, height: 32, left: 0, right: 160, top: 0, width: 160},
          bodyRect = {bottom: 600, height: 600, left: 0, right: 1000, top: 0, width: 1000};

    plugin.addBodyCursorCls    = Neo.emptyFn;
    plugin.removeBodyCursorCls = Neo.emptyFn;
    plugin.currentNodeName     = 'right';

    plugin.dragZone = {
        id       : 'mock-table-resize-drag-zone',
        dragProxy: {
            style       : {width: '160px'},
            wrapperStyle: {height: '32px', left: '0px', position: 'absolute', top: '0px', transform: 'none', width: '200px'}
        },
        destroy() {},
        dragEnd() {},
        dragStart() {},
        onDragCancel() {
            plugin.onDragCancel();
            this.dragProxy = null
        }
    };

    const dragStartData = {
        path: [{
            cls    : vdom.cls,
            id     : vdom.id,
            rect,
            tagName: 'button'
        }, {
            cls    : [],
            id     : 'document.body',
            rect   : bodyRect,
            tagName: 'body'
        }]
    };

    return {button, dragStartData, plugin, toolbar}
}

test.describe('Neo.table.header.plugin.Resizable dragResortable lifecycle', () => {
    let toolbar;

    test.afterEach(() => {
        toolbar?.destroy();
        toolbar = null
    });

    test('suspended onDragStart does not add neo-is-resizing or mutate dragResortable', async () => {
        const harness = await createHarness(true);
        toolbar       = harness.toolbar;

        harness.plugin.suspended = true;
        harness.plugin.onDragStart(harness.dragStartData);

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(toolbar.dragResortable).toBe(true);
        expect(harness.plugin.resizeAbortController).toBeNull()
    });

    test('re-entrant onDragStart keeps original saved dragResortable intact', async () => {
        const harness = await createHarness(true);
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        const firstController = harness.plugin.resizeAbortController;

        expect(firstController).not.toBeNull();
        expect(toolbar.cls).toContain('neo-is-resizing');
        expect(toolbar.dragResortable).toBe(false);

        // Second start while active must be ignored and must not overwrite saved true with false
        harness.plugin.onDragStart(harness.dragStartData);

        expect(harness.plugin.resizeAbortController).toBe(firstController);

        harness.plugin.onDragCancel();

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(toolbar.dragResortable).toBe(true)
    });

    for (const initialResortable of [true, false]) {
        test(`onDragCancel cleans neo-is-resizing and restores dragResortable (${initialResortable})`, async () => {
            const harness = await createHarness(initialResortable);
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);
            expect(toolbar.cls).toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(false);

            harness.plugin.onDragCancel();

            expect(toolbar.cls).not.toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.plugin.resizeAbortController).toBeNull()
        });

        test(`suspending during an active resize cancels and restores dragResortable (${initialResortable})`, async () => {
            const harness = await createHarness(initialResortable);
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);
            expect(toolbar.cls).toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(false);

            harness.plugin.suspended = true;

            expect(toolbar.cls).not.toContain('neo-is-resizing');
            expect(toolbar.dragResortable).toBe(initialResortable);
            expect(harness.plugin.resizeAbortController).toBeNull()
        });

        test(`onDragEnd restores dragResortable to its prior value (${initialResortable})`, async () => {
            const harness = await createHarness(initialResortable);
            toolbar       = harness.toolbar;

            harness.plugin.onDragStart(harness.dragStartData);
            harness.plugin.onDragEnd({});

            expect(toolbar.cls).not.toContain('neo-is-resizing');

            await toolbar.timeout(25);

            expect(toolbar.dragResortable).toBe(initialResortable)
        })
    }

    test('early onDragEnd before proxy creation cancels without double-restoring dragResortable', async () => {
        const harness = await createHarness(true);
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.dragZone.dragProxy = null;
        harness.plugin.onDragEnd({});

        expect(toolbar.cls).not.toContain('neo-is-resizing');
        expect(toolbar.dragResortable).toBe(true);

        // If onDragEnd still scheduled a 10ms timer after onDragCancel restored it, this would flip back to true
        toolbar.dragResortable = false;
        await toolbar.timeout(25);

        expect(toolbar.dragResortable).toBe(false)
    });

    test('spurious onDragEnd without an active gesture does not flip dragResortable to true', async () => {
        const harness = await createHarness(false);
        toolbar       = harness.toolbar;

        expect(harness.plugin.resizeAbortController).toBeNull();

        harness.plugin.onDragEnd({});
        await toolbar.timeout(25);

        expect(toolbar.dragResortable).toBe(false)
    });

    test('destroying toolbar before the 10ms restore timeout resolves does not throw or reject', async () => {
        const harness    = await createHarness(true),
              rejections = [],
              onReject   = err => rejections.push(err);

        toolbar = harness.toolbar;
        process.on('unhandledRejection', onReject);

        try {
            harness.plugin.onDragStart(harness.dragStartData);
            harness.plugin.onDragEnd({});

            toolbar.destroy();
            toolbar = null;

            await new Promise(resolve => setTimeout(resolve, 30));

            expect(rejections).toEqual([])
        } finally {
            process.off('unhandledRejection', onReject)
        }
    });

    test('destroying toolbar while plugin remains alive before 10ms restore does not write to destroyed toolbar', async () => {
        const harness         = await createHarness(true),
              detachedToolbar = Neo.create({
                  module        : HeaderToolbar,
                  appName,
                  dragResortable: true,
                  sortZone      : {id: 'mock-table-detached-sort-zone', destroy() {}}
              });

        let restoreWrites = 0;

        Object.defineProperty(detachedToolbar, 'dragResortable', {
            configurable: true,
            get() {return this._dragResortable},
            set(value) {
                restoreWrites++;
                this._dragResortable = value
            }
        });

        toolbar                        = harness.toolbar;
        harness.button.parentComponent = detachedToolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragEnd({});

        const writesAtEnd = restoreWrites;
        expect(writesAtEnd).toBeGreaterThan(0);

        detachedToolbar.destroy();

        await new Promise(resolve => setTimeout(resolve, 30));

        expect(restoreWrites).toBe(writesAtEnd)
    });

    test('back-to-back resize within 10ms keeps saved true and prevents stale timer re-enabling mid-drag', async () => {
        const harness = await createHarness(true);
        toolbar       = harness.toolbar;

        harness.plugin.onDragStart(harness.dragStartData);
        harness.plugin.onDragEnd({});

        // Start a second gesture before the 10ms restore timer from gesture 1 fires
        harness.plugin.onDragStart(harness.dragStartData);
        await toolbar.timeout(25);

        expect(toolbar.dragResortable).toBe(false);
        expect(toolbar.cls).toContain('neo-is-resizing');

        harness.plugin.onDragEnd({});
        await toolbar.timeout(25);

        expect(toolbar.dragResortable).toBe(true);
        expect(toolbar.cls).not.toContain('neo-is-resizing')
    })
});
