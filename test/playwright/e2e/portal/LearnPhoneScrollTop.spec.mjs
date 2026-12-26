import {expect, test} from '../../fixtures.mjs';

/**
 * A Learn page opened from a link must start at its top — on a phone too.
 *
 * The record-change scroll reset in `Neo.app.content.Component` targets the PageContainer
 * (`Neo.main.DomAccess.scrollTo({id: me.parentId, value: 0})`). At desktop widths the
 * PageContainer is the element that scrolls, so the reset works. At phone widths (<=600px)
 * `overflow-x: hidden` on `.neo-markdown-component` computed the article's `overflow-y` to
 * `auto`, which shrank the article into its own scroll container inside a PageContainer that
 * never moved — the reset then reset an element that did not move, and the new page landed
 * mid-article (H1 at -2520px on the 14.3.0 site). `overflow-x: clip` keeps the horizontal
 * clipping without creating a scroll container, so the PageContainer scrolls at both widths.
 *
 * These arms drive the real Portal app at a phone viewport and pin that the PageContainer —
 * not the article — is the scroller, and that a linked page, a tree jump and a Next Page
 * click all land with the H1 in view. The desktop arm pins the issue's unchanged measurement
 * (H1 at 85px) so the fix cannot trade the phone case for the desktop one.
 */

const SOURCE_ROUTE  = '/learn/UsingTheseTopics',
      TARGET_ROUTE  = '/learn/tutorials/Portfolio',
      TARGET_TITLE  = 'Build and Publish a Portfolio',
      SECTION_ROUTE = '/learn/guides/uibuildingblocks/DockLayoutsAdoption#decision-3--policies-live-in-the-model-not-in-your-ui',
      SECTION_TITLE = 'Decision 3 — policies live in the model, not in your UI';

/** The content component's own class, so the assertions cannot drift onto sidebar or chrome links. */
const CONTENT = '.neo-app-content-component',
      TREE    = '.neo-app-content-tree-list';

/**
 * @summary Reads which element scrolls: the article must not be a scroller, the PageContainer must be.
 * @param {import('@playwright/test').Page} page
 */
async function readScrollers(page) {
    return await page.evaluate(() => {
        const article = document.querySelector('.neo-app-content-component'),
              main    = document.querySelector('.neo-app-content-page-container');

        return {
            articleScrollTop: article.scrollTop,
            mainScrollTop   : main.scrollTop,
            articleScrolls  : article.scrollHeight > article.clientHeight,
            mainScrolls     : main.scrollHeight > main.clientHeight
        }
    })
}

/**
 * @summary Scrolls the page the way a reader does, so the landing position is earned, not assumed.
 * @param {import('@playwright/test').Page} page
 */
async function scrollLikeAReader(page) {
    await page.locator(CONTENT).hover();
    await page.mouse.wheel(0, 3000);
    await expect.poll(async () => (await readScrollers(page)).mainScrollTop).toBeGreaterThan(0)
}

test.describe('learn phone scroll top', () => {
    test('a guide link lands at the top of the next page on a phone', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(SOURCE_ROUTE);

        const content = page.locator(CONTENT);
        await expect(content.locator('h1')).toContainText('Using These Topics');

        await scrollLikeAReader(page);

        // The reader's scroll must sit on the PageContainer: if the article carries it, the
        // record-change reset below targets an element that never moved.
        const before = await readScrollers(page);
        expect(before.mainScrollTop).toBeGreaterThan(0);
        expect(before.articleScrolls).toBe(false);

        // scrollIntoViewIfNeeded mirrors a reader finding the link; the click itself must not
        // be what moves the page — the landing position after navigation is the assertion.
        await content.locator(`a[href="${TARGET_ROUTE}"]`).first().scrollIntoViewIfNeeded();
        await content.locator(`a[href="${TARGET_ROUTE}"]`).first().click();

        const heading = content.locator('h1');
        await expect(heading).toContainText(TARGET_TITLE);
        await expect(heading).toBeInViewport();

        const after = await readScrollers(page);
        expect(after.mainScrollTop).toBe(0);
        expect(after.articleScrollTop).toBe(0)
    });

    test('the navigation tree lands at the top of the next page on a phone', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(TARGET_ROUTE);

        const content = page.locator(CONTENT);
        await expect(content.locator('h1')).toContainText(TARGET_TITLE);

        await scrollLikeAReader(page);

        // The sidenav is off-canvas at this width; open it, then jump to the top-level
        // 'Using These Topics' leaf. Like the guide link and the Next Page button, the tree
        // changes the same currentPageRecord, so it shares the scroll-reset path — and the fix.
        await page.locator('.sidenav-button').click();
        await page.locator(`${TREE} .neo-list-item-leaf`).filter({hasText: 'Using These Topics'}).first().click();

        const heading = content.locator('h1');
        await expect(heading).toContainText('Using These Topics');
        await expect(heading).toBeInViewport()
    });

    test('the Next Page button lands at the top of the next page on a phone', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(TARGET_ROUTE);

        const content = page.locator(CONTENT);
        await expect(content.locator('h1')).toContainText(TARGET_TITLE);

        await scrollLikeAReader(page);

        await page.locator('.content-bottom-toolbar-next').click();

        const heading = content.locator('h1');
        await expect(heading).toBeVisible();
        await expect(heading).toBeInViewport()

          const after = await readScrollers(page);
          expect(after.mainScrollTop).toBe(0);
          expect(after.articleScrollTop).toBe(0);
          expect(after.articleScrolls).toBe(false)
    });

    test('a route naming a section still reveals its heading on a phone', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(SECTION_ROUTE);

        const heading = page.locator(CONTENT).getByRole('heading', {level: 2, name: SECTION_TITLE, exact: true});

        await expect(heading).toBeVisible();
        await expect(heading).toBeInViewport()
    });

    test('a guide link still lands at the issue’s 85px measurement on desktop', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(SOURCE_ROUTE);

        const content = page.locator(CONTENT);
        await expect(content.locator('h1')).toContainText('Using These Topics');

        await scrollLikeAReader(page);

        await content.locator(`a[href="${TARGET_ROUTE}"]`).first().scrollIntoViewIfNeeded();
        await content.locator(`a[href="${TARGET_ROUTE}"]`).first().click();

        const heading = content.locator('h1');
        await expect(heading).toContainText(TARGET_TITLE);
        await expect.poll(() => heading.evaluate(node => Math.round(node.getBoundingClientRect().top))).toBe(85)
    });
});
