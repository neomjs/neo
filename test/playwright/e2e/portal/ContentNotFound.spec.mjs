import fs             from 'node:fs';
import {expect, test} from '../../fixtures.mjs';

/**
 * A routed content id that the loaded tree does not hold must show a not-found state in the article
 * pane, name the requested id, link to the section start page, update the document title and clear
 * the previously displayed article.
 */

const CONTENT   = '.neo-app-content-component',
      TREE      = '.neo-app-content-tree-list',
      GUIDE     = '/learn/guides/uibuildingblocks/DockLayouts',
      UNKNOWN   = 'guides/does-not-exist/NoSuchGuide',
      NOT_FOUND = 'Page not found - Neo.mjs';

test.describe('content route not found', () => {
    test('an unknown Learn deep link shows the not-found state after the tree loads', async ({page}) => {
        const content   = page.locator(CONTENT),
              startLink = content.getByRole('link', {name: /start page/i});

        await page.goto(`/learn/${UNKNOWN}`);

        await expect(content.getByRole('heading', {level: 1, name: 'Page not found'})).toBeVisible();
        await expect(content).toContainText(UNKNOWN);
        await expect(startLink).toHaveAttribute('href', /#?\/learn$/);
        await expect(page).toHaveTitle(NOT_FOUND);
    });

    test('an unknown Learn id shows the not-found state, and Back restores it after visiting a guide', async ({page}) => {
        const content    = page.locator(CONTENT),
              notFoundH1 = content.getByRole('heading', {level: 1, name: 'Page not found'}),
              startLink  = content.getByRole('link', {name: /start page/i});

        await page.goto(GUIDE);
        await expect(content.locator('h1')).toContainText('Dock Layouts:');

        await page.evaluate(route => Neo.Main.setRoute({value: route}), `/learn/${UNKNOWN}`);

        await expect(notFoundH1).toBeVisible();
        await expect(content).toContainText(UNKNOWN);
        await expect(startLink).toHaveAttribute('href', /#?\/learn$/);
        await expect(content.locator('h1')).not.toContainText('Dock Layouts:');
        await expect(page).toHaveTitle(NOT_FOUND);

        await page.locator(`${TREE} .neo-list-item-leaf`).filter({hasText: 'Using These Topics'}).first().click();
        await expect(content.locator('h1')).toContainText('Using These Topics');

        await page.goBack();

        await expect(notFoundH1).toBeVisible();
        await expect(content).toContainText(UNKNOWN);
        await expect(page).toHaveTitle(NOT_FOUND);
    });

    test('the releases view shows the not-found state for an unknown release id', async ({page}) => {
        const content   = page.locator(CONTENT),
              releases  = new URL('../../../../apps/portal/resources/data/releases.json', import.meta.url),
              known     = JSON.parse(fs.readFileSync(releases, 'utf8')).find(entry => entry.path),
              unknownId = '99.99.99',
              startLink = content.getByRole('link', {name: /start page/i});

        await page.goto(`/news/releases/${known.id}`);
        await expect(content.locator('h1')).toContainText('Release Notes');

        await page.evaluate(route => Neo.Main.setRoute({value: route}), `/news/releases/${unknownId}`);

        await expect(content.getByRole('heading', {level: 1, name: 'Page not found'})).toBeVisible();
        await expect(content).toContainText(unknownId);
        await expect(startLink).toHaveAttribute('href', /#?\/news\/releases$/);
        await expect(content.locator('h1')).not.toContainText('Release Notes');
        await expect(page).toHaveTitle(NOT_FOUND);
    });
});
