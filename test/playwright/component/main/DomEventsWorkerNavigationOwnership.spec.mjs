import {test, expect} from '@playwright/test';

/**
 * @summary Native default suppression belongs only to the region that explicitly owns the key.
 * Tests the actual main-thread document event listener with native keyboard input, independently
 * of the App Worker scheduling and the real Scheduler/Gantt navigation end-to-end tests.
 */
test('a managed timeline owns Space while its nested native button and generic regions keep their defaults', async ({page}) => {
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});

    await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', [
            '<div id="navigation-owner" role="button" tabindex="0" data-neo-owns-grid-navigation="true" data-neo-worker-keys="ArrowDown Enter Space">',
            '<button id="native-child">Native action</button></div>',
            '<div id="generic-owner" role="button" tabindex="0" data-neo-worker-keys="ArrowDown Space">Generic region</div>'
        ].join(''));

        window.keyOwnership = [];
        window.nativeActivations = 0;
        document.getElementById('native-child').addEventListener('click', () => window.nativeActivations++);
        window.addEventListener('keydown', event => {
            window.keyOwnership.push({id: event.target.id, key: event.key, prevented: event.defaultPrevented})
        })
    });

    await page.locator('#navigation-owner').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');

    await page.locator('#native-child').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');

    await page.locator('#generic-owner').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');

    expect(await page.evaluate(() => window.keyOwnership)).toEqual([
        {id: 'navigation-owner', key: ' ', prevented: true},
        {id: 'navigation-owner', key: 'ArrowDown', prevented: true},
        {id: 'native-child', key: ' ', prevented: false},
        {id: 'native-child', key: 'Enter', prevented: false},
        {id: 'generic-owner', key: 'ArrowDown', prevented: true},
        {id: 'generic-owner', key: ' ', prevented: false}
    ]);
    expect(await page.evaluate(() => window.nativeActivations)).toBe(2)
});
