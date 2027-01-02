import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Whitebox Neural Link E2E for `Neo.component.GraphScene` agent inspection and steering.
 *
 * Verifies:
 * 1. Answering "what does node 120 depend on?" in 3 Neural Link calls (`find_instances`,
 *    `call_method('getNeighbours')`, `set_instance_properties({graphFocus})`) on the live
 *    `examples/component/graphScene` app and leaving those nodes in focus on screen.
 * 2. Bounded `describeScene()` (< 4 KB UTF-8 JSON) on both the 240-node named scene and the
 *    100,000-node unnamed clustered scene, preserving `{index, position}` for unnamed nodes,
 *    plus read-only `findNodes()` / `getPath()` and reactive steering (`setCamera`, `flyTo`, `time`).
 * 3. Zero Neural Link / extra module requests when loading the example without the Neural Link fixture.
 */
const exampleUrl = '/examples/component/graphScene/index.html';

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

    test('answers "what does node #120 depend on?" in <= 3 Neural Link calls and leaves those nodes in focus', async ({neuralLink, page}) => {
        await page.goto(exampleUrl);
        await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
        await waitForDrawnScene(page, 240);

        const app        = await neuralLink.connectToApp('Neo.examples.component.graphScene');
        const transcript = [];

        // Call 1: discover GraphScene instance and learn its advertised methods via toJSON()
        const instances = await app.findInstances({ntype: 'graphscene'});
        const sceneJson = Array.isArray(instances) ? instances[0] : instances;

        transcript.push({
            call    : 1,
            tool    : 'find_instances',
            params  : {selector: {ntype: 'graphscene'}},
            response: {
                agentMethods: sceneJson?.agentMethods,
                className   : sceneJson?.className,
                drawn       : sceneJson?.drawn,
                graphFocus  : sceneJson?.graphFocus,
                id          : sceneJson?.id,
                nodeCount   : sceneJson?.nodeCount,
                time        : sceneJson?.time
            }
        });

        expect(sceneJson?.id).toBeTruthy();
        expect(sceneJson.className).toBe('Neo.component.GraphScene');
        expect(sceneJson.nodeCount).toBe(240);
        expect(sceneJson.graphFocus).toBeNull();
        expect(sceneJson.agentMethods).toMatchObject({
            describeScene: expect.any(String),
            findNodes    : expect.any(String),
            flyTo        : expect.any(String),
            getNeighbours: expect.any(String),
            getPath      : expect.any(String),
            setCamera    : expect.any(String)
        });

        const graphId = sceneJson.id;

        // Call 2: read-only neighbour query for node 120
        const neighbours = await app.callMethod(graphId, 'getNeighbours', [{name: '#120'}]);

        transcript.push({
            call    : 2,
            tool    : 'call_method',
            params  : {args: [{name: '#120'}], id: graphId, method: 'getNeighbours'},
            response: neighbours
        });

        expect(neighbours.node).toMatchObject({index: 120, name: '#120'});
        expect(neighbours.node.position).toHaveLength(3);
        expect(neighbours.total).toBe(4);
        expect(neighbours.neighbours.map(item => item.name).sort()).toEqual(['#119', '#121', '#141', '#99']);

        // Call 3: focus node 120 and its neighbours through the reactive graphFocus config
        const focusReply = await app.setProperties(graphId, {graphFocus: {depth: 1, nodes: [120]}});

        transcript.push({
            call    : 3,
            tool    : 'set_instance_properties',
            params  : {id: graphId, properties: {graphFocus: {depth: 1, nodes: [120]}}},
            response: focusReply
        });

        expect(transcript.length).toBeLessThanOrEqual(3);
        expect(focusReply.success).toBe(true);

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

    test('describeScene stays under 4 KB for 240 named and 100,000 unnamed clustered nodes, and read queries stay side-effect free', async ({neuralLink, page}) => {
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
        expect(desc240.extent.radius).toBeGreaterThan(0);
        expect(desc240.largest.length).toBeGreaterThan(0);
        expect(desc240.largest[0].name).toMatch(/^#\d+$/);
        expect(desc240.view.visibleCount).toBeGreaterThan(0);
        expect(desc240.view.nodes.length).toBeGreaterThan(0);

        // 2. findNodes ranks exact match before prefix matches
        const found = await app.callMethod(graphId, 'findNodes', [{limit: 5, name: '#12'}]);
        expect(found.matches[0]).toMatchObject({index: 12, name: '#12'});
        expect(found.matches[0].position).toHaveLength(3);

        // 3. getPath answers read-only shortest path (node 0 -> 21 -> 42) without altering focus
        const path = await app.callMethod(graphId, 'getPath', [{from: '#0', to: '#42'}]);
        expect(path.found).toBe(true);
        expect(path.length).toBe(2);
        expect(path.nodes.map(node => node.name)).toEqual(['#0', '#21', '#42']);

        const statsAfterRead = await app.callMethod(graphId, 'getStats', []);
        expect(statsAfterRead.focus).toBeNull();

        // 4. Camera and time steering update renderer state and describeScene output
        await app.setProperties(graphId, {time: 0.75});
        await app.callMethod(graphId, 'setCamera', [{dist: 4.5, pitch: 0.2, target: [0.1, 0.2, 0.3], touched: true, yaw: 0.9}]);

        const afterSteer = await app.callMethod(graphId, 'describeScene', []);
        expect(afterSteer.time).toBe(0.75);
        expect(afterSteer.view.camera).toEqual({dist: 4.5, pitch: 0.2, target: [0.1, 0.2, 0.3], touched: true, yaw: 0.9});

        await app.callMethod(graphId, 'flyTo', ['#120', {duration: 0}]);
        const afterFly = await app.callMethod(graphId, 'describeScene', []);
        expect(afterFly.view.camera.target).toEqual([0.514, -0.004, -0.858]);

        // 5. Switch to the 100,000-node unnamed clustered scene and verify < 4 KB + unnamed index/position
        await page.getByRole('button', {name: '100k clustered'}).click();
        await waitForDrawnScene(page, 100000);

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
        expect(desc100k.clusters.length).toBeGreaterThan(0);
        expect(desc100k.largest.length).toBeGreaterThan(0);
        expect(desc100k.view.visibleCount).toBeGreaterThan(0);
        expect(desc100k.view.nodes.length).toBeGreaterThan(0);

        for (const node of [...desc100k.largest, ...desc100k.view.nodes]) {
            expect(Number.isInteger(node.index)).toBe(true);
            expect(node.name).toBeUndefined();
            expect(node.position).toHaveLength(3)
        }
    });

    test('without Neural Link, the example loads no src/ai/ modules and never imports the WebGL renderer into App Worker', async ({browser}) => {
        const context  = await browser.newContext();
        const page     = await context.newPage();
        const requests = [];

        page.on('request', req => {
            const url = new URL(req.url());

            requests.push(url.pathname)
        });

        try {
            await page.goto(exampleUrl);
            await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
            await waitForDrawnScene(page, 240);

            const aiRequests = requests.filter(pathname => pathname.includes('/src/ai/'));
            expect(aiRequests).toEqual([]);

            // Confirm App Worker never imported Neo.canvas.GraphScene (renderer stays on Canvas Worker only)
            const appWorker = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));
            expect(appWorker).toBeTruthy();

            const hasRendererInAppWorker = await appWorker.evaluate(() => Boolean(globalThis.Neo?.canvas?.GraphScene));
            expect(hasRendererInAppWorker).toBe(false)
        } finally {
            await context.close()
        }
    })
});
