import fs             from 'node:fs';
import {expect, test} from '../../fixtures.mjs';

test.use({viewport: {width: 1440, height: 760}});

// A release commit drops the note of the release before, so the test asks the tree which note it has.
const
    read     = path => fs.readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8'),
    release  = JSON.parse(read('apps/portal/resources/data/releases.json')).find(entry => entry.path),
    headings = [...read(`.github/RELEASE_NOTES/${release.path}`).matchAll(/^## (.+)$/gm)].map(match => match[1]);

// The Portal checkout includes the timeline indexes, but the Markdown is served separately.
const ticket = [
    '---',
    'author: writer',
    "createdAt: '2026-12-01T10:00:00Z'",
    '---',
    '# Reading position',
    '## Background',
    'The description contains a heading.',
    '## Timeline',
    '### @reviewer - 2026-12-01T11:00:00Z',
    'First comment.',
    '### @reader - 2026-12-01T12:00:00Z',
    ...Array.from({length: 40}, (_, i) => `Paragraph ${i}.\n`)
].join('\n');

const comments = ticket.replace('## Timeline', '## Comments').replace(/### @(\w+) - /g, '### `@$1` commented on ');

for (const [route, first, second, end, markdown] of [
    [`/news/releases/${release.id}`, release.title, headings[0], headings.at(-1)],
    ['/news/blog/web-desktop-built-by-ai-peers-who-own-their-work', /A web desktop/, 'Drag a window out of the tab', 'How to run it today'],
    ['/news/tickets/10000', 'Description', 'Comment (reviewer)', 'Comment (reader)', ticket],
    ['/news/pulls/15123', 'Description', 'Comment (reviewer)', 'Comment (reader)', comments],
    ['/news/discussions/17782', 'Description', 'Comment (reviewer)', 'Comment (reader)', comments]
]) {
    test(`On this page follows End, Home and wheel scrolling on ${route}`, async ({page}) => {
        const scroller = page.locator('.neo-app-content-page-container'),
              selected = page.locator('.neo-app-content-sections-list .neo-selected');

        if (markdown) {
            await page.route('**/neo-config.json*', async route => {
                const response = await route.fetch({maxRetries: 2});

                await route.fulfill({response, json: {
                    ...await response.json(), useSharedWorkers: false, useCanvasWorkerStartingPoint: false, useAiClient: false
                }})
            });
            await page.route('**/resources/content/**/*.md*', route => route.fulfill({body: markdown}))
        } else {
            // End targets the current scroll height. Late article images can move the bottom during the scroll.
            await page.route('https://raw.githubusercontent.com/neomjs/**/*.{jpg,png}', route => route.fulfill({
                contentType: 'image/svg+xml',
                body       : '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>'
            }))
        }

        await page.goto(route);
        await expect.soft(selected).toHaveText(first);

        if (!markdown) {
            await expect.poll(() => scroller.locator('.neo-markdown-image-wrapper img').evaluateAll(images =>
                images.every(image => image.complete)
            )).toBe(true)
        }

        if (route.startsWith('/news/blog/')) {
            // This article's diagram can replace its source text mid-scroll, moving the bottom past End's target.
            await expect(scroller.locator('.neo-mermaid svg[aria-roledescription]:not([aria-roledescription="error"])')).toBeVisible()
        }

        await scroller.click({position: {x: 12, y: 12}});
        await page.keyboard.press('End');
        await expect.poll(() => scroller.evaluate(el =>
            el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
        )).toBe(true);
        await expect.soft(selected).toHaveText(end);

        await page.keyboard.press('Home');
        await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0);
        await expect(selected).toHaveText(first);

        // Cross the second section's top in both directions while it stays visible.
        const section = markdown ? scroller.locator('.neo-timeline-item').nth(1)
                                 : scroller.getByRole('heading', {name: second, exact: true}),
              offset  = () => section.evaluate(el => el.getBoundingClientRect().top - el.closest('main').getBoundingClientRect().top),
              delta   = await offset() + 10;

        await page.mouse.wheel(0, delta);
        await expect.poll(offset).toBeLessThan(0);
        await expect(selected).toHaveText(second);
        await page.mouse.wheel(0, -20);
        await expect.poll(offset).toBeGreaterThan(0);
        await expect(selected).toHaveText(first)
    })
}
