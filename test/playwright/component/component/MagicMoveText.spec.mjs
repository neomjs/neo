import {test, expect} from '@playwright/test';

const ids = [];

/**
 * @summary Creates a MagicMoveText inside the empty viewport through the App worker.
 * @param {Object} page
 * @param {Object} config
 * @returns {Promise<String>} The component id
 */
async function create(page, config) {
    const id = await page.evaluate(async config => {
        const result = await Neo.worker.App.createNeoInstance({
            importPath: '../component/MagicMoveText.mjs',
            ntype     : 'magic-move-text',
            parentId  : 'component-test-viewport',
            height    : 100,
            width     : 450,
            ...config
        });
        if (!result.success) throw new Error(`MagicMoveText creation failed: ${result.error.message}`);
        return result.id
    }, config);

    ids.push(id);
    await expect(page.locator(`#${id}`)).toBeVisible();
    return id
}

/**
 * @summary Reads the visible characters of a component in their DOM order, with their offsets
 * inside the content container.
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Array[]>} [text, left, top] per character
 */
function readChars(page, id) {
    return page.locator(`#${id} .neo-content .neo-char`).evaluateAll(nodes => nodes.map(node => [
        node.textContent,
        node.offsetLeft,
        node.offsetTop
    ]))
}

/**
 * @summary Changes a mounted component through the App worker's existing config API.
 * @param {Object} page
 * @param {String} id
 * @param {Object} config
 * @returns {Promise<void>}
 */
async function configure(page, id, config) {
    const result = await page.evaluate(config => Neo.worker.App.setConfigs(config), {id, ...config});
    expect(result.success).toBe(true)
}

test.beforeEach(async ({page}) => {
    ids.length = 0;
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
    await page.evaluate(() => document.fonts.ready)
});

test.afterEach(async ({page}) => {
    for (const id of ids) {
        const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), id);
        expect(result.success).toBe(true)
    }
});

test.describe('Neo.component.MagicMoveText first layout', () => {
    for (const {name, config} of [
        {name: 'a text declared before mount', config: {autoCycle: false}},
        {name: 'a declared text equal to the first cycle entry', config: {
            autoCycle        : true,
            autoCycleInterval: 600000,
            cycleTexts       : ['Magic Move', 'Probe A']
        }}
    ]) {
        test(`MagicMoveText positions ${name} like a text assigned after mount`, async ({page}) => {
            const declared = await create(page, {...config, text: 'Magic Move'}),
                  control  = await create(page, {autoCycle: false});

            await configure(page, control, {text: 'Magic Move'});

            await expect.poll(() => readChars(page, control)).toHaveLength(10);

            const expected = await readChars(page, control);

            // Ten characters on one line: no two of them may share a spot.
            expect(new Set(expected.map(([, left]) => left)).size).toBe(10);

            await expect.poll(() => readChars(page, declared)).toEqual(expected)
        })
    }

    test('MagicMoveText keeps an initially empty text empty and lays out a later text', async ({page}) => {
        const empty   = await create(page, {autoCycle: false}),
              control = await create(page, {autoCycle: false});

        await page.waitForTimeout(300);
        expect(await readChars(page, empty)).toEqual([]);

        await configure(page, empty,   {text: 'Probe A'});
        await configure(page, control, {text: 'Probe A'});

        await expect.poll(() => readChars(page, control)).toHaveLength(7);
        await expect.poll(() => readChars(page, empty)).toEqual(await readChars(page, control))
    });

    test('MagicMoveText moves from a declared text to later texts in visual order', async ({page}) => {
        const id      = await create(page, {autoCycle: false, text: 'Magic Move'}),
              settled = async text => {
                  await expect.poll(async () => [
                      await page.evaluate(id => Neo.worker.App.getConfigs({id, keys: ['isTransitioning', 'text']}), id),
                      (await readChars(page, id)).map(([char]) => char).join('')
                  ]).toEqual([[false, text], text])
              };

        await settled('Magic Move');

        for (const text of ['Probe A', 'Magic Move']) {
            await configure(page, id, {text});
            await settled(text);

            const chars = await readChars(page, id);

            // The DOM order follows the visual order once the transition settled.
            expect(chars.map(([, left]) => left)).toEqual(chars.map(([, left]) => left).toSorted((a, b) => a - b))
        }
    })
});
