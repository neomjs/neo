import {expect, test} from '../../fixtures.mjs';

const
    route  = '/examples/tidewatchWatchroom/',
    button = (page, name) => page.getByRole('button', {name, exact: true}),
    round  = box => [box.x, box.y, box.width, box.height].map(value => value.toFixed(1)).join(' ');

/**
 * The drag of `TidewatchWatchroom.spec.mjs`, once as it is and once with a wait for a slider which stands still.
 */
for (const variant of ['as it is', 'hover first']) {
    test(`slider drag ${variant}`, async ({page}) => {
        await page.goto(route + '#/stormglass');
        await button(page, 'Start Stormglass exercise').click();
        await button(page, 'Fill today’s board').click();
        await page.getByRole('button', {name: /^Move (Sedge Basin|Outer Estuary|Morrow Creek|South Weir)$/}).first().click();

        const slider = page.getByRole('slider', {name: /^Move .* start$/});

        variant === 'hover first' && await slider.hover();

        const
            box = await slider.boundingBox(),
            y   = box.y + box.height / 2;

        await page.mouse.move(box.x + box.width * 0.3, y);
        await page.mouse.down();

        const before = await slider.inputValue();

        await page.mouse.move(box.x + box.width * 0.65, y, {steps: 6});
        await page.mouse.up();

        await page.waitForTimeout(1500);

        const
            after = await slider.inputValue(),
            later = await slider.boundingBox();

        console.log(`WALK ${variant} | ${before} -> ${after} | ${round(box)} | later ${round(later)}`);

        expect(after).not.toBe(before)
    });
}
