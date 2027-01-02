import {expect, test} from '../../fixtures.mjs';

const guide = '/apps/portal/index.html#/learn/tutorials/BuildADraftFirstDispatchBridge';

/**
 * @summary Runs the first lesson in the Portal. The App Worker owns the booking, while the page shows
 * the selector, the pending proposal and the result of the last attempt to file.
 * @param {import('@playwright/test').Page} page
 * @param {Object} neuralLink
 * @returns {Promise<Object>}
 */
async function openLesson(page, neuralLink) {
    await page.goto(guide);
    const live = page.locator('.neo-code-live-preview').first();

    await live.getByText('Preview', {exact: true}).click();
    await expect(live.getByText(/^R0 · South Weir .*08:30$/)).toBeVisible();

    const app    = await neuralLink.connectToApp('Portal'),
          filed  = await app.queryComponent({reference: 'filed'}, ['parentId']),
          viewId = filed[0].properties.parentId,
          read   = () => app.getComponent(viewId, ['draft', 'revision', 'rows']);

    return {
        file: live.getByRole('button', {name: 'File move', exact: true}),
        live,
        read,
        slot: live.getByLabel('South Weir start (UTC)')
    }
}

test.describe('Dispatch Bridge without a drag', () => {
    test.use({hasTouch: true, viewport: {width: 390, height: 844}});

    test('a second choice can go stale, then be proposed and filed again', async ({page, neuralLink}) => {
        const {live, slot, file, read} = await openLesson(page, neuralLink),
              advance                  = live.getByRole('button', {name: 'Advance revision'}),
              times                    = ['08:25', '08:30', '08:35', '08:40', '08:45', '08:50', '08:55', '09:00'],
              options                  = slot.locator('option:not([value=""])');

        await expect(options).toHaveText(times.filter(t => t !== '08:30'));
        await live.evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
        for (const control of [slot, file, advance]) {
            await expect(control).toBeInViewport({ratio: 1});
            expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        }

        await slot.selectOption({label: '08:35'});
        await expect(live.getByText('South Weir proposed for 08:35 · not filed.', {exact: true})).toBeVisible();
        const staged = await read();

        expect(staged.draft).toMatchObject({start: 515, basedOn: 0});
        expect(staged.rows.find(row => row.id === 'weir').start).toBe(510);

        await file.tap();
        await expect(live.getByText('R1 · South Weir starts at 08:35', {exact: true})).toBeVisible();
        await expect(options).toHaveText(times.filter(t => t !== '08:35'));
        await slot.selectOption({label: '09:00'});
        await expect.poll(async () => (await read()).draft).toMatchObject({start: 540, basedOn: 1});
        await advance.tap();
        await expect.poll(read).toMatchObject({revision: 2, draft: {start: 540, basedOn: 1}});
        await file.tap();
        await expect(live.getByText('Stale proposal from R1. Choose a new time for R2.', {exact: true})).toBeVisible();
        await expect(live.getByText('R2 · South Weir starts at 08:35', {exact: true})).toBeVisible();

        const refused = await read();

        expect(refused.draft).toBeNull();
        expect(refused.rows.find(row => row.id === 'weir').start).toBe(515);
        await expect(slot).toHaveValue('');

        await slot.selectOption({label: '09:00'});
        await expect.poll(async () => (await read()).draft).toMatchObject({start: 540, basedOn: 2});
        await file.tap();
        await expect(live.getByText('R3 · South Weir starts at 09:00', {exact: true})).toBeVisible();
        await file.tap();
        await expect(live.getByText('Propose a move first.', {exact: true})).toBeVisible();
        expect((await read()).revision).toBe(3)
    })
});

test('the drag stages the same draft and a pinned drag clears it', async ({page, neuralLink}) => {
    await page.setViewportSize({width: 1440, height: 900});
    const {live, slot, read} = await openLesson(page, neuralLink);

    for (const id of ['weir', 'jetty']) {
        const bar = live.locator(`.neo-timeline-bar[data-event-id="${id}"]`);

        await bar.hover();
        const {x, y, width, height} = await bar.boundingBox();

        await page.mouse.down();
        await page.mouse.move(x + width / 2 + 20, y + height / 2, {steps: 10});
        await page.mouse.up();

        if (id === 'weir') {
            await expect.poll(async () => (await read()).draft).toMatchObject({start: 515, basedOn: 0});
            await expect(slot.locator('option:checked')).toHaveText('08:35')
        } else {
            await expect(live.getByText('That booking is pinned.', {exact: true})).toBeVisible();
            await expect(slot).toHaveValue('');
            expect(await read()).toMatchObject({draft: null, revision: 0})
        }
    }
});
