import {expect, test} from '../../fixtures.mjs';

/**
 * @summary The tracks the tree list's playlist shows, in order.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
function playlist(page) {
    return page.$$eval('.tree-playlist .neo-list-item', els => els.map(el => el.textContent))
}

/**
 * @summary Drags a tree item by its exact text onto the playlist, in small steps, so the drag zone reads the way.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 */
async function dragToPlaylist(page, name) {
    const from = await page.locator('.tree-library li.neo-list-item').filter({has: page.getByText(name, {exact: true})}).first().boundingBox(),
          to   = await page.locator('.tree-playlist-drop').boundingBox();

    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 46, from.y + from.height / 2 + 4, {steps: 4});
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 25});
    await page.mouse.up()
}

/**
 * @summary The Trees group's two tiles: the tree list drags a track or a whole album into its playlist, and the tree
 * accordion names the setting it selects, which a phone keeps in view.
 */
test.describe('Tree tiles', () => {
    test.setTimeout(60000);

    test('a track, then an album, dragged into the playlist join it once', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/tree/index.html');
        await expect(page.locator('.tree-playlist .neo-list-item')).toHaveCount(2);

        await dragToPlaylist(page, 'Northbound');
        await expect.poll(() => playlist(page)).toContain('Northbound · 4:05 · The Paper Lanterns');

        // A track already on the playlist stays where it is
        await dragToPlaylist(page, 'Northbound');
        await page.waitForTimeout(300);
        expect(await playlist(page)).toHaveLength(3);

        // An album brings every track it holds
        await dragToPlaylist(page, 'Low Tide');
        await expect.poll(async () => (await playlist(page)).length).toBe(6);
        await expect(page.locator('.tree-playlist')).toContainText('Playlist · 6 tracks · 22:26');

        const remove = page.getByRole('button', {name: 'Remove selected track'});
        await expect(remove).toBeDisabled();
        await page.locator('.tree-playlist .neo-list-item').filter({hasText: 'Northbound · 4:05 · The Paper Lanterns'}).click();
        await expect(remove).toBeEnabled();
        await remove.focus();
        await page.keyboard.press('Enter');

        await expect.poll(async () => (await playlist(page)).length).toBe(5);
        await expect(page.locator('.tree-playlist')).toContainText('Playlist · 5 tracks · 18:21');
        await expect(remove).toBeDisabled();

        // Removing a record clears its identity, so the same track can be added again.
        await dragToPlaylist(page, 'Northbound');
        await expect.poll(async () => (await playlist(page)).length).toBe(6);
        await expect(page.locator('.tree-playlist')).toContainText('Playlist · 6 tracks · 22:26')
    });

    test('an artist and an album keep their own icon, open or closed', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/tree/index.html');
        await expect(page.locator('.tree-playlist .neo-list-item')).toHaveCount(2);

        const icons = await page.$$eval('.tree-library .neo-list-item-content:is(.tree-artist, .tree-album)', els => [...new Set(els.map(el => [
            el.classList.contains('tree-artist') ? 'artist' : 'album',
            el.closest('.neo-list-folder').classList.contains('neo-folder-open') ? 'open' : 'closed',
            getComputedStyle(el, '::before').content
        ].join(' ')))].sort());

        // Font Awesome's user and compact disc, not the folder glyphs the tree draws under !important
        expect(icons).toEqual(['album closed ""', 'album open ""', 'artist closed ""', 'artist open ""'])
    });

    test('the accordion opens a section, names the selected setting, and a phone keeps it in view', async ({page}) => {
        const panel = page.locator('.tree-settings-selection'),
              item  = name => page.locator('.neo-accordion-style li.neo-list-item').filter({hasText: name}).first();

        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/examples/treeAccordion/index.html');
        await expect(panel).toContainText('Profile');

        // Notifications opens on a click, Account having opened first
        await expect(item('Quiet hours')).toBeHidden();
        await item('Notifications').click();
        await item('Quiet hours').click();

        await expect(panel).toContainText('Quiet hours');
        await expect(panel).toContainText('22:00 to 07:00');
        await expect(panel).toBeInViewport()
    });

    test('the keyboard picks the focused setting: the arrows move, Enter opens a section and selects a setting', async ({page}) => {
        const panel = page.locator('.tree-settings-selection'),
              item  = name => page.locator('.neo-accordion-style li.neo-list-item').filter({hasText: name}).first();

        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/examples/treeAccordion/index.html');
        await item('Profile').click();
        await expect(panel).toContainText('Profile');

        // Password, Two-step sign-in, Notifications
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(item('Quiet hours')).toBeVisible();

        // Email, Mobile push, Quiet hours
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');

        await expect(panel).toContainText('Quiet hours');
        await expect(item('Quiet hours')).toHaveClass(/neo-selected/)
    });

    test('both examples fit their 390 × 844 stage without horizontal overflow', async ({page}) => {
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        await page.setViewportSize({width: 390, height: 844});

        for (const [url, readySelector] of [
            ['/examples/tree/index.html',          '.tree-playlist .neo-list-item'],
            ['/examples/treeAccordion/index.html', '.tree-settings-selection']
        ]) {
            await page.goto(url);
            await expect(page.locator(readySelector).first()).toBeVisible();

            const fit = await page.locator('.neo-example-container').first().evaluate(stage => {
                const sb = stage.getBoundingClientRect();
                return {
                    overflowX    : stage.scrollWidth - stage.clientWidth,
                    childrenInBox: [...stage.children].every(el => {
                        const b = el.getBoundingClientRect();
                        return b.left >= sb.left - 1 && b.right <= sb.right + 1
                    })
                }
            });

            expect(fit, url).toEqual({overflowX: 0, childrenInBox: true})
        }

        expect(errors).toEqual([])
    })
});
