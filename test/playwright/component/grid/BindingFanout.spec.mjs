import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Measure the same transition in real Grid cell components with a single shared
 * state change. NEO_JSON_MEASURE=1 npm run test-components -- BindingFanout runs the full comparison.
 * The ordinary component suite exercises the same checks on a small grid without scoring host speed.
 */
test('one state change reaches every visible Grid binding', async ({page}, testInfo) => {
    const full     = process.env.NEO_JSON_MEASURE === '1',
          side     = full ? 100 : 5,
          count    = side ** 2,
          selector = '.neo-grid-body .bound-cell',
          samples  = [];

    test.setTimeout(full ? 540000 : 60000);
    await page.setViewportSize(full ? {width: 6260, height: 3110} : {width: 800, height: 600});
    await page.route('**/empty-viewport/neo-config.json', async route => {
        const response = await route.fetch(),
              config   = await response.json();

        config.useSharedWorkers = false;
        config.mainThreadAddons.push('ResizeObserver');
        await route.fulfill({json: config})
    });

    /** @summary Start each arm with a new App Worker and a real Store and Provider. */
    const open = async expression => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeVisible();

        const app = page.workers().find(worker => worker.url().includes('/worker/App'));

        const available = await app.evaluate(async ({expression, side}) => {
            const {default: Grid}     = await import('/src/grid/Container.mjs'),
                  {default: Label}    = await import('/src/component/Label.mjs'),
                  {default: Provider} = await import('/src/state/Provider.mjs'),
                  {default: Store}    = await import('/src/data/Store.mjs'),
                  fields              = Array.from({length: side}, (_, i) => 'c' + i),
                  text                = expression ? "pulse ? '11' : '22'" : data => data.pulse ? '11' : '22';

            Neo.getComponent('component-test-viewport').add({
                module       : Grid,
                id           : 'bound-grid',
                height       : side * 30 + 90,
                width        : side * 62 + 48,
                rowHeight    : 30,
                body         : {bufferColumnRange: 0},
                view         : {bufferRowRange: 0},
                stateProvider: {module: Provider, data: {pulse: true}},
                store        : {
                    module: Store,
                    model : {fields: ['id', ...fields].map(name => ({name, type: 'Integer'}))},
                    data  : Array.from({length: side}, (_, row) => ({
                        id: row + 1, ...Object.fromEntries(fields.map((field, i) => [field, row * side + i]))
                    }))
                },
                columns: fields.map(dataField => ({
                    dataField, text: dataField, type: 'component', width: 62, useBindings: true,
                    component: {module: Label, cls: ['bound-cell'], bind: {text}}
                }))
            });

            return typeof Provider.prototype.evaluateExpression === 'function'
        }, {expression, side});

        await expect(page.locator(selector)).toHaveCount(count, {timeout: 30000});

        const entries = await app.evaluate(() => {
            const grid     = Neo.getComponent('bound-grid'),
                  provider = grid.getStateProvider();

            return grid.body.items.flatMap(row => Object.entries(row.components)
                .filter(([, cell]) => cell.bind?.text && cell.getStateProvider() === provider)
                .map(([field, cell]) => [cell.id, grid.body.getRecordId(row.record) + ':' + field]))
        });

        expect(new Map(entries).size).toBe(count);
        expect(new Set(entries.map(([, place]) => place)).size).toBe(count);
        await page.evaluate(entries => {window.cellOwners = entries}, entries);
        return {app, available}
    };

    /** @summary Check cell identity, record and field coverage, text and clipping outside the timed interval. */
    const check = async expected => {
        const result = await page.evaluate(async ({selector, expected}) => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

            window.bindingObserver?.disconnect();

            const grid    = document.querySelector('.neo-grid-view').getBoundingClientRect(),
                  owners  = new Map(window.cellOwners),
                  visible = node => node.checkVisibility({opacityProperty: true, visibilityProperty: true});

            for (const node of document.querySelectorAll(selector)) {
                const cell = node.closest('.neo-grid-cell'),
                      row  = cell.closest('.neo-grid-row'),
                      box  = node.getBoundingClientRect(),
                      clip = cell.getBoundingClientRect();

                if (owners.get(node.id) !== row.dataset.recordId + ':' + cell.dataset.field ||
                    !visible(node) || node.textContent.trim() !== expected ||
                    box.width <= 0 || box.height <= 0 ||
                    box.top < Math.max(0, grid.top, clip.top) || box.left < Math.max(0, grid.left, clip.left) ||
                    box.bottom > Math.min(innerHeight, grid.bottom, clip.bottom) ||
                    box.right > Math.min(innerWidth, grid.right, clip.right)) {
                    return {id: node.id, text: node.textContent, expected, box, clip, grid}
                }

                owners.delete(node.id)
            }
            return {hidden: document.hidden, missing: owners.size, regressed: !!window.bindingRegressed}
        }, {selector, expected});

        expect(result).toEqual({hidden: false, missing: 0, regressed: false})
    };

    /** @summary Timestamp the first mutation batch with every changed text, before scanning the batch. */
    const change = async (app, pulse) => {
        await page.evaluate(({selector, expected}) => {
            const nodes = [...document.querySelectorAll(selector)];

            window.boundAt = null;
            window.bindingRegressed = false;
            window.bindingObserver = new MutationObserver(() => {
                const at = performance.timeOrigin + performance.now();

                if (nodes.every(node => node.isConnected && node.textContent.trim() === expected)) {
                    window.boundAt ??= at
                } else if (window.boundAt !== null) {
                    window.bindingRegressed = true
                }
            });
            window.bindingObserver.observe(document.querySelector('.neo-grid-body'), {
                characterData: true, childList: true, subtree: true
            })
        }, {selector, expected: pulse ? '11' : '22'});

        const {start, workerMs} = await app.evaluate(value => {
            const provider = Neo.getComponent('bound-grid').getStateProvider(),
                  before   = performance.now();

            provider.setData('pulse', value);
            return {start: performance.timeOrigin + before, workerMs: performance.now() - before}
        }, pulse);

        const end   = await page.waitForFunction(() => window.boundAt, null, {timeout: 20000}),
              domMs = await end.jsonValue() - start;

        expect(domMs).toBeGreaterThan(0);
        return {workerMs, domMs}
    };

    const first = await open(false),
          arms  = first.available
              ? (full ? [false, true, true, false, false, true, true, false] : [false, true])
              : (full ? [false, false, false] : [false]);

    for (const [run, expression] of arms.entries()) {
        const {app} = run ? await open(expression) : first;

        await check('11');
        for (let step = 0; step < (full ? 7 : 2); step++) {
            const pulse  = step % 2 === 1,
                  sample = await change(app, pulse);

            await check(pulse ? '11' : '22');
            samples.push({run, expression, pulse, ...sample})
        }
    }

    if (full) {
        /** @summary Give each measured change equal weight, including each page's first change. */
        const median = (expression, key) => {
            const times = samples.filter(row => row.expression === expression).map(row => row[key]).sort((a, b) => a - b),
                  mid   = Math.floor(times.length / 2);

            return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2
        };

        const summarize = expression => ({domMs: median(expression, 'domMs'), workerMs: median(expression, 'workerMs')}),
              baseline  = summarize(false),
              candidate = first.available ? summarize(true) : null,
              ratio     = candidate ? candidate.domMs / baseline.domMs : null,
              verdict   = ratio === null ? 'unscored without expression support' : ratio <= 1.1 ? 'holds' : 'lost',
              summary   = {count, baseline, candidate, ratio, verdict};

        console.table(samples);
        console.log('D5', summary);
        await testInfo.attach('bindings.json', {
            body: JSON.stringify({...summary, samples}), contentType: 'application/json'
        })
    }
});
