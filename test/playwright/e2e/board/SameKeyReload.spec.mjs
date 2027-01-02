import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The sales pipeline example reloaded through `store.setData` with the same keys: every load replaces each
 * Record and its Card, and a replacement whose status or lane changed must leave exactly one DOM node per key, in the
 * column and position the model gives it.
 *
 * The records and the board are read and written in the App Worker; the DOM is read on the page.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/SameKeyReload.spec.mjs
 */
const
    statuses = ['discovery', 'proposal', 'negotiation', 'won'],
    // Runs fn(board, arg) in the App Worker against the example's only board
    inWorker = (page, fn, arg) => page.workers().find(worker => worker.url().includes('worker/App')).evaluate(
        ({arg, source}) => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');
            return new Function('board', 'arg', `return (${source})(board, arg)`)(board, arg)
        },
        {arg, source: fn.toString()}
    ),
    // Replaces the store data. `replaced`: every key got a new Record; `retired`: every previous Card was destroyed
    // and its key has a different successor Card
    load = (page, data) => inWorker(page, (board, data) => {
        const records = data.map(item => board.store.get(item.id)),
              cards   = [...board.cardMap];

        board.store.setData(data);

        return {
            replaced: data.every((item, index) => board.store.get(item.id) !== records[index]),
            retired : cards.every(([key, card]) => card.isDestroyed && board.cardMap.get(key) !== card)
        }
    }, data),
    // The keys of one body's card nodes in DOM order, read from the page
    domKeys = (page, boardId, status, lane=null) => page.evaluate(({boardId, lane, status}) => {
        const prefix = `${boardId}__card__`,
              column = document.getElementById(`${boardId}__col__${status}${lane ? `__${lane}` : ''}`);
        return [...column?.querySelectorAll('.neo-board-card') || []]
            .map(node => node.id).filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length))
    }, {boardId, lane, status}),
    // Waits until every column's DOM keys equal its model keys, in order; resolves to the model
    compare = async (page, boardId) => {
        const model = await inWorker(page, (board, statuses) => Object.fromEntries(statuses.map(status =>
            [status, board.getColumnRecords(status).map(record => record.id)])), statuses);

        await expect.poll(async () => {
            const dom = {};
            for (const status of statuses) {
                dom[status] = await domKeys(page, boardId, status)
            }
            return dom
        }).toEqual(model);

        return model
    },
    open = async page => {
        const errors = [];

        page.on('pageerror', err => errors.push(err.message));

        await page.goto('/examples/board/salesPipeline/index.html');
        await page.locator('.neo-board-card').first().waitFor({timeout: 30000});
        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

        const {data, id} = await inWorker(page, board => ({
            data: board.store.items.map(record => ({
                amount: record.amount, color: record.color, id: record.id, order: record.order, owner: record.owner,
                status: record.status, title: record.title
            })),
            id: board.id
        }));

        return {boardId: id, data, errors}
    };

test.describe('Board, sales pipeline example: reloading the same keys', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 900, width: 1440}});

    test('a replacement that leaves and returns to a column keeps one node per key in model order', async ({page}) => {
        const {boardId, data, errors} = await open(page),
              card                    = key => page.locator(`[id="${boardId}__card__${key}"]`),
              moved                   = data.map(deal => deal.id === 'harbor-museum' ? {...deal, status: 'negotiation', order: 1001} : {...deal});

        expect(await load(page, moved)).toEqual({replaced: true, retired: true});
        expect((await compare(page, boardId)).negotiation).toEqual(['summit-center', 'oak-studio', 'harbor-museum']);

        // The return trip, with the content changed as well
        expect(await load(page, data.map(deal => deal.id === 'harbor-museum'
            ? {...deal, amount: 19000, owner: 'Morgan', title: 'Harbor Annex'} : {...deal}))).toEqual({replaced: true, retired: true});

        const model = await compare(page, boardId);
        expect(model.proposal).toEqual(['harbor-museum', 'river-theatre', 'bay-aquarium']);
        expect(model.negotiation).toEqual(['summit-center', 'oak-studio']);
        await expect(page.locator(`[id="${boardId}__col__proposal__summary"]`)).toContainText('$31,000');
        await expect(card('harbor-museum')).toHaveCount(1);
        await expect(card('harbor-museum')).toContainText('Harbor Annex');
        await expect(card('harbor-museum')).toContainText('$19,000');
        await expect(card('harbor-museum')).toContainText('Morgan');

        // The old Card is retired and the successor answers a further edit
        const edit = await inWorker(page, board => {
            const record = board.store.get('harbor-museum');
            record.title = 'Harbor Wing';
            return board.getCard(record).record === record
        });
        expect(edit).toBe(true);
        await expect(card('harbor-museum')).toContainText('Harbor Wing');
        await expect(card('harbor-museum')).toHaveCount(1);
        expect(errors).toEqual([])
    });

    test('one load that swaps two deals across columns places both', async ({page}) => {
        const {boardId, data, errors} = await open(page);

        expect(await load(page, data.map(deal =>
            deal.id === 'harbor-museum' ? {...deal, status: 'negotiation', order: 1001}
          : deal.id === 'summit-center' ? {...deal, status: 'proposal', order: -1}
          : {...deal}))).toEqual({replaced: true, retired: true});

        const model = await compare(page, boardId);
        expect(model.proposal).toEqual(['summit-center', 'river-theatre', 'bay-aquarium']);
        expect(model.negotiation).toEqual(['oak-studio', 'harbor-museum']);
        expect(errors).toEqual([])
    });

    test('a changed key on the intermediate load and an ordinary move both stay in sync', async ({page}) => {
        const {boardId, data, errors} = await open(page);

        // Changed-key control: the intermediate load gives Harbor a new key
        await load(page, data.map(deal => deal.id === 'harbor-museum' ? {...deal, id: 'harbor-2', status: 'negotiation', order: 1001} : {...deal}));
        expect((await compare(page, boardId)).negotiation).toEqual(['summit-center', 'oak-studio', 'harbor-2']);
        await load(page, data.map(deal => ({...deal})));
        expect((await compare(page, boardId)).proposal).toEqual(['harbor-museum', 'river-theatre', 'bay-aquarium']);

        // An ordinary move keeps the live Card
        const kept = await inWorker(page, board => {
            const before = board.getCard('harbor-museum');
            board.moveCard({key: 'harbor-museum', status: 'negotiation'});
            return board.getCard('harbor-museum') === before
        });
        expect(kept).toBe(true);
        expect((await compare(page, boardId)).negotiation).toEqual(['summit-center', 'oak-studio', 'harbor-museum']);
        expect(errors).toEqual([])
    });

    test('a replacement that changes only its lane returns to the right row', async ({page}) => {
        const {boardId, data, errors} = await open(page),
              // Rows follow first-seen order, so West (the first deal's lane) renders first. Harbor starts there: on
              // the return its successor's node lands before the stale one in the DOM.
              lanes                   = data.map((deal, index) => ({...deal, lane: deal.id === 'harbor-museum' || !(index % 2) ? 'west' : 'east'})),
              harborLane              = 'west',
              otherLane               = 'east';

        await load(page, lanes);
        await inWorker(page, board => {board.laneField = 'lane'});
        await expect.poll(() => domKeys(page, boardId, 'proposal', harborLane)).toContain('harbor-museum');

        await load(page, lanes.map(deal => deal.id === 'harbor-museum' ? {...deal, lane: otherLane} : {...deal}));
        await expect.poll(() => domKeys(page, boardId, 'proposal', otherLane)).toContain('harbor-museum');

        expect(await load(page, lanes.map(deal => ({...deal})))).toEqual({replaced: true, retired: true});

        for (const lane of [harborLane, otherLane]) {
            const model = await inWorker(page, (board, lane) =>
                board.getColumnRecords('proposal', lane).map(record => record.id), lane);

            expect(model.includes('harbor-museum')).toBe(lane === harborLane);
            await expect.poll(() => domKeys(page, boardId, 'proposal', lane)).toEqual(model)
        }

        await expect(page.locator(`[id="${boardId}__card__harbor-museum"]`)).toHaveCount(1);
        expect(errors).toEqual([])
    })
});
