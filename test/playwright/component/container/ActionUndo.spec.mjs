import {test, expect} from '@playwright/test';

const VIEW_ID = 'action-undo-view';

const readView = async (page, keys) => {
    const reply = await page.evaluate(data => Neo.worker.App.getConfigs(data), {id: VIEW_ID, keys});

    return reply?.data ?? reply
};

const runCmd = async (page, seq, payload) => {
    await page.evaluate(data => Neo.worker.App.setConfigs(data), {
        id     : VIEW_ID,
        command: {...payload, seq}
    });

    await expect.poll(async () => {
        const [raw] = await readView(page, ['lastResultJson']);

        return JSON.parse(raw).seq
    }).toBe(seq);

    const [raw] = await readView(page, ['lastResultJson']);

    return JSON.parse(raw).result
};

const readState = async page => {
    const [raw] = await readView(page, ['stateJson']);

    return JSON.parse(raw)
};

const domBarIds = page => page.locator('#action-undo-bar > *').evaluateAll(els => els.map(el => el.id));

test.describe('Mounted Chromium reversible component actions (#25364)', () => {
    let seq = 0;

    test.beforeEach(async ({page}) => {
        seq = 0;
        await page.goto('test/playwright/component/apps/action-undo/index.html');
        await page.waitForSelector('#action-undo-clear', {state: 'visible'});
        await expect(page.locator('#action-undo-status')).toHaveText('pending');
        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status'])
    });

    test('middle-slot create -> rename -> remove with saved state-action handler clicks cleanly across two Undo/Redo cycles', async ({page}) => {
        const created = await runCmd(page, ++seq, {
            op    : 'run',
            index : 1,
            action: {
                create: {
                    ntype    : 'button',
                    reference: 'approve',
                    text     : 'Approve',
                    handler  : {on: 'state', set: {status: 'approved'}}
                },
                in: 'bar'
            }
        });

        expect(created.status).toBe('committed');
        const id = created.results[0].value.id;

        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', id, 'action-undo-status']);
        await expect(page.locator(`#${id}`)).toHaveText('Approve');

        // Real click in Chromium before rename & removal
        await page.locator(`#${id}`).click();
        await expect(page.locator('#action-undo-status')).toHaveText('approved');
        await page.locator('#action-undo-clear').click();
        await expect(page.locator('#action-undo-status')).toHaveText('pending');

        // Rename then remove
        expect((await runCmd(page, ++seq, {op: 'run', action: {on: 'approve', set: {text: 'Ship it'}}})).status).toBe('committed');
        await expect(page.locator(`#${id}`)).toHaveText('Ship it');

        expect((await runCmd(page, ++seq, {op: 'run', action: {remove: 'approve'}})).status).toBe('committed');
        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status']);

        for (let cycle = 1; cycle <= 2; cycle++) {
            // Undo remove -> restores same generated id between Clear and Status with working click
            expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', id, 'action-undo-status']);
            await expect(page.locator(`#${id}`)).toHaveText('Ship it');

            await page.locator(`#${id}`).click();
            await expect(page.locator('#action-undo-status')).toHaveText('approved');
            await page.locator('#action-undo-clear').click();
            await expect(page.locator('#action-undo-status')).toHaveText('pending');

            // Undo rename -> 'Approve'
            expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
            await expect(page.locator(`#${id}`)).toHaveText('Approve');

            // Undo create -> removed from DOM
            expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status']);

            // Redo create -> restored in middle slot with working click
            expect(await runCmd(page, ++seq, {op: 'redo'})).toMatchObject({redone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', id, 'action-undo-status']);
            await expect(page.locator(`#${id}`)).toHaveText('Approve');
            await page.locator(`#${id}`).click();
            await expect(page.locator('#action-undo-status')).toHaveText('approved');
            await page.locator('#action-undo-clear').click();
            await expect(page.locator('#action-undo-status')).toHaveText('pending');

            // Redo rename -> 'Ship it'
            expect(await runCmd(page, ++seq, {op: 'redo'})).toMatchObject({redone: true});
            await expect(page.locator(`#${id}`)).toHaveText('Ship it');

            // Redo remove -> removed again
            expect(await runCmd(page, ++seq, {op: 'redo'})).toMatchObject({redone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status'])
        }
    });

    test('named up.onApprove callback clicked before removal works after Undo/Redo and refuses occupied slot until cleared', async ({page}) => {
        const created = await runCmd(page, ++seq, {
            op    : 'run',
            index : 1,
            action: {
                create: {
                    ntype    : 'button',
                    reference: 'approve',
                    text     : 'Approve',
                    handler  : 'up.onApprove'
                },
                in: 'bar'
            }
        });

        expect(created.status).toBe('committed');
        const id = created.results[0].value.id;

        // Click BEFORE removal so bindCallback binds handler on the live instance
        await page.locator(`#${id}`).click();
        await expect(page.locator('#action-undo-status')).toHaveText('approved-by-callback');
        expect((await readState(page)).approveCalls).toBe(1);

        expect((await runCmd(page, ++seq, {op: 'run', action: {remove: 'approve'}})).status).toBe('committed');
        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status']);

        // Refusal control: occupying the slot refuses Undo without losing the Undo entry
        await runCmd(page, ++seq, {op: 'occupy'});
        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-occupant', 'action-undo-status']);
        expect((await runCmd(page, ++seq, {op: 'undo'})).undone).toBe(false);
        expect((await readState(page)).committedCount).toBe(2);

        // Clearing the extra occupant lets the very same Undo entry work across two cycles
        await runCmd(page, ++seq, {op: 'clearOccupant'});
        await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status']);

        for (let cycle = 1; cycle <= 2; cycle++) {
            expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', id, 'action-undo-status']);

            await page.locator('#action-undo-clear').click();
            await expect(page.locator('#action-undo-status')).toHaveText('pending');
            await page.locator(`#${id}`).click();
            await expect(page.locator('#action-undo-status')).toHaveText('approved-by-callback');
            expect((await readState(page)).approveCalls).toBe(1 + cycle);

            expect(await runCmd(page, ++seq, {op: 'redo'})).toMatchObject({redone: true});
            await expect.poll(() => domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status'])
        }
    });

    test('refused over-budget beforeSetText expansion publishes neither insert nor remove events and adds zero DOM nodes', async ({page}) => {
        await runCmd(page, ++seq, {op: 'resetEvents'});

        const refused = await runCmd(page, ++seq, {
            op    : 'run',
            index : 1,
            action: {
                create: {
                    ntype    : 'action-undo-expanding-button',
                    reference: 'too-big',
                    text     : 'expand'
                },
                in: 'bar'
            }
        });

        expect(refused.status).toBe('refused');
        expect(refused.results).toEqual([]);

        // Allow any late microtask or VDOM flush to settle
        await page.waitForTimeout(100);

        const state = await readState(page);
        expect(state.barEvents).toEqual([]);
        expect(state.barItemIds).toEqual(['action-undo-clear', 'action-undo-status']);
        expect(state.committedCount).toBe(0);
        expect(await domBarIds(page)).toEqual(['action-undo-clear', 'action-undo-status'])
    });

    test('occupied tail slot from a real person click refuses Undo and Redo until cleared, then replays cleanly', async ({page}) => {
        await runCmd(page, ++seq, {op: 'installPersonAdder'});
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status'
        ]);

        // Create Approve at the tail (no index -> appended at end)
        const created = await runCmd(page, ++seq, {
            op    : 'run',
            action: {
                create: {
                    ntype    : 'button',
                    reference: 'approve',
                    text     : 'Approve',
                    handler  : {on: 'state', set: {status: 'approved'}}
                },
                in: 'bar'
            }
        });

        expect(created.status).toBe('committed');
        const id = created.results[0].value.id;
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status',
            id
        ]);

        // Click Approve, then remove it
        await page.locator(`#${id}`).click();
        await expect(page.locator('#action-undo-status')).toHaveText('approved');
        await page.locator('#action-undo-clear').click();
        await expect(page.locator('#action-undo-status')).toHaveText('pending');

        expect((await runCmd(page, ++seq, {op: 'run', action: {remove: 'approve'}})).status).toBe('committed');
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status'
        ]);

        // Real person click appends an untracked button into the tail slot
        await page.locator('#action-undo-person-adder').click();
        await expect.poll(async () => (await domBarIds(page)).length).toBe(4);
        const idsWithPerson = await domBarIds(page);
        const personId      = idsWithPerson[3];

        // Undo of remove MUST refuse because the tail slot is occupied
        expect((await runCmd(page, ++seq, {op: 'undo'})).undone).toBe(false);
        expect(await domBarIds(page)).toEqual(idsWithPerson);
        expect((await readState(page)).committedCount).toBe(2);
        expect((await readState(page)).redoCount).toBe(0);

        // Removing the person button lets the exact same Undo succeed cleanly
        await runCmd(page, ++seq, {op: 'removeTail'});
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status'
        ]);
        expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status',
            id
        ]);
        expect(personId).not.toBe(id);

        // Undo create -> Approve absent; person click occupies tail again -> Redo of create MUST refuse
        expect(await runCmd(page, ++seq, {op: 'undo'})).toMatchObject({undone: true});
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status'
        ]);

        await page.locator('#action-undo-person-adder').click();
        await expect.poll(async () => (await domBarIds(page)).length).toBe(4);
        const idsWithPerson2 = await domBarIds(page);

        expect((await runCmd(page, ++seq, {op: 'redo'})).redone).toBe(false);
        expect(await domBarIds(page)).toEqual(idsWithPerson2);
        expect((await readState(page)).committedCount).toBe(0);
        expect((await readState(page)).redoCount).toBe(2);

        // Removing obstruction lets Redo of create succeed cleanly
        await runCmd(page, ++seq, {op: 'removeTail'});
        expect(await runCmd(page, ++seq, {op: 'redo'})).toMatchObject({redone: true});
        await expect.poll(() => domBarIds(page)).toEqual([
            'action-undo-person-adder',
            'action-undo-clear',
            'action-undo-status',
            id
        ])
    })
});
