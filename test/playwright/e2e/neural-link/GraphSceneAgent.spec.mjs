import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Whitebox Neural Link E2E for `Neo.component.GraphScene` agent inspection and steering.
 *
 * Verifies:
 * 1. Answering "what does node 120 depend on?" in 3 real Neural Link calls (`find_instances`,
 *    `call_method('getNeighbours')`, `set_instance_properties({graphFocus})`) on the live
 *    `examples/component/graphScene` app and leaving those 5 nodes in focus on screen.
 * 2. Bounded `describeScene()` (< 4 KB UTF-8 JSON) on both the 240-node named scene and the
 *    100,000-node unnamed clustered scene (listing visible `clusters` at `'far'` LOD rather than
 *    100k nodes), ambiguous partial-name `candidates`, clamped `setCamera()` with `touched: true`,
 *    and read-only `findNodes()` / `getPath()`.
 * 3. Zero Neural Link / `GraphSceneReader.mjs` module requests when loading a graph without inspecting.
 * 4. Full inspection and steering (`describeScene` exact non-joint counts and `largest` at `time = 1`,
 *    `time = 0.3`, and `time = 0`; `flyTo` refusing unborn lights and unborn boughs at `time = 0.3` with
 *    an actionable reason; `findNodes` refusing numeric-string index parsing and empty/misspelled queries;
 *    `getNeighbours`; and clamped resize-persistent `setCamera`) on `examples/worker/livingTree`, where
 *    `DeskCoordinator` feeds the Canvas Worker directly and the component has no `scene` of its own.
 */
const exampleUrl    = '/examples/component/graphScene/index.html',
      livingTreeUrl = '/examples/worker/livingTree/index.html?theme=neo-theme-vega-dark';

/**
 * @summary Clicks the example's "Read stats" button and waits for the stats line to report the drawn scene.
 * @param {import('@playwright/test').Page} page
 * @param {Number} expectedNodes
 * @returns {Promise<Object>}
 */
async function waitForDrawnScene(page, expectedNodes) {
    let stats = null;

    await expect.poll(async () => {
        await page.getByRole('button', {name: 'Read stats'}).click();
        const raw = await page.locator('.graph-scene-stats').getAttribute('data-stats');

        stats = raw ? JSON.parse(raw) : null;

        return Boolean(stats && stats.frames > 0 && !stats.owed && stats.counts?.nodes === expectedNodes)
    }, {message: `demo scene draws ${expectedNodes} nodes`, timeout: 30000}).toBe(true);

    return stats
}

test.describe('Neo.component.GraphScene — Neural Link agent inspection and steering', () => {
    test.setTimeout(90000);

    test('answers "what does node #120 depend on?" in 3 Neural Link calls and leaves those 5 nodes in focus', async ({neuralLink, page}) => {
        await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}));
        await page.goto(exampleUrl);
        await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
        await waitForDrawnScene(page, 240);

        const app        = await neuralLink.connectToApp('Neo.examples.component.graphScene');
        const invoked    = [];
        const trackedApp = {
            callMethod   : (...args) => {invoked.push({args, tool: 'call_method'});             return app.callMethod(...args)},
            findInstances: (...args) => {invoked.push({args, tool: 'find_instances'});          return app.findInstances(...args)},
            setProperties: (...args) => {invoked.push({args, tool: 'set_instance_properties'}); return app.setProperties(...args)}
        };

        // Call 1: discover GraphScene instance and learn its advertised methods via toJSON()
        const instances = await trackedApp.findInstances({ntype: 'graphscene'});
        const sceneJson = Array.isArray(instances) ? instances[0] : instances;

        expect(sceneJson?.id).toBeTruthy();
        expect(sceneJson.className).toBe('Neo.component.GraphScene');
        expect(sceneJson.nodeCount).toBe(240);
        expect(sceneJson.graphFocus).toBeNull();
        expect(Object.keys(sceneJson.agentMethods).sort()).toEqual([
            'describeScene',
            'findNodes',
            'fitScene',
            'flyTo',
            'frameScene',
            'getNeighbours',
            'getPath',
            'getViewState',
            'graphFocus',
            'setCamera'
        ]);

        const graphId = sceneJson.id;

        // Call 2: read-only undirected neighbour query for node 120
        const neighbours = await trackedApp.callMethod(graphId, 'getNeighbours', [{name: '#120'}]);

        expect(neighbours.node).toEqual({index: 120, name: '#120', position: [0.514, -0.004, -0.858]});
        expect(neighbours.total).toBe(4);
        expect(neighbours.truncated).toBe(false);
        expect(neighbours.neighbours.map(item => item.index).sort((a, b) => a - b)).toEqual([99, 119, 121, 141]);
        expect(neighbours.neighbours.map(item => item.name).sort()).toEqual(['#119', '#121', '#141', '#99']);

        // Call 3: focus node 120 and its neighbours through the reactive graphFocus config
        const focusReply = await trackedApp.setProperties(graphId, {graphFocus: {depth: 1, nodes: [120]}});

        expect(focusReply.success).toBe(true);
        expect(invoked.map(call => call.tool)).toEqual(['find_instances', 'call_method', 'set_instance_properties']);

        // Verify post-condition on screen (Canvas Worker focus settled) and reactive StateProvider binding
        await expect.poll(async () => {
            const stats = await app.callMethod(graphId, 'getStats', []);

            return stats?.focus ? {easing: stats.focus.easing, nodes: stats.focus.nodes} : null
        }, {message: 'node #120 and its 4 neighbours stay in focus on screen', timeout: 15000}).toEqual({
            easing: false,
            nodes : 5
        });

        const props = await app.getComponent(graphId, ['graphFocus']);
        expect(props.graphFocus).toEqual({depth: 1, nodes: [120]});

        const stateProviders = await app.findInstances({className: 'Neo.state.Provider'}, ['data.inFocus']);
        const provider       = Array.isArray(stateProviders) ? stateProviders[0] : stateProviders;
        expect([...(provider?.properties?.['data.inFocus'] || [])].sort((a, b) => a - b)).toEqual([99, 119, 120, 121, 141])
    });

    test('describeScene stays under 4 KB, lists clusters at far LOD, returns ambiguous candidates, and clamps setCamera', async ({neuralLink, page}) => {
        await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}));
        await page.goto(exampleUrl);
        await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
        await waitForDrawnScene(page, 240);

        const app       = await neuralLink.connectToApp('Neo.examples.component.graphScene');
        const instances = await app.findInstances({ntype: 'graphscene'}, ['id']);
        const graphId   = (Array.isArray(instances) ? instances[0] : instances)?.id;

        expect(graphId).toBeTruthy();

        // 1. describeScene on the 240-node named scene
        const desc240      = await app.callMethod(graphId, 'describeScene', []);
        const desc240Bytes = Buffer.byteLength(JSON.stringify(desc240), 'utf8');

        expect(desc240Bytes).toBeLessThan(4096);
        expect(desc240.counts).toEqual({
            clusters: 0,
            drawn   : 240,
            edges   : 458,
            named   : 240,
            nodes   : 240,
            paths   : 1,
            unnamed : 0
        });
        expect(desc240.extent.radius).toBeCloseTo(1, 2);
        expect(desc240.largest.length).toBeGreaterThan(0);
        expect(desc240.largest[0].size).toBeGreaterThan(31);
        expect(desc240.largest[0].name).toMatch(/^#\d+$/);
        expect(desc240.view.lod).toBe('full');
        expect(desc240.view.visibleCount).toBeGreaterThan(0);
        expect(desc240.view.nodes.length).toBeGreaterThan(0);

        // inspect_class exposes agentMethods on Neo.component.GraphScene
        const classSchema = await app.inspectClass('Neo.component.GraphScene');
        expect(Object.keys(classSchema.agentMethods || {}).sort()).toEqual([
            'describeScene',
            'findNodes',
            'fitScene',
            'flyTo',
            'frameScene',
            'getNeighbours',
            'getPath',
            'getViewState',
            'graphFocus',
            'setCamera'
        ]);

        // 2. findNodes ranks exact match before prefix matches; ambiguous partial getNeighbours returns candidates
        const found = await app.callMethod(graphId, 'findNodes', [{limit: 5, name: '#12'}]);
        expect(found.matches[0]).toMatchObject({index: 12, name: '#12'});
        expect(found.matches[0].position).toHaveLength(3);

        const partial = await app.callMethod(graphId, 'getNeighbours', [{name: '12'}]);
        expect(partial.node).toBeNull();
        expect(partial.candidates.length).toBeGreaterThan(1);
        expect(partial.candidates.map(item => item.name)).toContain('#12');

        // 3. getPath answers read-only shortest path (node 0 -> 21 -> 42) without altering focus
        const path = await app.callMethod(graphId, 'getPath', [{from: '#0', to: '#42'}]);
        expect(path.found).toBe(true);
        expect(path.length).toBe(2);
        expect(path.nodes.map(node => node.name)).toEqual(['#0', '#21', '#42']);

        const statsAfterRead = await app.callMethod(graphId, 'getStats', []);
        expect(statsAfterRead.focus).toBeNull();

        // 4. setCamera clamps extreme dist and defaults touched=true, then accepts valid camera & flyTo by name
        await app.callMethod(graphId, 'setCamera', [{dist: 0.001, yaw: 1.1}]);
        const clampedView = await app.callMethod(graphId, 'getViewState', []);
        expect(clampedView.camera.touched).toBe(true);
        expect(clampedView.camera.dist).toBeGreaterThan(0.5);

        await app.setProperties(graphId, {time: 0.75});
        await app.callMethod(graphId, 'setCamera', [{dist: 4.5, pitch: 0.2, target: [0.1, 0.2, 0.3], yaw: 0.9}]);

        const afterSteer = await app.callMethod(graphId, 'describeScene', []);
        expect(afterSteer.time).toBe(0.75);
        expect(afterSteer.view.camera).toEqual({dist: 4.5, pitch: 0.2, target: [0.1, 0.2, 0.3], touched: true, yaw: 0.9});

        const flyReply = await app.callMethod(graphId, 'flyTo', ['#120', {duration: 0}]);
        expect(flyReply.moved).toBe(true);
        expect(flyReply.index).toBe(120);
        const afterFly = await app.callMethod(graphId, 'describeScene', []);
        expect(afterFly.view.camera.target).toEqual([0.514, -0.004, -0.858]);

        // 5. Switch to the 100,000-node unnamed clustered scene: < 4 KB and far-LOD honestly lists clusters in view
        await page.getByRole('button', {name: '100k clustered'}).click();
        await waitForDrawnScene(page, 100000);
        await app.callMethod(graphId, 'fitScene', []);

        const desc100k      = await app.callMethod(graphId, 'describeScene', []);
        const desc100kBytes = Buffer.byteLength(JSON.stringify(desc100k), 'utf8');

        expect(desc100kBytes).toBeLessThan(4096);
        expect(desc100k.counts).toEqual({
            clusters: 64,
            drawn   : 64,
            edges   : 1000000,
            named   : 0,
            nodes   : 100000,
            paths   : 1,
            unnamed : 100000
        });
        expect(desc100k.clusters[0].count).toBe(1563);
        expect(desc100k.largest.length).toBeGreaterThan(0);
        expect(desc100k.view.lod).toBe('far');
        expect(desc100k.view.nodes).toEqual([]);
        expect(desc100k.view.visibleCount).toBeGreaterThan(0);
        expect(desc100k.view.visibleCount).toBeLessThanOrEqual(64);
        expect(desc100k.view.clusters.length).toBeGreaterThan(0);

        for (const node of desc100k.largest) {
            expect(Number.isInteger(node.index)).toBe(true);
            expect(node.name).toBeUndefined();
            expect(node.position).toHaveLength(3)
        }
    });

    test('without inspection, loads no src/ai/ modules, never loads GraphSceneReader, and never imports renderer in App Worker', async ({browser}) => {
        const context  = await browser.newContext();
        const page     = await context.newPage();
        const requests = [];

        page.on('request', req => {
            requests.push(new URL(req.url()).pathname)
        });

        try {
            await page.goto(exampleUrl);
            await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
            await waitForDrawnScene(page, 240);

            expect(requests.filter(pathname => pathname.includes('/src/ai/'))).toEqual([]);
            expect(requests.filter(pathname => pathname.includes('GraphSceneReader'))).toEqual([]);

            // Confirm App Worker never imported Neo.canvas.GraphScene (renderer stays on Canvas Worker only)
            const appWorker = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));
            expect(appWorker).toBeTruthy();

            const hasRendererInAppWorker = await appWorker.evaluate(() => Boolean(globalThis.Neo?.canvas?.GraphScene));
            expect(hasRendererInAppWorker).toBe(false)
        } finally {
            await context.close()
        }
    });

    test.describe('examples/worker/livingTree — renderer-fed inspection without component.scene', () => {
        test.use({contextOptions: {reducedMotion: 'reduce'}});

        test('describeScene, largest, flyTo, findNodes, getNeighbours, and setCamera report exact drawn values at start (t=1) and t=0.3', async ({neuralLink, page}) => {
            await neuralLink.routeConfig(page.context(), config => ({...config, useAiClient: true}));
            await page.goto(livingTreeUrl);
            await expect(page.locator('canvas.living-tree-canvas')).toBeVisible({timeout: 30000});
            await expect(page.locator('.living-tree-count')).toContainText('lights', {timeout: 30000});

            const app       = await neuralLink.connectToApp('Neo.examples.worker.livingTree');
            const instances = await app.findInstances({className: 'Neo.examples.worker.livingTree.TreeCanvas'});
            const treeJson  = Array.isArray(instances) ? instances[0] : instances;

            expect(treeJson?.id).toBeTruthy();
            // DeskCoordinator feeds the Canvas Worker directly; the component itself has no scene
            expect(treeJson.nodeCount).toBeNull();

            const treeId = treeJson.id;

            // Wait until the Canvas Worker has drawn the full planted tree (reducedMotion -> time = 1)
            await expect.poll(async () => {
                const stats = await app.callMethod(treeId, 'getStats', []);

                return Boolean(stats?.counts?.nodes === 136375 && stats.frames > 0 && !stats.owed)
            }, {message: 'Living Tree scene planted and drawn in Canvas Worker', timeout: 30000}).toBe(true);

            // 1. At start (t = 1): exact non-joint counts (24,900 lights, excluding 101,921 strand joints & root files)
            const descStart  = await app.callMethod(treeId, 'describeScene', []);
            const startBytes = Buffer.byteLength(JSON.stringify(descStart), 'utf8');

            expect(startBytes).toBeLessThan(4096);
            expect(descStart.time).toBe(1);
            expect(descStart.counts).toEqual({
                clusters: 0,
                drawn   : 24900,
                edges   : 99173,
                named   : 16,
                nodes   : 24900,
                paths   : 0,
                unnamed : 24884
            });
            expect(descStart.extent.radius).toBeGreaterThan(0);
            expect(descStart.largest.length).toBeGreaterThan(0);
            expect(descStart.largest[0]).toMatchObject({index: 12881, size: 4.8});
            expect(descStart.largest[0].position).toHaveLength(3);
            expect(descStart.largest.every(item => item.index < 24900)).toBe(true);
            expect(descStart.view.visibleCount).toBeGreaterThan(0);
            expect(descStart.view.nodes.length).toBeGreaterThan(0);

            // 2. findNodes: bough labels match, numeric strings do NOT parse as indices, invalid queries explain why
            const community = await app.callMethod(treeId, 'findNodes', [{name: 'Community'}]);
            expect(community.total).toBe(1);
            expect(community.matches[0].label).toBe('Community');

            const numericName = await app.callMethod(treeId, 'findNodes', [{name: '#25176'}]);
            expect(numericName).toEqual({matches: [], total: 0, truncated: false});

            const badKey = await app.callMethod(treeId, 'findNodes', [{nmae: 'Maryam'}]);
            expect(badKey.matches).toEqual([]);
            expect(badKey.total).toBe(0);
            expect(badKey.reason).toContain('nmae');

            // At t = 1, Maryam's bough is born and flyTo('Maryam') succeeds
            const flyMaryamFull = await app.callMethod(treeId, 'flyTo', ['Maryam', {duration: 0}]);
            expect(flyMaryamFull.moved).toBe(true);
            expect(flyMaryamFull.node.label).toBe('Maryam');

            // 3. At t = 0.3: drawn count drops to 7,470, largest contains only born lights (< 7,470), unborn flyTo fails with reason
            await app.setProperties(treeId, {time: 0.3});
            const desc03 = await app.callMethod(treeId, 'describeScene', []);

            expect(desc03.time).toBe(0.3);
            expect(desc03.counts).toEqual({
                clusters: 0,
                drawn   : 7470,
                edges   : 99173,
                named   : 16,
                nodes   : 24900,
                paths   : 0,
                unnamed : 24884
            });
            expect(desc03.largest.length).toBeGreaterThan(0);
            expect(desc03.largest[0]).toMatchObject({index: 6023, size: 3.09});
            expect(desc03.largest.every(item => item.index < 7470)).toBe(true);

            // Unborn light (index 12881, largest at t = 1) and unborn bough ('Maryam', born at 0.77) refuse flight cleanly
            const camBeforeUnborn = (await app.callMethod(treeId, 'getViewState', [])).camera;

            const flyUnbornLight = await app.callMethod(treeId, 'flyTo', [12881, {duration: 0}]);
            expect(flyUnbornLight.moved).toBe(false);
            expect(flyUnbornLight.reason).toContain('not drawn');
            expect(flyUnbornLight.reason).toContain('0.3');

            const flyUnbornBough = await app.callMethod(treeId, 'flyTo', ['Maryam', {duration: 0}]);
            expect(flyUnbornBough.moved).toBe(false);
            expect(flyUnbornBough.reason).toContain('Maryam');
            expect(flyUnbornBough.reason).toContain('not drawn');
            expect((await app.callMethod(treeId, 'getViewState', [])).camera).toEqual(camBeforeUnborn);

            // Born light at t = 0.3 succeeds
            const flyBorn = await app.callMethod(treeId, 'flyTo', [6023, {duration: 0}]);
            expect(flyBorn.moved).toBe(true);
            expect(flyBorn.index).toBe(6023);

            // 4. At t = 0: zero lights drawn, largest and view are empty
            await app.setProperties(treeId, {time: 0});
            const descZero = await app.callMethod(treeId, 'describeScene', []);
            expect(descZero.counts.drawn).toBe(0);
            expect(descZero.counts.nodes).toBe(24900);
            expect(descZero.largest).toEqual([]);
            expect(descZero.view.visibleCount).toBe(0);
            expect(descZero.view.nodes).toEqual([]);

            // 5. getNeighbours resolves node 0 (even with component.scene === null)
            await app.setProperties(treeId, {time: 1});
            const row0 = await app.callMethod(treeId, 'getNeighbours', [{index: 0}]);
            expect(row0.node).toMatchObject({index: 0});
            expect(row0.node.position).toHaveLength(3);

            // 6. setCamera clamps extreme dist, sets touched=true, and survives a viewport resize
            await app.callMethod(treeId, 'setCamera', [{dist: 0.001, yaw: 1.4}]);
            const afterSet = await app.callMethod(treeId, 'getViewState', []);
            expect(afterSet.camera.touched).toBe(true);
            expect(afterSet.camera.yaw).toBe(1.4);
            expect(afterSet.camera.dist).toBeGreaterThan(0.1);

            await page.setViewportSize({height: 620, width: 920});
            await expect.poll(async () => (await app.callMethod(treeId, 'getViewState', [])).camera.yaw).toBe(1.4);
            expect((await app.callMethod(treeId, 'getViewState', [])).camera.touched).toBe(true)
        })
    })
});
