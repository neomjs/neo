import {test, expect} from '../../fixtures.mjs';

const card = name => ({ntype: 'component', header: {text: name}, html: `Card ${name}`});

/**
 * @summary Several tabs inserted at once into a mounted TabContainer: what the user sees
 * and the App Worker `activeIndex` both follow `activateInsertedTabs`.
 */
test.describe('TabContainer#insert with an array (Neural Link)', () => {
    for (const activate of [true, false]) {
        test(`shows ${activate ? 'the last inserted card' : 'the card that was active'} when activateInsertedTabs is ${activate}`, async ({page, neuralLink}) => {
            await page.goto('/examples/tab/container/index.html');

            const app     = await neuralLink.connectToApp('Neo.examples.tab.container'),
                  pressed = page.locator('.neo-tab-header-button.pressed');

            await expect(pressed).toHaveText('Home');

            const [{id, properties}] = [await app.queryComponent({ntype: 'tab-container'}, ['id', 'bodyContainerId'])].flat(),
                  shown              = page.locator(`#${properties.bodyContainerId} > .neo-active-item`);

            await app.setProperties(id, {activateInsertedTabs: activate});
            await app.callMethod(id, 'insert', [0, [card('C'), card('D')]]);

            await expect(pressed).toHaveText(activate ? 'D' : 'Home');
            await expect(shown).toHaveCount(1);
            await expect(shown).toContainText(activate ? 'Card D' : 'Home');
            await expect.poll(async () => (await app.getComponent(id, ['activeIndex'])).activeIndex)
                .toBe(activate ? 1 : 2)
        })
    }
});
