import {expect, test}     from '../../fixtures.mjs';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';

const portal     = '/docs-preview/',
      standalone = '/docs/index.html#/reference/',
      cases      = [
          ['Neo.data.Store', 'pageSize', 'Tables#loading-changes-what-all-rows-means',
              'Loading changes what “all rows” means', 'serverSide'],
          ['Neo.grid.Container', 'columns', 'Grids#grouped-column-headers',
              'Grouped Column Headers', 'headerGroups']
      ];

test.beforeAll(ensureDocsOutput);

/**
 * @summary Wait for the text and the following two frames that position the restored article.
 * @param {Object} page
 */
async function settle(page) {
    await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
}

/**
 * @summary A successful shell response alone cannot establish that the linked passage was found.
 * @param {Object} lesson
 * @param {String} path
 * @param {String} title
 */
async function verifyPassage(lesson, path, title) {
    const heading = lesson.locator('.neo-app-content-component').getByRole('heading', {name: title, exact: true});

    await expect(heading).toBeVisible({timeout: 15000});
    expect(lesson.url()).toContain('/learn/guides/datahandling/' + path);
    await expect.poll(() => heading.evaluate(node => {
        const bounds = node.getBoundingClientRect(),
              frame  = node.closest('.neo-app-content-page-container').getBoundingClientRect();

        return bounds.top >= Math.max(0, frame.top) - 1 &&
            bounds.bottom <= Math.min(innerHeight, frame.bottom) + 1
    })).toBe(true)
}

/**
 * @summary Check operating examples, including an actual second page from the Store.
 * @param {Object} example
 * @param {String} demo
 */
async function verifyExample(example, demo) {
    await expect(example).toHaveURL(new RegExp('/examples/grid/' + demo + '/index.html'));
    expect(await example.evaluate(() => window.opener === null)).toBe(true);

    if (demo === 'serverSide') {
        const receipt = example.locator('.server-side-request');
        await expect(receipt).toContainText('50 of 100,000 rows');
        await example.getByRole('button', {name: 'Next', exact: true}).click();
        await expect(receipt).toContainText(/page 2.*size 50.*50 of 100,000 rows/)
    } else {
        const group = example.locator('.neo-grid-header-group-cell').filter({hasText: 'Q1'}).first();
        await expect(group).toHaveAttribute('aria-colspan', '3');
        await expect(group).toBeInViewport()
    }
}

for (const [host, base] of [['Portal', portal], ['Standalone', standalone]]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        for (const [cls, member, guide, title, demo] of cases) {
            test(`${host} ${width} · ${member} → passage → demo → original reading position`, async ({page}) => {
                const article   = page.locator('.docs-shell .reference-content'),
                      heading   = article.locator('h1'),
                      link      = article.locator('.member-card-head a').filter({hasText: new RegExp('^' + member + '$')}),
                      guideLink = article.locator('.practice-guide'),
                      demoLink  = article.locator('.practice-demo'),
                      offset    = () => article.evaluate(node => node.scrollTop),
                      report    = {host, width, member, practiceRequests: 0};

                page.context().on('request', request => {
                    if (new URL(request.url()).pathname.endsWith('/practice.json')) report.practiceRequests++
                });

                try {
                    await page.setViewportSize({width, height});
                    await page.goto(base + cls);
                    await expect(heading).toHaveText(cls);
                    await settle(page);
                    await link.evaluate(node => node.scrollIntoView({block: 'center', behavior: 'instant'}));
                    await expect(link).toBeInViewport();
                    report.classBefore = await offset();
                    expect(report.classBefore).toBeGreaterThan(0);
                    expect(report.practiceRequests).toBe(0);
                    await link.click();
                    await expect(heading).toHaveText(member);
                    await expect(guideLink).toHaveText(title);
                    await expect(demoLink).toBeVisible();
                    await expect(demoLink).toHaveAttribute('rel', 'noopener noreferrer');
                    await settle(page);
                    const memberUrl     = page.url(),
                          documentStart = await page.evaluate(() => performance.timeOrigin);
                    await guideLink.focus();
                    await expect(guideLink).toBeInViewport();
                    report.memberBefore = await offset();
                    const start   = Date.now(),
                          pending = base === portal ? Promise.resolve(page) : page.context().waitForEvent('page');

                    await guideLink.press('Enter');
                    const lesson = await pending;
                    if (lesson !== page) await lesson.setViewportSize({width, height});
                    await verifyPassage(lesson, guide, title);
                    report.guideMs = Date.now() - start;

                    if (lesson === page) {
                        await expect(article).toHaveCount(0);
                        await page.goBack()
                    } else {
                        expect(await lesson.evaluate(() => window.opener === null)).toBe(true);
                        await lesson.close()
                    }
                    await expect(heading).toHaveText(member);
                    await settle(page);
                    expect(page.url()).toBe(memberUrl);
                    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
                    report.memberBack = await offset();
                    report.focus = await page.evaluate(() => document.activeElement.tagName);
                    await expect.soft(guideLink).toBeFocused();
                    expect.soft(Math.abs(report.memberBack - report.memberBefore)).toBeLessThanOrEqual(1);
                    const openDemo = Date.now(),
                          child    = page.context().waitForEvent('page');
                    await demoLink.click();
                    const example = await child;
                    await example.setViewportSize({width, height});
                    await verifyExample(example, demo);
                    report.demoMs = Date.now() - openDemo;
                    await example.close();

                    await expect(heading).toHaveText(member);
                    await page.goBack();
                    await expect(heading).toHaveText(cls);
                    await settle(page);
                    report.classBack = await offset();
                    expect(Math.abs(report.classBack - report.classBefore)).toBeLessThanOrEqual(1);
                    await expect(link).toBeInViewport();
                    expect(report.practiceRequests).toBe(1)
                } finally {
                    console.log('PRACTICE_REPORT', JSON.stringify(report))
                }
            })
        }
    }
}

test('no lesson on landing or an unrelated class, and one existing Button launcher', async ({page}) => {
    const article = page.locator('.docs-shell .reference-content'),
          count   = {requests: 0};

    page.context().on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/practice.json')) count.requests++
    });
    for (const [url, title] of [['/docs', 'Neo.mjs API Reference'], [portal + 'Neo.util.HashHistory', 'Neo.util.HashHistory']]) {
        await page.goto(url);
        await expect(article.locator('h1')).toHaveText(title);
        await expect(article.locator('.practice-links')).toHaveCount(0);
        expect(count.requests).toBe(0)
    }
    await page.goto(portal + 'Neo.button.Base');
    await expect(article.locator('.try-example')).toBeVisible();
    await expect.poll(() => count.requests).toBe(1);
    await settle(page);
    await expect(article.locator('.example-link, .practice-demo')).toHaveCount(1)
});

test('the Dock guide remains on the phone and its desktop launch appears after widening', async ({page}) => {
    const nav = page.locator('.practice-links');

    await page.setViewportSize({width: 390, height: 844});
    await page.goto(portal + 'Neo.dashboard.dock.Workspace');
    await expect(nav.locator('.practice-guide')).toHaveText('Adopting docking in your application');
    await expect(nav.locator('.practice-demo')).toBeHidden();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(nav.locator('.practice-demo')).toBeVisible()
});
