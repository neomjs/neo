import {statSync}                 from 'node:fs';
import path                       from 'node:path';
import {createFileServer, listen} from '../../../../buildScripts/util/fileServer.mjs';
import {expect, test}             from '../../fixtures.mjs';
import {ensureDocsOutput}         from '../../util/docsOutput.mjs';

const portal     = '/docs/',
      standalone = '/docs/index.html#/reference/',
      cases      = [
          ['Neo.data.Store', 'pageSize', 'Tables#loading-changes-what-all-rows-means',
              'Loading changes what “all rows” means', 'serverSide'],
          ['Neo.grid.Container', 'columns', 'Grids#grouped-column-headers',
              'Grouped Column Headers', 'headerGroups']
      ];

// Page request events miss the Portal's shared worker. Measure both hosts at the server.
const requests = [];
let origin, server;

test.beforeAll(async () => {
    ensureDocsOutput();
    const root  = path.resolve(import.meta.dirname, '../../../..'),
          bytes = statSync(path.join(root, 'docs/output/practice.json')).size;
    expect(bytes).toBeLessThan(100_000);
    console.log('PRACTICE_BYTES', bytes);
    server = createFileServer({
        root,
        freshness: {
            onListening() {},
            onRequest(pathname) {
                if (pathname.startsWith('/docs/output/')) requests.push(pathname)
            }
        }
    });
    origin = 'http://localhost:' + await listen(server, {port: 0, strict: true})
});

test.beforeEach(() => {requests.length = 0});
test.afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
});

const practiceRequests = () => requests.filter(url => url === '/docs/output/practice.json').length;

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
                      link      = article.locator('.member-card-name').filter({hasText: new RegExp('^' + member + '$')}),
                      guideLink = article.locator('.practice-guide'),
                      demoLink  = article.locator('.practice-demo'),
                      offset    = () => article.evaluate(node => node.scrollTop),
                      report    = {host, width, member};

                try {
                    await page.setViewportSize({width, height});
                    await page.goto(origin + base + cls);
                    await expect(heading).toHaveText(cls);
                    if (member === 'columns') await expect(article.locator('.class-stage .neo-grid-row').first()).toBeAttached();
                    await settle(page);
                    await link.evaluate(node => node.scrollIntoView({block: 'center', behavior: 'instant'}));
                    await expect(link).toBeInViewport();
                    report.classBefore = await offset();
                    expect(report.classBefore).toBeGreaterThan(0);
                    expect(requests).toContain('/docs/output/index.json');
                    expect(practiceRequests()).toBe(0);
                    await link.click();
                    await expect(heading).toHaveText(member);
                    await expect(guideLink).toHaveAccessibleName('Guide ' + title);
                    await expect(demoLink).toBeVisible();
                    await expect(demoLink).toHaveAttribute('rel', 'noopener noreferrer');
                    await settle(page);
                    await expect(guideLink).toBeInViewport({ratio: 1});
                    await expect(demoLink).toBeInViewport({ratio: 1});
                    const value = article.locator('.facts dt', {hasText: 'Default'}).locator('+ dd code');
                    await expect(value).toHaveText(member === 'columns' ? '[]' : '0');
                    await expect(value).toBeInViewport({ratio: 1});
                    await expect(guideLink.locator('small')).toHaveCSS('white-space', 'nowrap');
                    expect(await offset()).toBe(0);
                    const memberUrl     = page.url(),
                          documentStart = await page.evaluate(() => performance.timeOrigin);
                    await article.evaluate(node => node.scrollTop = Math.min(120, node.scrollHeight - node.clientHeight));
                    await settle(page);
                    await guideLink.focus();
                    await expect(guideLink).toBeInViewport();
                    report.memberBefore = await offset();
                    if (member === 'columns' && width === 390) expect(report.memberBefore).toBeGreaterThan(50);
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
                    await link.click();
                    await expect(guideLink).toBeVisible();
                    await expect.poll(offset).toBe(0);
                    expect(practiceRequests()).toBe(1)
                } finally {
                    report.practiceRequests = practiceRequests();
                    console.log('PRACTICE_REPORT', JSON.stringify(report))
                }
            })
        }
    }
}

for (const host of ['Portal', 'Standalone']) {
    test(host + ' updates the lesson destination on a theme change without a new visit', async ({page}) => {
        const member = 'Neo.data.Store/config/pageSize',
              dark   = 'neo-theme-neo-dark',
              light  = 'neo-theme-neo-light',
              demo   = page.locator('.practice-demo');

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(origin + (host === 'Portal'
            ? portal + member + '?theme=' + dark
            : '/docs/index.html?theme=' + dark + '#/reference/' + member));
        await expect(demo).toHaveAttribute('href', new RegExp('theme=' + dark));
        const before = await page.evaluate(() => performance.timeOrigin);
        if (host === 'Portal') {
            await page.getByRole('button', {name: 'Switch Theme', exact: true}).click()
        } else {
            await page.locator('.docs-scheme').click();
            await page.getByText('Neo Light', {exact: true}).click()
        }
        await expect(page.locator('body')).toHaveClass(new RegExp(light));
        await expect(demo).toHaveAttribute('href', new RegExp('theme=' + light));
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
        expect(practiceRequests()).toBe(1)
    })
}

test('tabbing past a lesson before using the header never steals focus on Back', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(origin + portal + 'Neo.data.Store/config/pageSize');
    const guide  = page.locator('.practice-guide'),
          header = page.locator('.portal-header-toolbar').getByText('Learn', {exact: true});
    await guide.focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('.practice-demo')).toBeFocused();
    await header.click();
    await expect(page.locator('.reference-content')).toHaveCount(0);
    await page.goBack();
    await expect(guide).toBeVisible();
    await settle(page);
    await expect(page.locator('.portal-header-toolbar a[href$="/learn"]')).toBeFocused()
});

test('no lesson on landing or an unrelated class, and one existing Button launcher', async ({page}) => {
    const article = page.locator('.docs-shell .reference-content');
    for (const [url, title] of [['/docs', 'Neo.mjs API Reference'], [portal + 'Neo.util.HashHistory', 'Neo.util.HashHistory']]) {
        await page.goto(origin + url);
        await expect(article.locator('h1')).toHaveText(title);
        await expect(article.locator('.practice-links')).toHaveCount(0);
        expect(requests).toContain('/docs/output/index.json');
        expect(practiceRequests()).toBe(0)
    }
    await page.goto(origin + portal + 'Neo.button.Base');
    await expect(article.locator('.class-stage .neo-button')).toBeVisible();
    await expect.poll(practiceRequests).toBe(1);
    await settle(page);
    await expect(article.locator('.example-link, .practice-demo')).toHaveCount(1)
});

test('the Dock guide remains on the phone and its desktop launch appears after widening', async ({page}) => {
    const nav = page.locator('.practice-links');

    await page.setViewportSize({width: 390, height: 844});
    await page.goto(origin + portal + 'Neo.dashboard.dock.Workspace');
    await expect(nav.locator('.practice-guide')).toHaveAccessibleName('Guide Adopting docking in your application');
    await expect(nav.locator('.practice-demo')).toBeHidden();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(nav.locator('.practice-demo')).toBeVisible()
});
