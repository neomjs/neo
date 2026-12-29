import {test, expect} from '@playwright/test';

const example           = '/examples/board/salesPipeline/';
const generatedZoneKey  = /"(?:columnSortZone|sortZone)":/;
const generatedZonePath = /(?:^|\.)(?:columnSortZone|sortZone)(?:\.|$)/;
/**
 * @summary Opens Sales Pipeline in a fresh App Worker, optionally replaying a saved mainView config.
 * @param {Object} browser @param {String} baseURL @param {String} [saved]
 * @returns {Promise<{app: Object, errors: String[], page: Object}>}
 */
async function open(browser, baseURL, saved) {
    const page = await browser.newPage({baseURL, viewport: {width: 1440, height: 900}}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    await page.route('**/neo-config.json', async route => route.fulfill({json: {...await (await route.fetch()).json(), useAiClient: false, useSharedWorkers: false}}));
    if (saved) await page.route('**/app.mjs', route => route.fulfill({
        contentType: 'text/javascript',
        body       : `import {resolveStartTheme} from '../../../src/util/Theme.mjs';
            import Viewport from './Viewport.mjs';
            const saved = JSON.parse(${JSON.stringify(saved)});
            export const onStart = () => Neo.app({mainView: saved, name: 'BoardSalesPipeline'});`
    }));
    await page.goto(example + 'index.html');
    await expect(page.locator('.sales-pipeline-board .neo-board-card').first()).toBeVisible();
    return {app: page.workers().find(worker => worker.url().includes('/worker/App')), errors, page}
}

/**
 * @summary Waits for armed board zones and reads ownership, callability, column order, and saved config.
 * @param {Object} app @param {Boolean} [columns=false]
 * @returns {Promise<Object>}
 */
function read(app, columns=false) {
    return app.evaluate(async columns => {
        const view = Object.values(Neo.apps)[0].mainView;
        for (let i = 0; i < 100; i++) {
            const board = view.getReference('board'), cards = board ? [...board.cardMap.values()] : [];
            if (board?.sortZone && (!columns || board.columnSortZone) && cards.length && cards.every(card => (card.wrapperCls || []).includes('neo-draggable'))) break;
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        const board = view.getReference('board'), missing = [], data = view.toConfig({missing});
        const find  = value => value && typeof value === 'object' ? (value.className === 'Neo.board.Container' ? value : Object.values(value).map(find).find(Boolean)) : null, zone = (instance, methods) => instance ? {id: instance.id, owner: instance.owner === board, callable: methods.every(name => typeof instance[name] === 'function')} : null;
        return {boardConfig: find(data), boardId: board.id, columnOrder: board.items.map(column => column.status), columnSortZone: zone(board.columnSortZone, ['adjustItemCls', 'armColumn']), columnsResortable: board.columnsResortable, json: JSON.stringify(data), missing, sortZone: zone(board.sortZone, ['adjustItemCls', 'armCard'])}
    }, columns)
}

/**
 * @summary Drags between two elements with real pointer events and waits for the drag proxy.
 * @param {Object} page @param {String} from @param {String} to
 * @param {Number|null} [start=null] @param {Number|null} [end=null]
 * @returns {Promise<void>}
 */
async function drag(page, from, to, start=null, end=null) {
    const a = await page.locator(from).boundingBox(), b = await page.locator(to).boundingBox();
    expect(a).toBeTruthy(); expect(b).toBeTruthy();
    const x = a.x + (start ?? a.width / 2), y = a.y + a.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y, {steps: 4});
    await expect(page.locator('.neo-dragproxy')).toBeVisible();
    await page.mouse.move(b.x + (end ?? b.width / 2), y, {steps: 16}); await page.mouse.up()
}

test.describe('Board zone replay', () => {
    test('saved Sales Pipeline reopens card dragging in fresh workers with column dragging still disabled', async ({browser, baseURL}) => {
        const source = await open(browser, baseURL), before = await read(source.app);
        expect(before.sortZone).toMatchObject({owner: true, callable: true});
        expect(before.columnSortZone).toBeNull(); expect(before.columnsResortable).toBe(false);
        expect(before.boardConfig.columnsResortable).toBe(false); expect(before.boardConfig).not.toHaveProperty('sortZone'); expect(before.boardConfig).not.toHaveProperty('columnSortZone');
        expect(before.json).not.toMatch(generatedZoneKey);
        expect(before.missing.filter(path => generatedZonePath.test(path))).toEqual([]);
        await source.page.close();
        const reopened = await open(browser, baseURL, before.json), state = await read(reopened.app);
        expect(reopened.page).not.toBe(source.page); expect(state.sortZone).toMatchObject({owner: true, callable: true});
        expect(state.columnSortZone).toBeNull(); expect(state.columnsResortable).toBe(false);
        await drag(reopened.page, `[id="${state.boardId}__card__harbor-museum"]`, `[id="${state.boardId}__col__negotiation"]`);
        await expect.poll(() => reopened.app.evaluate(key => Object.values(Neo.apps)[0].mainView.getReference('board').store.get(key)?.status, 'harbor-museum')).toBe('negotiation');
        const saved = await read(reopened.app);
        expect(saved.boardConfig.columnsResortable).toBe(false); expect(saved.boardConfig).not.toHaveProperty('sortZone'); expect(saved.boardConfig).not.toHaveProperty('columnSortZone');
        expect(saved.json).not.toMatch(generatedZoneKey);
        expect(saved.missing.filter(path => generatedZonePath.test(path))).toEqual([]);
        await reopened.page.close();
        const second = await open(browser, baseURL, saved.json), final = await read(second.app);
        expect(second.page).not.toBe(reopened.page); expect(final.sortZone).toMatchObject({owner: true, callable: true});
        expect(final.columnSortZone).toBeNull(); expect(final.columnsResortable).toBe(false); expect(second.errors).toEqual([]);
        expect(reopened.errors).toEqual([]); await second.page.close()
    });

    test('enabled fixture reopens both zones, drags a card and a column, and tears down without a second zone', async ({browser, baseURL}) => {
        const source = await open(browser, baseURL);
        await source.app.evaluate(() => { Object.values(Neo.apps)[0].mainView.getReference('board').columnsResortable = true });
        const before = await read(source.app, true);
        expect(before.sortZone).toMatchObject({owner: true, callable: true});
        expect(before.columnSortZone).toMatchObject({owner: true, callable: true});
        expect(before.columnsResortable).toBe(true); expect(before.columnOrder).toEqual(['discovery', 'proposal', 'negotiation', 'won']);
        expect(before.boardConfig).not.toHaveProperty('sortZone'); expect(before.boardConfig).not.toHaveProperty('columnSortZone');
        expect(before.json).not.toMatch(generatedZoneKey); expect(before.missing.filter(path => generatedZonePath.test(path))).toEqual([]);
        await source.page.close();
        const reopened = await open(browser, baseURL, before.json), state = await read(reopened.app, true);
        expect(reopened.page).not.toBe(source.page); expect(state.sortZone).toMatchObject({owner: true, callable: true});
        expect(state.columnSortZone).toMatchObject({owner: true, callable: true}); expect(state.columnOrder).toEqual(before.columnOrder);
        expect(state.boardConfig).not.toHaveProperty('sortZone'); expect(state.boardConfig).not.toHaveProperty('columnSortZone');
        await drag(reopened.page, `[id="${state.boardId}__card__harbor-museum"]`, `[id="${state.boardId}__col__negotiation"]`);
        await expect.poll(() => reopened.app.evaluate(key => Object.values(Neo.apps)[0].mainView.getReference('board').store.get(key)?.status, 'harbor-museum')).toBe('negotiation');
        await drag(reopened.page, `[id="${state.boardId}__col__negotiation"] .neo-board-column-header`, `[id="${state.boardId}__col__discovery"] .neo-board-column-header`, 80, 24);
        await expect.poll(() => read(reopened.app, true).then(result => result.columnOrder)).toEqual(['negotiation', 'discovery', 'proposal', 'won']);
        const lifecycle = await reopened.app.evaluate(() => {
            const board = Object.values(Neo.apps)[0].mainView.getReference('board'), ids = [board.sortZone.id, board.columnSortZone.id];
            board.dragResortable = false; board.dragResortable = true; board.columnsResortable = false; board.columnsResortable = true;
            const after = [board.sortZone.id, board.columnSortZone.id], zones = [board.sortZone, board.columnSortZone]; board.destroy();
            return {after, destroyed: zones.map(zone => zone.isDestroyed === true), ids, left: [board.sortZone, board.columnSortZone]}
        });
        expect(lifecycle.ids).toEqual([state.sortZone.id, state.columnSortZone.id]); expect(lifecycle.after).toEqual(lifecycle.ids);
        expect(lifecycle.destroyed).toEqual([true, true]); expect(lifecycle.left).toEqual([null, null]); expect(reopened.errors).toEqual([]);
        await reopened.page.close()
    })
});
