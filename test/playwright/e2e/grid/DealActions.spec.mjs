import {expect, test} from '../../fixtures.mjs';

test.use({viewport: {width: 1600, height: 900}});

/** @summary Find a deal by its visible title. Grid pool slots change owners after sorting. */
function desk(page, id) {
    const root   = page.locator('#' + id),
          rows   = root.locator('.neo-grid-body [role=row]'),
          harbor = rows.filter({hasText: 'Harbor Museum'});

    return {
        root, rows, harbor,
        action: harbor.getByRole('button', {name: 'Mark won'}),
        notice: root.getByRole('status'),
        redo  : root.getByRole('button', {name: 'Redo', exact: true}),
        status: root.locator('form input[name=status]'),
        undo  : root.getByRole('button', {name: 'Undo', exact: true})
    }
}

/** @summary Check the exact grid cell and form field. The button text also contains "won". */
async function shows(desk, status) {
    await expect(desk.harbor.getByText(status, {exact: true})).toBeVisible();
    await expect(desk.root.locator('form input[name=deal]')).toHaveValue('Harbor Museum');
    await expect(desk.status).toHaveValue(status)
}

test('one saved handler follows its own app grant, current row and store history', async ({page}) => {
    const response = page.waitForResponse(item => item.url().endsWith('/dealActions/handler.json')),
          first    = desk(page, 'first'),
          second   = desk(page, 'second');

    await page.goto('/examples/grid/dealActions/index.html');
    const handler = await (await response).json();
    expect(handler).toEqual({set: {status: 'won'}, on: 'record'});
    await shows(first, 'proposal');
    await shows(second, 'proposal');
    await expect(first.rows.locator('button')).toHaveCount(9);

    // The dedicated App worker is observable even when both Neural Link switches are off.
    const worker = page.workers().find(item => item.url().includes('/worker/App')),
          ids    = await Promise.all([first, second].map(item => item.action.getAttribute('id')));

    expect(await worker.evaluate(ids => {
        const apps    = Neo.appsByName.DealActions,
              stores  = apps.map(app => app.mainView.getStateProvider().getStore('deals')),
              buttons = ids.map(id => Neo.getComponent(id));

        return {
            handlers: buttons.map(button => button.handler),
            last    : Neo.apps[apps[0].windowId] === apps[1],
            linked  : Boolean(Neo.ai?.Client || Neo.config.useAiClient || Neo.config.allowAiClientInTests),
            owners  : apps.map((app, index) => {
                const store = stores[index], view = app.mainView;
                return view.getReference('deals').store === store && store.history.store === store &&
                    view.getStateProvider().getData('deal') === buttons[index].record &&
                    buttons[index].record === store.get('harbor-museum')
            }),
            separate: stores[0] !== stores[1] && stores[0].history !== stores[1].history
        }
    }, ids)).toEqual({handlers: [handler, handler], last: true, linked: false, owners: [true, true], separate: true});

    await first.action.click();
    await expect(first.notice).toHaveText('Read only. This copy stays unchanged.');
    await shows(first, 'proposal');
    await expect(first.undo).toBeDisabled();
    await second.action.click();
    await shows(second, 'won');
    await expect(second.notice).toHaveText('Saved in this copy only. Try Undo.');
    await second.undo.click();
    await shows(second, 'proposal');
    await expect(second.notice).toHaveText('');
    await expect(second.undo).toBeDisabled();
    await second.redo.click();
    await shows(second, 'won');
    await second.undo.click();
    await shows(second, 'proposal');

    await worker.evaluate(() => {
        const [first, second] = Neo.appsByName.DealActions;
        second.set({actionGrants: {person: []}});
        first.set({actionGrants: {person: ['set']}})
    });
    await expect(second.action).toHaveAttribute('id', ids[1]);
    await second.action.click();
    await expect(second.notice).toHaveText('Read only. This copy stays unchanged.');
    await shows(second, 'proposal');
    await expect(second.redo).toBeEnabled();

    const slots = await first.rows.evaluateAll(rows => Object.fromEntries(rows.map(row =>
        [row.querySelector('button').id, row.dataset.recordId])));
    await first.root.getByRole('columnheader', {name: 'Deal', exact: true}).click();
    await expect.poll(() => first.action.getAttribute('id')).not.toBe(ids[0]);
    const recycled = await first.action.getAttribute('id');
    expect(slots[recycled]).toBeTruthy();
    expect(slots[recycled]).not.toBe(await first.harbor.getAttribute('data-record-id'));
    await first.action.click();
    await shows(first, 'won');
    await expect(first.notice).toHaveText('Saved in this copy only. Try Undo.');
    await shows(second, 'proposal');

    const maple = first.rows.filter({hasText: 'Maple Gallery'});
    await maple.getByRole('button', {name: 'Mark won'}).click();
    await expect(first.root.locator('form input[name=deal]')).toHaveValue('Maple Gallery');
    await first.undo.click();
    await expect(maple.getByText('discovery', {exact: true})).toBeVisible();
    await expect(first.status).toHaveValue('discovery');
    await expect(first.harbor.getByText('won', {exact: true})).toBeVisible()
});
