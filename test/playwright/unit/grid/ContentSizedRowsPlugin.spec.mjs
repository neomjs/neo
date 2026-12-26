import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridContentSizedRowsPluginTest',
        vnodeInitialising: false
    }
});

import {execFileSync}     from 'node:child_process';
import fs                 from 'node:fs';
import path               from 'node:path';
import {fileURLToPath}    from 'node:url';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Observable         from '../../../../src/core/Observable.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Store              from '../../../../src/data/Store.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import ComponentColumn    from '../../../../src/grid/column/Component.mjs';
import ContentSizedRows   from '../../../../src/grid/plugin/ContentSizedRows.mjs';
import RowGeometry        from '../../../../src/grid/RowGeometry.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
      LINE      = 20,
      CHROME    = 5,
      ROW_MIN   = 40;

/**
 * Collects every static ESM import reachable from an entry module, ignoring dynamic `import(...)` calls.
 * @param {String} entryFile Absolute path
 * @returns {Set<String>}
 */
function collectStaticImports(entryFile) {
    let visited = new Set(),
        queue   = [entryFile],
        pattern = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;

    while (queue.length > 0) {
        let file = queue.pop();

        if (visited.has(file) || !fs.existsSync(file)) {
            continue
        }

        visited.add(file);

        let source = fs.readFileSync(file, 'utf8'),
            match;

        pattern.lastIndex = 0;

        while ((match = pattern.exec(source)) !== null) {
            let spec = match[1];

            if (spec.startsWith('.')) {
                let resolved = path.resolve(path.dirname(file), spec);
                !visited.has(resolved) && queue.push(resolved)
            }
        }
    }

    return visited
}

/**
 * Counts active `Neo.grid.plugin.ContentSizedRows` plugins on a view.
 * @param {Neo.grid.View} view
 * @returns {Number}
 */
function countPlugins(view) {
    return (view.plugins || []).filter(plugin => plugin?.ntype === 'plugin-grid-content-sized-rows').length
}

/**
 * Creates a store with records suitable for content-sized plugin and multi-region alignment checks.
 * @param {Number} [count=40]
 * @returns {Neo.data.Store}
 */
function createStore(count=40) {
    return Neo.create(Store, {
        keyProperty: 'id',
        data       : Array.from({length: count}, (_, id) => ({
            id,
            badge: `Badge ${id}`,
            note : `Note ${id}`,
            units: (1 + id % 4) * 200
        })),
        model: {
            fields: [
                {name: 'id',    type: 'Integer'},
                {name: 'badge', type: 'String'},
                {name: 'note',  type: 'String'},
                {name: 'units', type: 'Integer'}
            ]
        }
    })
}

/**
 * @summary Acceptance tests for the lazily imported `Neo.grid.plugin.ContentSizedRows` View plugin.
 * Covers cold module-graph exclusion on fixed-height grids, guarded in-flight toggles and destroy races,
 * first-frame synchronous activation via `view.plugins`, strict View-only surface binding, and cross-region
 * wrapping-cell + component-cell baseline alignment across column width and measured-height corrections.
 */
test.describe('Grid ContentSizedRows plugin contract', () => {
    let grid, store;

    const createGrid = config => {
        store = config.store || createStore();

        return Neo.create(GridContainer, {
            appName       : 'GridContentSizedRowsPluginTest',
            bufferRowRange: 2,
            columns       : [
                {dataField: 'id',   text: 'ID',   width: 80},
                {dataField: 'note', text: 'Note', width: 200, wrapText: true}
            ],
            height   : 320,
            rowHeight: ROW_MIN,
            store,
            width    : 500,
            ...config
        })
    };

    test.afterEach(() => {
        grid?.destroy();
        store?.destroy();
        grid  = null;
        store = null
    });

    test('AC-1: fixed-height grid loads neither ContentSizedRows nor RowGeometry on static graph or cold runtime', () => {
        let graph        = collectStaticImports(path.join(REPO_ROOT, 'src/grid/Container.mjs')),
            pluginPath   = path.join(REPO_ROOT, 'src/grid/plugin/ContentSizedRows.mjs'),
            geometryPath = path.join(REPO_ROOT, 'src/grid/RowGeometry.mjs');

        expect(graph.has(pluginPath),   'static module graph excludes ContentSizedRows.mjs').toBe(false);
        expect(graph.has(geometryPath), 'static module graph excludes RowGeometry.mjs').toBe(false);

        let probe = `
            import {setup} from './test/playwright/setup.mjs';
            setup({
                neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
                appConfig: {name: 'ColdFixedGridProbe', vnodeInitialising: false}
            });
            import Neo           from './src/Neo.mjs';
            import * as core     from './src/core/_export.mjs';
            import './src/vdom/util/DomApiVnodeCreator.mjs';
            import Store         from './src/data/Store.mjs';
            import GridContainer from './src/grid/Container.mjs';
            const store = Neo.create(Store, {
                keyProperty: 'id',
                data       : [{id: 1, name: 'Alpha'}],
                model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
            });
            const grid = Neo.create(GridContainer, {
                appName  : 'ColdFixedGridProbe',
                columns  : [{dataField: 'id', text: 'ID', width: 80}, {dataField: 'name', text: 'Name', width: 160}],
                height   : 240,
                rowHeight: 40,
                store,
                width    : 320
            });
            await grid.initVnode();
            console.log(JSON.stringify({
                contentSizedRowsReady: grid.view.contentSizedRowsReady,
                hasPluginClass       : Boolean(Neo.ns('Neo.grid.plugin.ContentSizedRows')),
                hasRowGeometryClass  : Boolean(Neo.ns('Neo.grid.RowGeometry')),
                plugin               : grid.view.getPlugin('grid-content-sized-rows'),
                rowGeometry          : grid.view.rowGeometry
            }));
            grid.destroy();
            store.destroy();
            process.exit(0);
        `;

        let output = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
                cwd     : REPO_ROOT,
                encoding: 'utf8'
            }),
            result = JSON.parse(output.trim().split('\n').at(-1));

        expect(result).toEqual({
            contentSizedRowsReady: null,
            hasPluginClass       : false,
            hasRowGeometryClass  : false,
            plugin               : null,
            rowGeometry          : null
        })
    });

    test('AC-2: runtime toggle true -> false -> true in flight attaches exactly one active plugin', async () => {
        grid = createGrid({contentSizedRows: false});

        let {view} = grid;

        expect(view.contentSizedRowsReady, 'fixed-height view has no pending import').toBeNull();
        expect(view.rowGeometry).toBeNull();

        grid.contentSizedRows = true;
        let firstPromise = view.contentSizedRowsReady;

        expect(firstPromise).toBeInstanceOf(Promise);

        grid.contentSizedRows = false;
        grid.contentSizedRows = true;

        expect(view.contentSizedRowsReady, 'in-flight toggle reuses the single import promise').toBe(firstPromise);

        let plugin = await view.contentSizedRowsReady;

        expect(countPlugins(view)).toBe(1);
        expect(plugin).toBe(view.getPlugin('grid-content-sized-rows'));
        expect(plugin.disabled).toBe(false);
        expect(view.rowGeometry).not.toBeNull()
    });

    test('AC-2: toggling true -> false in flight attaches one disabled plugin and leaves rowGeometry null', async () => {
        grid = createGrid({contentSizedRows: false});

        let {view} = grid;

        grid.contentSizedRows = true;
        grid.contentSizedRows = false;

        let plugin = await view.contentSizedRowsReady;

        expect(countPlugins(view)).toBe(1);
        expect(plugin.disabled).toBe(true);
        expect(view.rowGeometry).toBeNull();

        // Re-enabling reuses the existing plugin synchronously without a second attachment
        grid.contentSizedRows = true;

        expect(countPlugins(view)).toBe(1);
        expect(view.getPlugin('grid-content-sized-rows')).toBe(plugin);
        expect(plugin.disabled).toBe(false);
        expect(view.rowGeometry).not.toBeNull()
    });

    test('AC-2: destroying the View while the import is in flight attaches no plugin', async () => {
        let before = InstanceManager.items.filter(
            item => item.ntype === 'plugin-grid-content-sized-rows' && !item.isDestroyed
        ).length;

        grid = createGrid({contentSizedRows: true});

        let {view}  = grid,
            pending = view.contentSizedRowsReady;

        expect(pending).toBeInstanceOf(Promise);

        grid.destroy();
        grid = null;

        let settled = await pending;

        expect(settled).toBeNull();
        expect(countPlugins(view)).toBe(0);
        expect(InstanceManager.items.filter(
            item => item.ntype === 'plugin-grid-content-sized-rows' && !item.isDestroyed
        ).length).toBe(before)
    });

    test('height calls made while the lazy plugin loads land as they do on a declared plugin', async () => {
        const
            calls = view => {
                let known = new Map([[3, 80]]);

                view.setRowHeights(new Map([[1, 90], [3, 70]]));
                view.resetRowHeights();
                view.setRowHeights(known);
                view.setRowExtraHeights(new Map([[2, 30]]));
                // A caller may reuse its map once the call returned
                known.set(3, 999)
            },
            state = view => ({
                known: [0, 1, 2, 3, 4].map(id => view.rowGeometry.hasHeight(id)),
                mean : view.rowGeometry.measuredMean,
                // Re-applying an extra height that is already in place changes nothing
                extraAgain: view.setRowExtraHeights(new Map([[2, 30]]))
            });

        grid = createGrid({view: {plugins: [ContentSizedRows]}});
        calls(grid.view);

        const expected = state(grid.view);

        grid.destroy();
        store.destroy();

        grid = createGrid({contentSizedRows: true});

        let {view} = grid;

        expect(view.getPlugin('grid-content-sized-rows'), 'precondition: the import is in flight').toBeFalsy();
        calls(view);

        await view.contentSizedRowsReady;

        expect(expected, 'precondition: the declared plugin holds the last known height and the extra height')
            .toEqual({known: [false, false, false, true, false], mean: 80, extraAgain: false});
        expect(state(view), 'the queued calls replay in order, each with the map it was given').toEqual(expected)
    });

    test('turning content-sized rows off while the plugin loads drops the queued height calls', async () => {
        grid = createGrid({contentSizedRows: true});

        let {view} = grid;

        view.setRowExtraHeights(new Map([[2, 30]]));
        grid.contentSizedRows = false;
        // Outside content-sized mode a height call is a no-op, so it is not queued either
        view.setRowExtraHeights(new Map([[3, 50]]));
        grid.contentSizedRows = true;

        await view.contentSizedRowsReady;

        expect(view.rowGeometry.extraHeightAt(2), 'the call queued before the toggle-off is gone').toBe(0);
        expect(view.rowGeometry.extraHeightAt(3), 'the call made while off was never queued').toBe(0)
    });

    test('destroying the View with queued height calls attaches no plugin and replays nothing', async () => {
        grid = createGrid({contentSizedRows: true});

        let {view}  = grid,
            pending = view.contentSizedRowsReady;

        view.setRowHeights(new Map([[1, 90]]));
        grid.destroy();
        grid = null;

        expect(await pending).toBeNull();
        expect(countPlugins(view)).toBe(0)
    });

    test('AC-3: declaring ContentSizedRows in view.plugins provides rowGeometry synchronously on frame 1', async () => {
        grid = createGrid({
            view: {plugins: [ContentSizedRows]}
        });

        let {scrollManager, verticalScrollbar, view} = grid;

        expect(view.contentSizedRowsReady, 'declared plugin needs no lazy import promise').toBeNull();
        expect(countPlugins(view)).toBe(1);
        expect(view.getPlugin('grid-content-sized-rows').disabled).toBe(false);
        expect(view.rowGeometry).not.toBeNull();
        expect(verticalScrollbar.rowGeometry).toBe(view.rowGeometry);
        expect(scrollManager.usesRowScrollAddon).toBe(true);

        // Synchronous height writes succeed before initVnode() so frame 1 paints at supplied heights
        let id0 = view.getRecordId(store.getAt(0)),
            id1 = view.getRecordId(store.getAt(1));

        expect(view.setRowHeights(new Map([[id0, 96], [id1, 72]]))).toBe(true);
        expect(view.rowGeometry.heightAt(0)).toBe(96);
        expect(view.rowGeometry.offsetAt(1)).toBe(96);
        expect(view.rowGeometry.offsetAt(2)).toBe(168);

        await grid.initVnode();
        grid.mounted = true;
        await grid.headerToolbar.passSizeToBody();
        grid.body.containerWidth  = 500;
        grid.view.availableHeight = 280;
        await view.promiseUpdate();

        let row0 = grid.body.items.find(row => row.rowIndex === 0),
            row1 = grid.body.items.find(row => row.rowIndex === 1);

        expect(grid.body.vdom.height).toBe(`${view.rowGeometry.totalHeight + view.rowGeometry.estimate}px`);
        expect(row0.vdom.style.height).toBe('96px');
        expect(row1.vdom.style.height).toBe('72px');
        expect(row1.vdom.style.transform).toContain('96px')
    });

    test('AC-3: declaring ContentSizedRows in view.plugins alongside contentSizedRows true avoids redundant import', () => {
        grid = createGrid({
            contentSizedRows: true,
            view            : {plugins: [ContentSizedRows]}
        });

        let {view} = grid;

        expect(view.contentSizedRowsReady).toBeNull();
        expect(countPlugins(view)).toBe(1);
        expect(view.rowGeometry).not.toBeNull()
    });

    test('AC-4: ContentSizedRows binds only to View geometry and scroll-correction seams, never Body internals', () => {
        let source = fs.readFileSync(path.join(REPO_ROOT, 'src/grid/plugin/ContentSizedRows.mjs'), 'utf8');

        for (let forbidden of [
            '../Body.mjs',
            'gridContainer',
            '.bodies',
            '.bodyStart',
            '.bodyEnd',
            '.mountedRows',
            '.columnPositions',
            '.rowMeasureVdom',
            '.createRowPool',
            '.createViewData'
        ]) {
            expect(source, `plugin must not reference ${forbidden}`).not.toContain(forbidden)
        }

        // Runtime falsifier: a minimal View-seam owner lacking bodies and gridContainer drives the plugin cleanly
        class StubView extends Observable {
            static config = {
                className       : 'Test.Unit.Grid.ContentSizedRowsPlugin.StubView',
                isThumbDragging_: false,
                scrollTop_      : 0
            }

            appName         = 'GridContentSizedRowsPluginTest'
            corrections     = []
            maxScrollHeight = Infinity
            mounted         = true
            paged           = false
            pageOffset      = 0
            refreshes       = 0
            rowGeometry     = null
            store           = createStore(10)
            windowId        = null

            applyScrollCorrection(correction) {
                this.corrections.push(correction);
                this.scrollTop += correction
            }

            clearMeasureProjectionNodes() {}
            getAvailableHeight() {return 200}
            getMeasureColumns() {return []}
            getMountedRowRange() {return [0, 5]}
            getMountedRows() {return []}
            getRecordId(record) {return record.id}
            getRowHeight() {return ROW_MIN}
            getScrollExtent() {
                return this.rowGeometry ? this.rowGeometry.totalHeight + this.rowGeometry.estimate : this.store.count * ROW_MIN
            }
            getWrapTextFields() {return new Set()}
            hasMeasureRegion() {return false}
            hasProjectedMeasureCell() {return false}
            isRowUpdatePending() {return false}
            refreshRowGeometry() {this.refreshes++}
            setRowGeometry(geometry) {this.rowGeometry = geometry}
            setRowHeights(heights, estimate) {return this.plugin.setRowHeights(heights, estimate)}
        }

        let StubViewCls = Neo.setupClass(StubView),
            owner       = Neo.create(StubViewCls),
            plugin      = Neo.create(ContentSizedRows, {owner});

        owner.plugin = plugin;

        try {
            expect(owner.bodies).toBeUndefined();
            expect(owner.gridContainer).toBeUndefined();
            expect(owner.rowGeometry).not.toBeNull();
            expect(owner.refreshes, 'initial mounted attach refreshes geometry once').toBe(1);

            // Grow row 0 while scrolled to row 2 (80px): anchor correction must advance scrollTop by +60px
            owner.scrollTop = 80;
            expect(plugin.setRowHeights(new Map([[0, 100]]))).toBe(true);
            expect(owner.corrections).toEqual([60]);
            expect(owner.scrollTop).toBe(140);
            expect(owner.refreshes).toBe(2);

            expect(plugin.setRowExtraHeights(new Map([[2, 30]]))).toBe(true);
            expect(owner.rowGeometry.heightAt(2)).toBe(ROW_MIN + 30);

            plugin.resetRowHeights();
            expect(owner.rowGeometry.heightAt(0)).toBe(ROW_MIN)
        } finally {
            plugin.destroy();
            owner.store.destroy();
            owner.destroy()
        }
    });

    test('AC-5: locked wrapping cell and other-region component cell keep one baseline after width and measured-height correction', async () => {
        let original = {
                getComputedStyle: Neo.main.DomAccess.getComputedStyle,
                getLayoutRect   : Neo.main.DomAccess.getLayoutRect
            },
            renderedText = id => {
                for (let body of grid.view.bodies) {
                    for (let row of body.items) {
                        for (let cell of row.vdom.cn || []) {
                            let text = cell.cn?.[0];

                            if (row.record && text?.id === id) {
                                return {cell, record: row.record}
                            }
                        }
                    }
                }

                return null
            };

        Neo.main.DomAccess.getComputedStyle = async () => ({
            'border-bottom-width': '1px',
            'border-top-width'   : '0px',
            'padding-bottom'     : '2px',
            'padding-top'        : '2px'
        });

        Neo.main.DomAccess.getLayoutRect = async opts => {
            let ids = [].concat(opts.id);

            if (!ids.every(id => String(id).endsWith('__text'))) {
                return original.getLayoutRect.call(Neo.main.DomAccess, opts)
            }

            return ids.map(id => {
                let hit = renderedText(id);

                if (!hit) {
                    return {}
                }

                let width = parseFloat(hit.cell.style.width),
                    lines = Math.max(1, Math.ceil(hit.record.units / width));

                return {height: lines * LINE, width}
            })
        };

        try {
            grid = createGrid({
                columns: [
                    {dataField: 'note', locked: 'start', text: 'Note', width: 200, wrapText: true},
                    {
                        component: ({record}) => ({
                            module: Component,
                            html  : record?.badge || ''
                        }),
                        dataField: 'badge',
                        text     : 'Badge',
                        type     : 'component',
                        width    : 220
                    }
                ],
                contentSizedRows: true,
                height          : 360,
                width           : 500
            });

            let plugin = await grid.view.contentSizedRowsReady;
            plugin.measureAheadRows = async () => {};

            await grid.initVnode();
            grid.mounted = true;

            for (let toolbar of [grid.headerWrapper.headerStart, grid.headerToolbar, grid.headerWrapper.headerEnd]) {
                toolbar && await toolbar.passSizeToBody()
            }

            grid.view.bodies.forEach(body => body.set({containerWidth: 500}));
            grid.view.availableHeight = 320;

            await expect.poll(() => grid.bodyStart.items.some(row => row.record) && grid.body.items.some(row => row.record)).toBe(true);
            await plugin.measureRowHeights();
            await grid.view.promiseUpdate();

            const expectedForWidth = (record, width) => Math.max(ROW_MIN, Math.ceil(record.units / width) * LINE + CHROME);

            await expect.poll(() => grid.view.rowGeometry.heightAt(3)).toBe(expectedForWidth(store.getAt(3), 200));

            const assertAligned = width => {
                let {rowGeometry} = grid.view,
                    startRows     = new Map(grid.bodyStart.items.filter(row => row.record).map(row => [row.record.id, row])),
                    centerRows    = new Map(grid.body.items.filter(row => row.record).map(row => [row.record.id, row]));

                expect(startRows.size).toBeGreaterThan(2);

                startRows.forEach((startRow, recordId) => {
                    let centerRow = centerRows.get(recordId),
                        expectedH = expectedForWidth(startRow.record, width),
                        expectedY = rowGeometry.offsetAt(startRow.rowIndex);

                    expect(centerRow, `record ${recordId} present in component-cell region`).toBeDefined();
                    expect(startRow.vdom.style.height, `start height for ${recordId}`).toBe(`${expectedH}px`);
                    expect(centerRow.vdom.style.height, `center height for ${recordId}`).toBe(`${expectedH}px`);
                    expect(startRow.vdom.style['--neo-grid-row-cell-height'], `start cell height for ${recordId}`).toBe(`${expectedH}px`);
                    expect(centerRow.vdom.style['--neo-grid-row-cell-height'], `center cell height for ${recordId}`).toBe(`${expectedH}px`);
                    expect(startRow.vdom.style.transform, `start baseline for ${recordId}`).toBe(`translate3d(0px, calc(${expectedY}px + var(--neo-grid-row-pin-offset, 0px)), 0px)`);
                    expect(centerRow.vdom.style.transform, `center baseline for ${recordId}`).toBe(startRow.vdom.style.transform);
                    expect(centerRow.components.badge.html, `component cell renders record ${recordId}`).toBe(startRow.record.badge)
                })
            };

            assertAligned(200);

            // Scroll down so record 2 sits near the top, then narrow the locked wrapText column (200px -> 100px)
            // so rows above and at the viewport double in wrapped line count and trigger a measured height correction
            let beforeScrollTop = grid.view.rowGeometry.offsetAt(2);

            grid.view.syncBodies(beforeScrollTop);
            await grid.view.promiseUpdate();

            grid.headerWrapper.headerStart.getColumn('note').width = 100;
            await grid.headerWrapper.headerStart.passSizeToBody(false, false);
            await grid.view.promiseUpdate();

            await plugin.measureRowHeights();
            await grid.view.promiseUpdate();

            await expect.poll(() => grid.view.rowGeometry.heightAt(3)).toBe(expectedForWidth(store.getAt(3), 100));
            expect(grid.view.scrollTop, 'measured height correction above anchor adjusts scrollTop').toBeGreaterThan(beforeScrollTop);

            assertAligned(100)
        } finally {
            Object.assign(Neo.main.DomAccess, original)
        }
    });

    test('custom RowGeometry plugs in declaratively via View#pluginContentSizedRowsConfig, plugins, and runtime swap', async () => {
        class CustomGeometryA extends RowGeometry {
            static config = {
                className: 'Test.Unit.Grid.ContentSizedRowsPlugin.CustomGeometryA',
                tag      : 'alpha'
            }
        }

        class CustomGeometryB extends RowGeometry {
            static config = {
                className: 'Test.Unit.Grid.ContentSizedRowsPlugin.CustomGeometryB',
                tag      : 'beta'
            }
        }

        let GeomA = Neo.setupClass(CustomGeometryA),
            GeomB = Neo.setupClass(CustomGeometryB);

        // 1. Declarative lazy attach via View#pluginContentSizedRowsConfig (config object form)
        grid = createGrid({
            contentSizedRows: true,
            view            : {
                pluginContentSizedRowsConfig: {
                    rowGeometry: {module: GeomA, tag: 'configured'}
                }
            }
        });

        let plugin = await grid.view.contentSizedRowsReady,
            first  = grid.view.rowGeometry;

        expect(first instanceof GeomA).toBe(true);
        expect(first.tag).toBe('configured');
        expect(first.store).toBe(grid.store);
        expect(first.estimate).toBe(ROW_MIN);

        // 2. Runtime swap destroys the previous geometry and installs the new subclass
        plugin.rowGeometry = GeomB;

        expect(first.isDestroyed, 'replaced geometry is destroyed').toBe(true);
        expect(grid.view.rowGeometry instanceof GeomB).toBe(true);
        expect(grid.view.rowGeometry.tag).toBe('beta');
        expect(grid.view.rowGeometry.store).toBe(grid.store);

        grid.destroy();
        store.destroy();

        // 3. Synchronous declarative attach via view.plugins
        grid = createGrid({
            view: {
                plugins: [{module: ContentSizedRows, rowGeometry: GeomA}]
            }
        });

        expect(grid.view.rowGeometry instanceof GeomA).toBe(true);
        expect(grid.view.rowGeometry.tag).toBe('alpha')
    });

    test('measureRowHeights and runAheadMeasure skip placeholders and read via Store#getResidentAt without fetching unloaded rows', async () => {
        class SparseTestStore extends Store {
            static config = {
                className: 'Test.Unit.Grid.ContentSizedRowsPlugin.SparseTestStore'
            }

            fetchedIndexes  = []
            residentIndexes = new Set([0, 1, 2, 14])

            getAt(index) {
                if (!this.residentIndexes.has(index)) {
                    this.fetchedIndexes.push(index);
                    return {id: `placeholder-${index}`, isPlaceholder: true, note: '', get: () => ''}
                }

                return super.getAt(index)
            }

            getResidentAt(index) {
                return this.residentIndexes.has(index) ? super.getAt(index) : undefined
            }
        }

        let SparseStoreCls = Neo.setupClass(SparseTestStore),
            sparseStore    = Neo.create(SparseStoreCls, {
                keyProperty: 'id',
                data       : Array.from({length: 30}, (_, id) => ({
                    id,
                    badge: `Badge ${id}`,
                    note : `Note ${id}`,
                    units: 600
                })),
                model: {
                    fields: [
                        {name: 'id',    type: 'Integer'},
                        {name: 'badge', type: 'String'},
                        {name: 'note',  type: 'String'},
                        {name: 'units', type: 'Integer'}
                    ]
                }
            }),
            baseStore      = createStore(3),
            original       = {
                getComputedStyle: Neo.main.DomAccess.getComputedStyle,
                getLayoutRect   : Neo.main.DomAccess.getLayoutRect
            };

        // Base Store#getResidentAt delegates cleanly to getAt
        expect(baseStore.getResidentAt(1)).toBe(baseStore.getAt(1));
        baseStore.destroy();

        Neo.main.DomAccess.getComputedStyle = async () => ({
            'border-bottom-width': '1px',
            'border-top-width'   : '0px',
            'padding-bottom'     : '2px',
            'padding-top'        : '2px'
        });

        Neo.main.DomAccess.getLayoutRect = async ({id}) => {
            let ids = [].concat(id);

            return ids.map(nodeId => {
                if (nodeId === grid.view.vdom.id) {
                    return {height: 320, width: 500}
                }

                return {height: 80, width: 200}
            })
        };

        try {
            grid = createGrid({
                contentSizedRows: true,
                height          : 360,
                store           : sparseStore,
                width           : 500
            });

            let plugin = await grid.view.contentSizedRowsReady;

            await grid.initVnode();
            grid.mounted = true;
            await grid.headerToolbar.passSizeToBody();
            grid.body.containerWidth  = 500;
            grid.view.availableHeight = 320;

            await expect.poll(() => grid.body.items.some(row => row.record) && !grid.view.isRowUpdatePending()).toBe(true);
            await grid.view.promiseUpdate();

            // Clear fetch counts from initial visible pool mount; now test mounted + ahead measurement
            sparseStore.fetchedIndexes.length = 0;

            let mountedPlaceholder = grid.body.items.find(row => row.record?.isPlaceholder)?.record;
            expect(mountedPlaceholder, 'unloaded mounted row renders a placeholder record').toBeTruthy();

            await plugin.measureRowHeights();
            await plugin.runAheadMeasure();
            await grid.view.promiseUpdate();

            let id0  = grid.view.getRecordId(sparseStore.getResidentAt(0)),
                id2  = grid.view.getRecordId(sparseStore.getResidentAt(2)),
                id14 = grid.view.getRecordId(sparseStore.getResidentAt(14)),
                idPh = grid.view.getRecordId(mountedPlaceholder);

            expect(sparseStore.fetchedIndexes, 'ahead measurement must never call getAt() on unloaded rows').toEqual([]);
            expect(grid.view.rowGeometry.hasHeight(id0), 'resident mounted row 0 was measured').toBe(true);
            expect(grid.view.rowGeometry.hasHeight(id2), 'resident mounted row 2 was measured').toBe(true);
            expect(grid.view.rowGeometry.hasHeight(id14), 'resident ahead row 14 was measured via getResidentAt').toBe(true);
            expect(grid.view.rowGeometry.hasHeight(idPh), 'mounted placeholder row was never measured').toBe(false);
            expect(grid.view.rowGeometry.measuredMean, 'measuredMean reflects only real resident rows').toBe(85)
        } finally {
            Object.assign(Neo.main.DomAccess, original)
        }
    })
});
