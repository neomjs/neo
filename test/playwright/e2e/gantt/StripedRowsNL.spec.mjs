import {test, expect} from '../../fixtures.mjs';

test('the Gantt View\'s stripedRows reaches the locked Task column and the timeline, and Stripe rows toggles it', async ({page, neuralLink}) => {
    await page.goto('/examples/gantt/basic/index.html');
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    // How many grid bodies paint at least one even row
    const stripedBodies = () => page.evaluate(() =>
        [...document.querySelectorAll('.neo-grid-body')].filter(body => body.querySelector('.neo-grid-row.neo-even')).length
    );

    const app     = await neuralLink.connectToApp('GanttBasic');
    const [gantt] = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']);
    const bodies  = async () => (await app.findInstances({className: 'Neo.gantt.Body'}, ['id', 'stripedRows'])).map(entry => entry.properties ?? entry);

    expect((await bodies()).length).toBe(2);
    await expect.poll(stripedBodies).toBe(2);

    // A view config set on the Gantt merges into its View and reaches both bodies, not only the center one
    await app.setProperties(gantt.id, {view: {stripedRows: false}});
    await expect.poll(async () => (await bodies()).map(body => body.stripedRows)).toEqual([false, false]);
    await expect.poll(stripedBodies).toBe(0);

    await app.setProperties(gantt.id, {view: {stripedRows: true}});
    await expect.poll(stripedBodies).toBe(2);

    // The header toggle drives the same config
    const stripes = page.getByRole('button', {name: 'Stripe rows', exact: true});
    await expect(stripes).toHaveAttribute('aria-pressed', 'true');
    await stripes.click();
    await expect(stripes).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(stripedBodies).toBe(0);
    await stripes.click();
    await expect(stripes).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(stripedBodies).toBe(2)
});
