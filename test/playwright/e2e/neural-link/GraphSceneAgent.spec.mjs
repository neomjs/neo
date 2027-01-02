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
 * 4. Full inspection and steering (`describeScene`, `getViewState` with birth-time filtering at
 *    `time = 0` vs `time = 1`, `findNodes`, `getNeighbours`, and clamped resize-persistent `setCamera`)
 *    on `examples/worker/livingTree`, where `DeskCoordinator` feeds the Canvas Worker directly and
 *    the component has no `scene` of its own (`component.scene === null`).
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

        test('describeScene, getViewState (with birth-time filtering), findNodes, getNeighbours, and clamped setCamera work on Living Tree', async ({neuralLink, page}) => {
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

            // Wait until the Canvas Worker has drawn at least one frame with the planted scene
            await expect.poll(async () => {
                const stats = await app.callMethod(treeId, 'getStats', []);

                return Boolean(stats?.counts?.nodes > 0 && stats.frames > 0 && !stats.owed)
            }, {message: 'Living Tree scene planted and drawn in Canvas Worker', timeout: 30000}).toBe(true);

            // 1. describeScene reads directly from TreeScene in the Canvas Worker (< 4 KB)
            const desc  = await app.callMethod(treeId, 'describeScene', []);
            const bytes = Buffer.byteLength(JSON.stringify(desc), 'utf8');

            expect(bytes).toBeLessThan(4096);
            expect(desc.counts.nodes).toBeGreaterThan(10000);
            expect(desc.counts.edges).toBeGreaterThan(10000);
            expect(desc.counts.named).toBeGreaterThan(0);
            expect(desc.extent.radius).toBeGreaterThan(0);
            expect(desc.largest.length).toBeGreaterThan(0);
            expect(desc.view.visibleCount).toBeGreaterThan(0);
            expect(desc.view.nodes.length).toBeGreaterThan(0);

            // 2. getViewState filters out unborn lights at time = 0 and shows born lights at time = 1
            await app.setProperties(treeId, {time: 0});
            const viewAtZero = await app.callMethod(treeId, 'getViewState', []);
            expect(viewAtZero.visibleCount).toBe(0);
            expect(viewAtZero.nodes).toEqual([]);

            await app.setProperties(treeId, {time: 1});
            const viewAtFull = await app.callMethod(treeId, 'getViewState', [{limit: 10}]);
            expect(viewAtFull.visibleCount).toBeGreaterThan(0);
            expect(viewAtFull.nodes.length).toBeGreaterThan(0);

            // 3. findNodes discovers bough labels on the renderer scene
            const community = await app.callMethod(treeId, 'findNodes', [{name: 'Community'}]);
            expect(community.total).toBe(1);
            expect(community.matches[0].label).toBe('Community');

            // 4. getNeighbours resolves node 0 (even with component.scene === null) and strand-joint edges
            const row0 = await app.callMethod(treeId, 'getNeighbours', [{index: 0}]);
            expect(row0.node).toMatchObject({index: 0});
            expect(row0.node.position).toHaveLength(3);

            // Last node in TreeScene is a strand joint with at least one connected edge
            const strandNeighbours = await app.callMethod(treeId, 'getNeighbours', [{index: desc.counts.nodes - 1}]);
            expect(strandNeighbours.node).toMatchObject({index: desc.counts.nodes - 1});
            expect(strandNeighbours.total).toBeGreaterThan(0);
            expect(strandNeighbours.neighbours.length).toBeGreaterThan(0);

            // 5. setCamera clamps extreme dist, sets touched=true, and survives a viewport resize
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
