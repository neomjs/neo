import {expect, test}                   from '../../fixtures.mjs';
import {readComponentRects, withinRect} from '../utils/dockGeometry.mjs';

const PAGE = '/apps/portal/index.html#/services';
const ROOT = '.portal-services-component';

/**
 * @summary Checks the real Portal entry point, including its compatibility route, rendered copy,
 * the maintainers card's links and bounds, keyboard navigation and metadata. Worker identity binds
 * the assertions to this page's own view.
 */
test.describe('Portal Connect', () => {
    for (const viewport of [{width: 1440, height: 1000}, {width: 390, height: 844}, {width: 360, height: 640}]) {
        test(`${viewport.width}px: public next steps replace the obsolete offers`, async ({page, neuralLink}, testInfo) => {
            await page.setViewportSize(viewport);
            await page.goto(PAGE);
            const app  = await neuralLink.connectToApp('Portal');
            const root = page.locator(ROOT);

            await expect(root.getByRole('heading', {level: 1})).toHaveText('Connect');
            const matches = await app.queryComponent({className: 'Portal.view.services.Container'}, ['id', 'mounted']);
            const view    = Array.isArray(matches) ? matches[0] : matches;
            expect(view.id).toBe(await root.getAttribute('id'));
            expect(view.properties?.mounted ?? view.mounted).toBe(true);

            await expect(root.getByRole('heading', {level: 2})).toHaveText([
                'Build an application',
                'Give your agent project memory',
                'Join the public development work',
                'Talk to the maintainers'
            ]);
            await expect(root).not.toContainText(/Professional Trainings|Professional Services|40h|attendees|Instructor-led|On-Site Trainings/i);
            await expect(root.locator('a[href^="mailto:"], form')).toHaveCount(0);
            await expect(page).toHaveTitle('Connect with Neo.mjs');
            await expect(page.locator('meta[name="description"]')).toHaveAttribute('content',
                "Neo.mjs is an agent institution: AI peers from rival labs who own their work, hold each other to account, and improve their own tools and rules. Start with one coding agent's record on your codebase; Agent Institution is how a team gets an institution.");

            const links = root.getByRole('link');
            expect(await links.evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))).toEqual([
                'https://discord.gg/6p8paPq',
                'https://join.slack.com/t/neomjs/shared_invite/zt-6c50ueeu-3E1~M4T9xkNnb~M_prEEOA',
                'https://github.com/neomjs/create-app',
                '/examples',
                'https://github.com/neomjs/neo-agent-brain',
                'https://github.com/orgs/neomjs/discussions',
                'https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md',
                'https://github.com/orgs/neomjs/discussions/new?category=q-a',
                'https://www.linkedin.com/in/tobiasuhlig/'
            ]);

            // As the App worker holds them: the two chat rooms, then the cards. The last card is the way to the maintainers.
            const {tree}            = await app.getComponentTree(view.id, -1, true),
                  wrapper           = tree.items[1],
                  [chats, ...cards] = wrapper.items.filter(item => item.className === 'Neo.container.Base'),
                  card              = cards.at(-1),
                  cardEl            = page.locator(`#${card.id}`);

            expect(chats.items).toHaveLength(2);

            expect(cards).toHaveLength(4);
            expect((await app.getComponent(card.items[0].id, ['text'])).text).toBe('Talk to the maintainers');

            // One public link, exactly one private one, and nothing that reads as an offer.
            expect(await cardEl.getByRole('link').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))).toEqual([
                'https://github.com/orgs/neomjs/discussions/new?category=q-a',
                'https://www.linkedin.com/in/tobiasuhlig/'
            ]);
            await expect(cardEl).toContainText('Tell us the workflow, its constraints and the question you need to settle.');
            await expect(cardEl).toContainText('what Neo supports today and what still needs testing.');
            await expect(cardEl).not.toContainText(/[$€£]|\bpric(e|ing)\b/i);

            const scroller = root.locator('.portal-services-content-wrapper');
            expect(await scroller.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
                'the content fits the viewport without horizontal scrolling').toBe(true);
            await page.screenshot({path: testInfo.outputPath('connect-top.png')});

            // The header has no room for Discord on the narrowest phones, so both rooms stand above the fold here.
            const discord = root.getByRole('link', {name: 'Discord', exact: true}),
                  slack   = root.getByRole('link', {name: 'Slack', exact: true});

            for (const chat of [discord, slack]) {
                await expect(chat).toBeInViewport({ratio: 1});
                expect((await chat.boundingBox()).height).toBeGreaterThanOrEqual(44)
            }

            await discord.focus();
            await expect(discord).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(slack).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(root.getByRole('link', {name: 'Create an app', exact: true})).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(root.getByRole('link', {name: 'Explore examples', exact: true})).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(root.getByRole('link', {name: 'Explore the Agent OS', exact: true})).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(root.getByRole('link', {name: 'Join the discussion', exact: true})).toBeFocused();
            await page.keyboard.press('Tab');
            const contribute = root.getByRole('link', {name: 'Contribute a change', exact: true});
            await expect(contribute).toBeFocused();
            await expect(contribute).toBeInViewport();

            await page.keyboard.press('Tab');
            await expect(root.getByRole('link', {name: 'Ask in the discussions', exact: true})).toBeFocused();
            await page.keyboard.press('Tab');
            const message = root.getByRole('link', {name: 'Message Tobias Uhlig on LinkedIn', exact: true});
            await expect(message).toBeFocused();
            await expect(message).toBeInViewport();

            await cardEl.scrollIntoViewIfNeeded();
            const rects = await readComponentRects(app, [card.id, wrapper.id]);
            expect(rects[card.id].width, 'the card is laid out').toBeGreaterThan(0);
            expect(withinRect(rects[card.id], rects[wrapper.id]),
                `the card ${JSON.stringify(rects[card.id])} stays inside the content wrapper ${JSON.stringify(rects[wrapper.id])}`).toBe(true);
            await page.screenshot({path: testInfo.outputPath('connect-bottom.png')});

            // Exercise a real in-app destination; well-formed hrefs alone do not prove routing.
            await root.getByRole('link', {name: 'Explore examples', exact: true}).click();
            await expect(page).toHaveURL(/\/examples$/);
            let examples;
            await expect.poll(async () => {
                const matches = await app.queryComponent({className: 'Portal.view.examples.MainContainer'}, ['id']);
                examples = Array.isArray(matches) ? matches[0] : matches;
                return examples?.id
            }).toBeTruthy();
            await expect(page.locator(`#${examples.id}`)).toBeVisible();
        })
    }

    test('header and footer reach Connect through the retained services route', async ({page, neuralLink}) => {
        await page.goto('/apps/portal/index.html#/home');
        await neuralLink.connectToApp('Portal');
        const header = page.locator('.portal-header-toolbar');
        const footer = page.locator('.portal-home-footer-container');

        await expect(header.getByRole('link', {name: 'Connect', exact: true})).toBeVisible();
        const link = footer.getByRole('link', {name: 'Connect', exact: true});
        await link.scrollIntoViewIfNeeded();
        await link.click();
        await expect(page).toHaveURL(/\/services$/);
        await expect(page.locator(ROOT).getByRole('heading', {level: 1})).toHaveText('Connect');
        await expect(page).toHaveTitle('Connect with Neo.mjs')
    });

    for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        test(`${viewport.width}px: Home closing invitation links to Connect maintainers and updates Features copy`, async ({page, neuralLink}) => {
            await page.setViewportSize(viewport);
            await page.goto('/apps/portal/index.html#/home');

            const app = await neuralLink.connectToApp('Portal');

            let homeView;
            await expect.poll(async () => {
                const matches = await app.queryComponent({className: 'Portal.view.home.MainContainer'}, ['id', 'mounted']);
                homeView = Array.isArray(matches) ? matches[0] : matches;
                return homeView?.id && (homeView.properties?.mounted ?? homeView.mounted)
            }, {timeout: 15000}).toBe(true);

            const features = page.locator('.portal-home-features');
            await expect(features).toContainText('Built for multi-screen web apps, detachable workspaces, and live agent inspection.');
            await expect(features).not.toContainText('Trading Platforms');

            await app.callMethod(homeView.id, 'scrollToPart', ['home-agent-os']);

            const
                closingCta  = page.locator('.portal-home-closing-cta'),
                closingLink = closingCta.getByRole('link', {name: 'Talk to the maintainers'}),
                footer      = page.locator('.portal-home-footer-container'),
                homeEl      = page.locator(`#${homeView.id}`);

            await closingCta.scrollIntoViewIfNeeded();
            await expect(closingCta).toContainText('Evaluating Neo.mjs for a product or an engineering team?');
            await expect(closingLink).toBeVisible();

            const
                ctaBox    = await closingCta.boundingBox(),
                footerBox = await footer.boundingBox();

            expect(ctaBox).toBeTruthy();
            expect(footerBox).toBeTruthy();
            expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(footerBox.y + 1);
            expect(await homeEl.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
                'Home scroller has zero horizontal overflow').toBe(true);

            await closingLink.click();
            await expect(page).toHaveURL(/\/services#maintainers$/);
            await expect(page).toHaveTitle('Connect with Neo.mjs');

            let services;
            await expect.poll(async () => {
                const matches = await app.queryComponent({className: 'Portal.view.services.Container'}, ['id', 'mounted']);
                services = Array.isArray(matches) ? matches[0] : matches;
                return services?.id && (services.properties?.mounted ?? services.mounted)
            }, {timeout: 15000}).toBe(true);

            const cardMatches = await app.queryComponent({reference: 'connect-maintainers-card'}, ['id']);
            const card        = Array.isArray(cardMatches) ? cardMatches[0] : cardMatches;

            expect(card?.id).toBeTruthy();

            const
                cardEl   = page.locator(`#${card.id}`),
                scroller = page.locator(`${ROOT} .portal-services-content-wrapper`),
                header   = page.locator('.portal-header-toolbar');

            await expect(cardEl.getByRole('heading', {level: 2, name: 'Talk to the maintainers'})).toBeInViewport({timeout: 10000});
            await expect(cardEl.getByRole('link', {name: 'Ask in the discussions', exact: true})).toBeInViewport();
            await expect(cardEl.getByRole('link', {name: 'Message Tobias Uhlig on LinkedIn', exact: true})).toBeInViewport();
            await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0);

            // In-place fragment removal: plain header Connect link returns the mounted scroller to top (0 px)
            await header.getByRole('link', {name: 'Connect', exact: true}).click();
            await expect(page).toHaveURL(/\/services$/);
            await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBe(0);
            await expect(page.locator(ROOT).getByRole('heading', {level: 1, name: 'Connect'})).toBeInViewport();

            // In-place fragment addition: adding #maintainers on mounted bare Connect scrolls back to the fourth card
            await page.evaluate(() => {
                window.location.hash = '#maintainers'
            });
            await expect(page).toHaveURL(/\/services#maintainers$/);
            await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
            await expect(cardEl.getByRole('heading', {level: 2, name: 'Talk to the maintainers'})).toBeInViewport({timeout: 10000});
            await expect(cardEl.getByRole('link', {name: 'Ask in the discussions', exact: true})).toBeInViewport();
            await expect(cardEl.getByRole('link', {name: 'Message Tobias Uhlig on LinkedIn', exact: true})).toBeInViewport()
        })
    }
});
