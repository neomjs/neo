import {expect, test} from '../../fixtures.mjs';

const
    GUIDE_URL = '/apps/portal/index.html#/learn/guides/datahandling/Scheduler',
    HINT      = 'Drag or resize a booking to propose a change';

/**
 * @summary Drags `handle` by `dx` pixels through real pointer events, ending on `targetRow` when one is given.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} handle A bar, or one of its resize handles
 * @param {Number} dx
 * @param {import('@playwright/test').Locator|null} [targetRow=null]
 */
async function drag(page, handle, dx, targetRow=null) {
    await expect(handle).toBeVisible();

    if (targetRow) await expect(targetRow).toBeVisible();

    // hover() waits until the booking stands still and receives the pointer; measuring before
    // that can press beside it while the page is still moving, so no drag starts (#24821)
    await handle.hover();

    const
        box    = await handle.boundingBox(),
        rowBox = targetRow ? await targetRow.boundingBox() : null,
        x      = box.x + box.width / 2,
        y      = box.y + box.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, rowBox ? rowBox.y + rowBox.height / 2 : y, {steps: 12});
    await page.mouse.up()
}

/**
 * @summary Resolves the resource row name whose band holds the vertical centre of `bar`.
 * @param {import('@playwright/test').Locator} bar
 * @param {Object<String, import('@playwright/test').Locator>} rows Locked resource rows by name
 * @returns {Promise<String|null>}
 */
async function rowOfBar(bar, rows) {
    const barBox = await bar.boundingBox();

    if (!barBox) return null;

    const y = barBox.y + barBox.height / 2;

    for (const [name, row] of Object.entries(rows)) {
        const box = await row.boundingBox();

        if (!box) continue;

        if (y >= box.y && y <= box.y + box.height) return name
    }

    return null
}

/**
 * The Scheduler guide's draft example holds a pointer drop or resize as a proposal: the booking stays in its filed slot
 * until Confirm writes it once, Cancel discards it, the application's overlap rule refuses a clashing proposal without
 * touching the booking, and a keyboard edit still writes at once.
 */
test('the Scheduler guide holds a pointer drop as a draft until Confirm writes it once', async ({page}) => {
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));

    await page.setViewportSize({width: 1440, height: 1000});
    await page.goto(GUIDE_URL);
    await expect(page.locator('.neo-app-content-component').locator('h1')).toHaveText('Building Resource Schedulers');

    const live = page.locator('.neo-code-live-preview').nth(1);

    await live.getByText('Preview', {exact: true}).click();
    await live.evaluate(el => el.scrollIntoView({block: 'center'}));

    const
        status        = live.getByText(/^(Drag or resize|Proposed:|Refused:)/),
        confirm       = live.getByRole('button', {name: 'Confirm'}),
        cancel        = live.getByRole('button', {name: 'Cancel'}),
        scoreMix      = live.locator('.neo-timeline-bar[data-event-id="ev-2"]'),
        rowOf         = name => live.locator('.neo-grid-row').filter({hasText: name}).first(),
        rows          = {'Mixing Suite': rowOf('Mixing Suite'), 'Rehearsal Room': rowOf('Rehearsal Room')},
        rehearsal     = rows['Rehearsal Room'],
        filedIn       = () => rowOfBar(scoreMix, rows),
        expectFiledAt = async (room, dx, width) => {
            await expect.poll(filedIn).toBe(room);
            await expect.poll(async () => (await scoreMix.boundingBox())?.x ?? null, 'the bar sits where its record files it')
                .toBeCloseTo(filed.x + dx, 0);
            await expect.poll(async () => (await scoreMix.boundingBox())?.width ?? null, 'the bar keeps its filed duration')
                .toBeCloseTo(width, 0)
        };

    await expect(status).toHaveText(HINT);
    await expect(confirm).toBeDisabled();
    await expect.poll(filedIn).toBe('Mixing Suite');

    await expect(scoreMix).toBeVisible();

    const filed = await scoreMix.boundingBox();

    // A drop onto the Rehearsal Room at 08:00 (+3h at 30px per hour) becomes a proposal; the booking stays put
    await drag(page, scoreMix, 90, rehearsal);
    await expect(status).toHaveText('Proposed: Score Mix → Rehearsal Room, Mon 08:00 to Mon 11:00');
    await expect(confirm).toBeEnabled();
    await expectFiledAt('Mixing Suite', 0, 90);

    // Cancel discards the proposal and writes nothing
    await cancel.click();
    await expect(status).toHaveText(HINT);
    await expect(confirm).toBeDisabled();
    await expectFiledAt('Mixing Suite', 0, 90);

    // A resize is drafted the same way: one more hour is proposed, the filed bar keeps its three hours
    await drag(page, scoreMix.locator('.neo-resizable-end'), 30);
    await expect(status).toHaveText('Proposed: Score Mix → Mixing Suite, Mon 05:00 to Mon 09:00');
    await expectFiledAt('Mixing Suite', 0, 90);
    await cancel.click();
    await expect(status).toHaveText(HINT);

    // A proposal that overlaps String Rehearsal (02:00 to 05:00) is refused and the booking is left intact
    await drag(page, scoreMix, -60, rehearsal);
    await expect(status).toHaveText('Proposed: Score Mix → Rehearsal Room, Mon 03:00 to Mon 06:00');
    await confirm.click();
    await expect(status).toHaveText('Refused: String Rehearsal already holds that room');
    await expect(confirm).toBeDisabled();
    await expectFiledAt('Mixing Suite', 0, 90);

    // Confirm writes a valid proposal once and disables itself
    await drag(page, scoreMix, 90, rehearsal);
    await expect(status).toHaveText('Proposed: Score Mix → Rehearsal Room, Mon 08:00 to Mon 11:00');
    await confirm.click();
    await expectFiledAt('Rehearsal Room', 90, 90);
    await expect(status).toHaveText(HINT);
    await expect(confirm).toBeDisabled();

    // A keyboard edit is not drafted: ArrowRight writes one 30-minute snap step (15px) at once
    await scoreMix.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expectFiledAt('Rehearsal Room', 105, 90);
    await expect(status).toHaveText(HINT);
    await expect(confirm).toBeDisabled();

    expect(errors).toEqual([])
});
