import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

// Measurement only. Supply the two proposed anchors on an otherwise unchanged reader.
// No transport overrides, worker edits, routing mocks or replacement history.
const lessons = [
    ['Neo.data.Store', 'pageSize', 'Tables#loading-changes-what-all-rows-means',
        'Loading changes what “all rows” means', 'serverSide'],
    ['Neo.grid.Container', 'columns', 'Grids#grouped-column-headers',
        'Grouped Column Headers', 'headerGroups']
];

test.beforeAll(ensureDocsOutput);

/**
 * @summary Clicks one temporary link with the target behavior proposed for the host.
 * @param {Object} page
 * @param {String} href
 * @param {Boolean} separate
 * @returns {Promise<Object>}
 */
async function follow(page, href, separate) {
    await page.evaluate(({href, separate}) => {
        const link = document.createElement('a');
        link.id = 'destination-probe';
        link.textContent = 'Open destination';
        link.href = href;
        if (separate) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer'
        }
        link.style.cssText = 'position:fixed;top:8px;left:8px;z-index:2147483647;background:white;color:black';
        document.body.append(link)
    }, {href, separate});
    const next = separate ? page.context().waitForEvent('page') : Promise.resolve(page);
    await page.locator('#destination-probe').click();
    if (!separate) await page.evaluate(() => document.getElementById('destination-probe')?.remove());
    return next
}

for (const [host, base] of [['Portal', '/docs-preview/'], ['Standalone', '/docs/index.html#/reference/']]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        for (const [cls, member, guide, title, demo] of lessons) {
            test(`${host} ${width} ${member} reading positions and destinations`, async ({page}) => {
                const report  = {host, width, member, guide, demo, errors: []},
                      start   = Date.now(),
                      article = page.locator('.docs-shell .reference-content'),
                      heading = article.locator('h1'),
                      offset  = () => article.evaluate(node => node.scrollTop),
                      settle  = () => page.evaluate(async () => {
                          await document.fonts.ready;
                          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
                      });

                page.on('pageerror', err => report.errors.push(err.message.slice(0, 120)));
                try {
                    await page.setViewportSize({width, height});
                    await page.goto(base + cls);
                    await expect(heading).toHaveText(cls);
                    await settle();
                    const link = article.locator('.member-card-head a').filter({hasText: new RegExp('^' + member + '$')});
                    await link.evaluate(node => node.scrollIntoView({block: 'center', behavior: 'instant'}));
                    await expect(link).toBeInViewport();
                    report.classBefore = await offset();
                    await link.click();
                    await expect(heading).toHaveText(member);
                    await expect.poll(offset).toBe(0);
                    await settle();
                    const memberUrl = page.url(),
                          origin    = await page.evaluate(() => performance.timeOrigin);
                    report.memberPath = new URL(memberUrl).pathname + new URL(memberUrl).hash;
                    report.maxOffset = await article.evaluate(node => node.scrollHeight - node.clientHeight);
                    await article.evaluate(node => node.scrollTop = Math.min(290, node.scrollHeight - node.clientHeight));
                    await settle();
                    report.memberBefore = await offset();
                    report.readyMs = Date.now() - start;

                    const linkStart = Date.now(),
                          lesson    = await follow(page, '/learn/guides/datahandling/' + guide, host === 'Standalone');
                    if (lesson !== page) await lesson.setViewportSize({width, height});
                    const section = lesson.locator('.neo-app-content-component').getByRole('heading', {name: title, exact: true});
                    await expect(section).toBeVisible({timeout: 15000});
                    const clip = () => section.evaluate(node => {
                        const frame = node.closest('.neo-app-content-page-container').getBoundingClientRect(),
                              box   = node.getBoundingClientRect();
                        return Math.max(0, Math.max(frame.top, 0) - box.top, box.bottom - Math.min(innerHeight, frame.bottom),
                            Math.max(frame.left, 0) - box.left, box.right - Math.min(innerWidth, frame.right))
                    });
                    await expect.soft.poll(clip).toBeLessThanOrEqual(1);
                    report.clipPx = await clip();
                    report.section = await section.boundingBox();
                    report.guideMs = Date.now() - linkStart;
                    if (lesson !== page) {
                        report.opener = await lesson.evaluate(() => Boolean(window.opener));
                        await lesson.close()
                    } else {
                        report.cardRemoved = await article.count() === 0;
                        await page.goBack()
                    }
                    await expect(heading).toHaveText(member);
                    await settle();
                    report.sameDocument = origin === await page.evaluate(() => performance.timeOrigin);
                    report.sameUrl = memberUrl === page.url();
                    report.memberBack = await offset();
                    report.focus = await page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
                    await page.evaluate(() => document.getElementById('destination-probe')?.remove());
                    expect.soft(report.sameDocument && report.sameUrl).toBe(true);
                    expect.soft(Math.abs(report.memberBack - report.memberBefore)).toBeLessThanOrEqual(50);

                    const demoStart = Date.now(),
                          example   = await follow(page, '/examples/grid/' + demo + '/index.html', true);
                    await example.setViewportSize({width, height});
                    if (demo === 'serverSide') {
                        const receipt = example.locator('.server-side-request');
                        await expect(receipt).toContainText('50 of 100,000 rows');
                        await example.getByRole('button', {name: 'Next', exact: true}).click();
                        await expect(receipt).toContainText(/page 2.*size 50.*50 of 100,000 rows/);
                        report.demoResult = await receipt.innerText()
                    } else {
                        const group = example.locator('.neo-grid-header-group-cell').filter({hasText: 'Q1'}).first();
                        await expect(group).toHaveAttribute('aria-colspan', '3');
                        report.demoResult = await group.evaluate(node => [node.innerText, node.getAttribute('aria-colspan')]);
                        report.quarterInViewport = await group.evaluate(node => {
                            const r = node.getBoundingClientRect();
                            return r.left < innerWidth && r.right > 0 && r.width > 0
                        })
                    }
                    report.demoMs = Date.now() - demoStart;
                    expect(await example.evaluate(() => window.opener === null)).toBe(true);
                    await example.close();
                    report.exampleFocus = await page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
                    await page.evaluate(() => document.getElementById('destination-probe')?.remove());
                    await expect(heading).toHaveText(member);
                    report.memberAfterDemo = await offset();
                    expect.soft(Math.abs(report.memberAfterDemo - report.memberBefore)).toBeLessThanOrEqual(50);
                    await page.goBack();
                    await expect(heading).toHaveText(cls);
                    await settle();
                    report.classBack = await offset();
                    expect.soft(Math.abs(report.classBack - report.classBefore)).toBeLessThanOrEqual(50);
                    await expect.soft(link).toBeInViewport();

                    if (host === 'Portal') {
                        const learn = page.locator('.portal-header-toolbar').getByText('Learn', {exact: true});
                        report.headerVisible = await learn.isVisible();
                        if (width === 1440) expect(report.headerVisible).toBe(true);
                        if (report.headerVisible) {
                            await learn.click();
                            await expect(article).toHaveCount(0);
                            await expect(page).toHaveURL(/\/learn(?:[/?#]|$)/);
                            await page.goBack();
                            await expect(heading).toHaveText(cls);
                            await settle();
                            report.headerBack = await offset();
                            report.headerFocus = await page.evaluate(() => {
                                const active = document.activeElement;
                                return [active.tagName, active.getAttribute('href')]
                            });
                            expect.soft(Math.abs(report.headerBack - report.classBefore)).toBeLessThanOrEqual(50);
                            await expect.soft(link).toBeInViewport()
                        }
                    }
                } finally {
                    console.log('RETURN_REPORT', JSON.stringify(report))
                }
            })
        }
    }
}
