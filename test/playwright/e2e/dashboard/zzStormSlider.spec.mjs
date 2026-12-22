import {expect, test} from '../../fixtures.mjs';

const route = '/examples/tidewatchWatchroom/';

/** @summary Finds an action by its visible label rather than its position in a pane. */
const button = (page, name) => page.getByRole('button', {name, exact: true});

test('A Stormglass slot handle survives successive pointer moves without filing', async ({page}) => {
    await page.goto(route + '#/stormglass');
    await button(page, 'Start Stormglass exercise').click();
    await button(page, 'Fill today’s board').click();
    await page.getByRole('button', {name: /^Move (Sedge Basin|Outer Estuary|Morrow Creek|South Weir)$/}).first().click();

    const slider           = page.getByRole('slider', {name: /^Move .* start$/}),
          original         = await slider.elementHandle(),
          box              = await slider.boundingBox(),
          y                = box.y + box.height / 2,
          {max, min, step} = await slider.evaluate(({max, min, step}) => ({max: +max, min: +min, step: +step}));

    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();

    // Every step repaints the panel around the handle: it has to stay under the pointer, there and back
    for (const ratio of [0.65, 0.2]) {
        await page.mouse.move(box.x + box.width * ratio, y, {steps: 6});
        await expect.poll(async () => Math.abs(await slider.inputValue() - min - (max - min) * ratio)).toBeLessThan(step)
    }

    await page.mouse.up();

    expect(await original.evaluate(element => element.isConnected)).toBe(true);
    await expect(page.locator('.storm-revision')).toContainText('LIVE R0')
});

test('A Stormglass weather button keeps the focus when Enter repaints the panel', async ({page}) => {
    await page.goto(route + '#/stormglass');
    await button(page, 'Start Stormglass exercise').click();

    const stronger = button(page, 'Stronger');

    await stronger.focus();
    await page.keyboard.press('Enter');
    await expect(stronger).toHaveAttribute('aria-pressed', 'true');
    await expect(stronger).toBeFocused()
});
