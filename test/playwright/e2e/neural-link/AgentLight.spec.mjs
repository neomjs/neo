import {expect, test} from '@playwright/test';

const ADA    = 'neo-opus-ada',
      JULIA  = 'neo-gemini-julia',
      LIGHT  = '.neo-agent-light',
      TAG    = '.neo-agent-light-tag',
      amber  = 'rgb(239, 177, 70)',
      bronze = 'rgb(247, 157, 100)';

/**
 * @summary Two agents in one running app, as the person at its screen sees them.
 *
 * Which request leaves a light and what it says is covered by the unit spec `ai/AgentLight.spec.mjs`, and the light itself
 * by `HighlightComponent.spec.mjs`. This spec is about names: whose light it is, for how long, and that a name can be read.
 * It drives the App Worker's own client with two writer pairs, so it needs no bridge.
 */
test.describe('Agent lights', () => {
    test.setTimeout(90000);

    let app, button;

    /**
     * @summary Sends a request as one of the agents. A lease ends with the request, so the other one may write next.
     * @param {String} agentId
     * @param {String} method
     * @param {Object} params
     * @returns {Promise<Object>}
     */
    const as = (agentId, method, params) => app.evaluate(async ({agentId, method, params}) => {
        const {Client} = Neo.ai, writer = {agentId, sessionId: agentId};

        try {
            return await Client.handleTestRequest(method, params, writer)
        } finally {
            await Client.handleAgentDisconnected(writer)
        }
    }, {agentId, method, params});

    const setText = (agentId, text) => as(agentId, 'set_instance_properties', {id: button, properties: {text}});

    /**
     * @summary Reads the tags in one moment: which there are, which leave the window and which cover another one. Tags that
     * faded meanwhile are missing from `tags`, so a test that polls cannot pass on an empty window.
     * @param {Object} page
     * @returns {Promise<{covered: String[], outside: String[], tags: String[]}>}
     */
    const readTags = page => page.locator(TAG).evaluateAll(nodes => {
        const tags = nodes.map(node => ({box: node.getBoundingClientRect(), text: node.textContent})),
              text = tag => tag.text;

        return {
            covered: tags.filter(({box: a}, i) => tags.some(({box: b}, j) => i !== j &&
                a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).map(text),
            outside: tags.filter(({box}) => box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight).map(text),
            tags   : tags.map(text)
        }
    });

    const readable = (...tags) => ({covered: [], outside: [], tags});

    const open = async (page, agentLights) => {
        await page.route('**/neo-config.json*', async route => {
            const response = await route.fetch(), config = await response.json();

            await route.fulfill({response, json: {...config, agentLights, allowAiClientInTests: true}})
        });

        await page.goto('/examples/button/base/index.html');
        await expect(page.locator('.neo-button').first()).toBeVisible({timeout: 60000});

        app    = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));
        button = await app.evaluate(() => Neo.manager.Component.items.find(item => item.exampleComponent).exampleComponent.id)
    };

    const names = {[ADA]: {color: amber, name: 'Ada'}, [JULIA]: {color: bronze, name: 'Julia'}};

    test('one asks and the other answers on the same button, and both names can be read', async ({page}) => {
        await open(page, names);

        await setText(JULIA, 'What is the capital of France?');
        await expect(page.locator(LIGHT)).toHaveCSS('outline-color', bronze);
        await expect(page.locator(TAG)).toHaveText(['Juliaset text']);

        await setText(ADA, 'Paris');
        await expect(page.locator(`#${button}`)).toContainText('Paris');
        await expect(page.locator(LIGHT), 'one light, in the color of the one who came last').toHaveCount(1);
        await expect(page.locator(LIGHT)).toHaveCSS('outline-color', amber);
        await expect.poll(() => readTags(page)).toEqual(readable('Adaset text', 'Juliaset text'));

        // Each one's time runs on its own: Ada stays while Julia has left
        await expect.poll(async () => {await setText(ADA, 'Paris'); return page.locator(TAG).allTextContents()}, {timeout: 6000}).toEqual(['Adaset text']);
        await expect(page.locator(LIGHT)).toHaveCount(0, {timeout: 6000})
    });

    test('a short light does not end one that has longer to shine', async ({page}) => {
        const point = (agentId, duration) => as(agentId, 'highlight_component', {componentId: button, options: {duration}});

        await open(page, names);
        await point(ADA, 5000);
        await point(JULIA, 600);

        await expect(page.locator(TAG)).toHaveText(['Julia', 'Ada']);
        await expect(page.locator(TAG)).toHaveText(['Ada']);
        await expect(page.locator(LIGHT)).not.toHaveClass(/neo-agent-light-leaving/)
    });

    test('every light has a name, on a component and on one that fills the window', async ({page}) => {
        await open(page, names);

        const viewport = await app.evaluate(() => Neo.manager.Component.items.find(item => item.exampleComponent).id);

        await setText(ADA, 'first');
        await as(ADA, 'set_instance_properties', {id: viewport, properties: {role: 'main'}});

        await expect(page.locator(LIGHT)).toHaveCount(2);
        await expect.poll(() => readTags(page)).toEqual(readable('Adaset text', 'Adaset role'))
    });

    test('a component an agent adds has its light as soon as it is in the page', async ({page}) => {
        await open(page, names);

        const added  = page.locator(TAG, {hasText: 'added button'}),
              parent = await app.evaluate(id => Neo.getComponent(id).parentId, button);

        // The first light loads the addon. The next one arrives at once, before its component is in the page
        await setText(ADA, 'Paris');
        await expect(page.locator(TAG)).toBeVisible();
        await as(JULIA, 'call_method', {args: [{id: 'added', ntype: 'button', text: 'Paris'}], id: parent, method: 'add', undoKind: 'create_component'});

        await expect(added).toBeVisible();
        expect((await page.locator(LIGHT, {has: added}).boundingBox()).width).toBeCloseTo((await page.locator('#added').boundingBox()).width, 0)
    });

    test('names stay apart and in the window, on a component inside its container and at the edges', async ({page}) => {
        await open(page, names);

        const parent = await app.evaluate(id => Neo.getComponent(id).parentId, button);

        for (const place of [
            {left: '0px', top: '0px'},
            {right: '0px', top: '0px'},
            {bottom: '0px', left: '0px'},
            {bottom: '0px', right: '0px'}
        ]) {
            await page.locator(`#${button}`).evaluate((node, place) => {
                Object.assign(node.style, {bottom: 'auto', left: 'auto', position: 'fixed', right: 'auto', top: 'auto', width: '40px', ...place})
            }, place);

            await as(JULIA, 'set_instance_properties', {id: parent,  properties: {cls: ['a-class'], style: {}}});
            await as(ADA,   'set_instance_properties', {id: button, properties: {badgeText: '1', iconCls: 'fa fa-home', text: 'x'}});

            await expect.poll(() => readTags(page), JSON.stringify(place)).toEqual(readable('Juliaset cls, style', 'Adaset badgeText, iconCls, text'))
        }
    });

    test('a long name is cut, and markup in it stays text', async ({page}) => {
        await open(page, true);
        await as('<img src=x onerror=alert(1)> ' + 'agent-'.repeat(20), 'set_instance_properties', {id: button, properties: {text: 'x'}});

        await expect(page.locator(TAG)).toContainText('<img src=x');
        expect(await page.locator(`${TAG} img`).count()).toBe(0);
        expect((await page.locator(TAG).boundingBox()).width).toBeLessThan(300)
    });

    test('an app that did not ask for lights loads nothing when an agent writes', async ({page}) => {
        await open(page, false);
        await setText(ADA, 'Paris');

        await expect(page.locator(`#${button}`)).toContainText('Paris');
        expect(await page.evaluate(() => ({
            addon: Boolean(Neo.main.addon.AgentLight),
            light: document.querySelectorAll('.neo-agent-light').length,
            sheet: [...document.styleSheets].some(({href}) => href?.includes('AgentLight'))
        }))).toEqual({addon: false, light: 0, sheet: false})
    })
});
