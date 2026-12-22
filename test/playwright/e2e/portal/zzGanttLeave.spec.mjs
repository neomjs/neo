import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const HOSTS = {docs: '/docs/index.html#/reference/', portal: '/docs-preview/'};

/**
 * Opens the class page which runs the chart with a header menu, leaves it, and comes back: every error of both workers.
 */
for (const [host, root] of Object.entries(HOSTS)) {
    test(`${host}: leaving the chart with a header menu`, async ({page}) => {
        test.setTimeout(120000);
        ensureDocsOutput();

        const errors = [],
              open   = id => page.evaluate(([host, id]) => host === 'docs'
                  ? location.hash = '#/reference/' + id
                  : Neo.main.DomEvents.setRoute('/docs-preview/' + id), [host, id]),
              visit  = async (id, live) => {
                  await open(id);
                  await expect(page.locator('.class-intro h1')).toHaveText(id, {timeout: 15000});
                  live && await expect(page.locator('.docs-example-stage .neo-gantt-dependency-layer, .docs-example-stage [id$="__dependency-layer"]').first())
                      .toBeAttached({timeout: 20000});
                  await page.waitForTimeout(1200)
              };

        page.on('pageerror', error => errors.push('page: ' + error.message));
        page.on('console', message => message.type() === 'error' && errors.push('console: ' + message.text()));

        await page.goto(root + 'Neo.core.Base');
        await expect(page.locator('.class-intro h1')).toHaveText('Neo.core.Base');
        await page.waitForTimeout(1500);
        console.log(`WALK ${host} | start errors ${errors.splice(0).length}`);

        await visit('Neo.gantt.AddColumnButton', true);
        await visit('Neo.core.Base');
        await visit('Neo.gantt.AddColumnButton', true);
        await visit('Neo.gantt.Container', true);
        await visit('Neo.core.Base');

        console.log(`WALK ${host} | after leaving twice: ${errors.length} errors | ${[...new Set(errors.map(text => text.slice(0, 130)))].join(' || ')}`);
        expect(errors).toEqual([])
    })
}
