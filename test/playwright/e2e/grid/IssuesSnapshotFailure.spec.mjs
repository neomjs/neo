import {expect, test} from '../../fixtures.mjs';

const SNAPSHOT = 'https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/data/neo_issues.json*';

for (const {failure, width} of [{failure: 'network', width: 1440}, {failure: 'HTTP 503', width: 390}]) {
    test(`Issues grid recovers from ${failure} at ${width}px without an unhandled worker error`, async ({page}) => {
        let requests = 0;

        await page.setViewportSize({width, height: 900});
        await page.route(SNAPSHOT, route => {
            if (++requests === 1) {
                return failure === 'network' ? route.abort('failed') : route.fulfill({
                    status: 503, headers: {'access-control-allow-origin': '*'}, body: 'Unavailable'
                })
            }

            return route.fulfill({json: [{
                id   : 1, title: 'The recovered snapshot', summary: 'A real retry', type: 'Bug', area: 'Grid',
                state: 'Open', author: 'example', created: '2026-10-11', comments: 1
            }]})
        });
        await page.route('https://github.com/**', route => route.fulfill({status: 404}));
        await page.goto('/examples/grid/issues/index.html');

        const retry = page.getByRole('button', {name: 'Retry snapshot'}),
              state = page.locator('.issues-heading-subtitle'),
              title = page.locator('.neo-grid-body .neo-grid-cell-text:not(.neo-grid-row-measure *)').filter({hasText: /^The recovered snapshot$/});

        await expect(state).toHaveText('Issue snapshot unavailable');
        await expect(retry).toBeVisible();
        expect(requests).toBe(1);

        await retry.click();
        await expect(title).toBeVisible();
        await expect(state).toContainText('1 issues opened');
        await expect(retry).toBeHidden();
        expect(requests).toBe(2)
    })
}
