import {expect, test} from '../../fixtures.mjs';

const HOME_URL = '/apps/portal/index.html#/home';

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>} Who scrolls the home, where its header, its planning section and its logo animation are, and
 * how tall the pane of that section's live preview is
 */
function readHome(page) {
    return page.evaluate(() => {
        const home               = document.querySelector('.portal-home-maincontainer'),
              header             = document.querySelector('.portal-header-toolbar').getBoundingClientRect(),
              planning           = home?.querySelector('.portal-home-parts-planning')?.getBoundingClientRect(),
              logo               = home?.querySelector('.logo-container')?.getAnimations().find(({timeline}) => timeline !== document.timeline),
              {scrollingElement} = document;

        return {
            documentScrolls: scrollingElement.scrollHeight > scrollingElement.clientHeight,
            headerTop      : Math.round(header.top),
            homeScrolls    : home && home.scrollHeight > home.clientHeight,
            logoProgress   : logo?.currentTime?.value,
            paneHeight     : home?.querySelector('.portal-home-parts-planning .page-live-preview')?.offsetHeight,
            planningOffset : planning && Math.round(planning.top - header.bottom),
            scrollY        : Math.round(scrollY)
        }
    })
}

/**
 * @summary On a phone the document scrolls the Portal home, because iOS Safari reloads the page during a pinch zoom when
 * a container scrolls inside the engine's fixed frame. What the container did has to keep working: the header stays, a
 * section starts its example when it comes into view, the logo follows the scroll, and the position survives a visit to
 * another page. Every other page keeps the fixed frame.
 *
 * Run: npx playwright test portal/HomeDocumentScroll -c test/playwright/playwright.config.e2e.mjs --workers=1
 *
 * @see apps/portal/view/home/MainContainer.mjs
 * @see resources/css/src/apps/portal/home/MainContainer.css
 */
test.describe('Portal home: who scrolls it', () => {
    test.describe('on a phone', () => {
        test.use({hasTouch: true, isMobile: true, viewport: {height: 714, width: 402}});

        test('the document scrolls the home, and leaving it gives the next page the fixed frame back', async ({page}) => {
            await page.goto(HOME_URL);

            const planning = page.locator('.portal-home-parts-planning');

            await expect(planning).toBeAttached({timeout: 30000});
            await expect.poll(() => readHome(page)).toMatchObject({documentScrolls: true, headerTop: 0, homeScrolls: false, logoProgress: 0});

            // The pane has its height before the example runs, so the chart does not open collapsed and jump
            const {paneHeight} = await readHome(page);

            expect(paneHeight).toBeGreaterThan(400);

            // Only the observer starts the example, so a running Gantt chart shows that the section came into view
            await planning.evaluate(node => node.scrollIntoView());
            await expect(planning.locator('.neo-timeline-bar').first()).toBeVisible({timeout: 20000});

            const scrolled = await readHome(page);

            expect(scrolled).toMatchObject({headerTop: 0, paneHeight, planningOffset: 0});
            expect(scrolled.logoProgress).toBeGreaterThan(5);
            expect(scrolled.scrollY).toBeGreaterThan(1000);

            await page.locator('.portal-header-toolbar').getByText('Learn', {exact: true}).click();
            await expect(planning).not.toBeAttached();
            await expect.poll(() => readHome(page)).toMatchObject({documentScrolls: false, headerTop: 0, scrollY: 0});

            await page.goBack();
            await expect(planning).toBeAttached();
            await expect.poll(() => readHome(page)).toMatchObject({headerTop: 0, planningOffset: 0, scrollY: scrolled.scrollY});

            // On its side, an iPhone's Safari is about 750 px wide inside the safe areas and too short for the text and
            // a screen-tall preview
            await page.setViewportSize({height: 330, width: 750});
            await expect.poll(() => readHome(page)).toMatchObject({documentScrolls: true, headerTop: 0, homeScrolls: false});
            expect((await readHome(page)).paneHeight).toBeGreaterThan(400)
        });

        test('a Gantt bar and a board card stay under the finger that drags them', async ({page}) => {
            await page.goto(HOME_URL);

            const planning = page.locator('.portal-home-parts-planning'),
                  proxy    = page.locator('.neo-dragproxy'),
                  cdp      = await page.context().newCDPSession(page);

            await expect(planning).toBeAttached({timeout: 30000});
            await planning.evaluate(node => node.scrollIntoView());

            for (const selector of ['.neo-timeline-bar.neo-draggable', '.neo-board-card']) {
                const item = planning.locator(selector).first();

                await expect(item).toBeVisible({timeout: 20000});
                await item.evaluate(node => node.scrollIntoView({block: 'center'}));
                expect((await readHome(page)).scrollY, 'control: the document is scrolled').toBeGreaterThan(1000);

                const {height, width, x, y} = await item.boundingBox(),
                      finger                = {id: 1, x: x + width / 2, y: y + height / 2};

                await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [finger]});
                await expect(proxy, `${selector} lifts on a long press`).toBeAttached();

                // One day in the chart, which snaps its bars to days
                for (let step = 0; step < 6; step++) {
                    finger.x += 6;
                    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [finger]})
                }

                await expect.poll(async () => {
                    const box = await proxy.boundingBox();

                    return Math.max(Math.abs(box.x + box.width / 2 - finger.x), Math.abs(box.y + box.height / 2 - finger.y))
                }, `${selector}: how far its middle is from the finger`).toBeLessThan(4);

                await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
                await expect(proxy).not.toBeAttached()
            }
        })
    });

    test('on a desktop the container keeps scrolling the home', async ({page}) => {
        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(HOME_URL);
        await expect(page.locator('.portal-home-parts-planning')).toBeAttached({timeout: 30000});
        await expect.poll(() => readHome(page)).toMatchObject({documentScrolls: false, headerTop: 0, homeScrolls: true})
    })
});
