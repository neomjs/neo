import {ensureDocsOutput}                 from '../../util/docsOutput.mjs';
import {expect, test}                     from '../../fixtures.mjs';
import {encodeExperiment, experimentHref} from '../../../../docs/app/view/experimentRecipe.mjs';

const gridId   = 'Neo.grid.Container',
      gridPath = 'examples/grid/container/index.html',
      theme    = 'neo-theme-neo-light',
      hosts    = [
          {name: 'Portal', href: `/docs/${gridId}`, path: `/docs/${gridId}?theme=${theme}&token=omit`},
          {name: 'standalone', href: `#/reference/${gridId}`, path: `/docs/index.html?theme=${theme}&token=omit#/reference/${gridId}`}
      ],
      sizes = [{width: 1440, height: 900}, {width: 390, height: 844}];

/**
 * @summary A configuration discovered on a live Docs class page is repeatable in an independent browser context.
 */
test.describe('shareable Docs live example', () => {
    test.beforeAll(ensureDocsOutput);

    for (const host of hosts) {
        for (const size of sizes) {
            test(`${host.name} ${size.width}px copies a real Grid configuration`, async ({browser, context, page, baseURL}) => {
                await context.grantPermissions(['clipboard-read', 'clipboard-write']);
                await page.setViewportSize(size);
                await page.goto(host.path);

                const field = page.getByRole('spinbutton', {name: 'rowHeight', exact: true}),
                      share = page.getByRole('button', {name: 'Copy experiment link'}),
                      row   = page.locator('.class-stage .neo-grid-row').first();

                await expect(row).toHaveCSS('height', '32px');
                await expect(share).toHaveCount(0);
                await field.fill('44');
                await expect(row).toHaveCSS('height', '44px');
                await share.focus();
                await page.keyboard.press('Enter');
                await expect(page.locator('.stage-experiment-status')).toHaveText('Experiment link copied.');
                await expect(share).toHaveText('Copied');

                const link = await page.evaluate(() => navigator.clipboard.readText());

                expect(link).toBe(experimentHref(new URL(host.path, baseURL), host.href, `theme=${theme}`, encodeExperiment(gridId, gridPath, [['rowHeight', 44]])));
                expect(new URL(page.url()).searchParams.has('experiment')).toBe(false);
                expect(new URL(link).searchParams.has('token')).toBe(false);
                await field.fill('46');
                await expect(row).toHaveCSS('height', '46px');
                await expect(share).toHaveText('Copy link');
                await expect(page.locator('.stage-experiment-status')).toHaveText('');

                const fresh = await browser.newContext({viewport: size});

                try {
                    const recipient = await fresh.newPage(),
                          restored  = recipient.getByRole('spinbutton', {name: 'rowHeight', exact: true}),
                          gridRow   = recipient.locator('.class-stage .neo-grid-row').first();

                    await recipient.goto(link);
                    await expect(recipient.locator('.stage-experiment-status')).toHaveText('Shared configuration restored.');
                    await expect(recipient.locator('.stage-live')).toHaveText('Shared');
                    await expect(restored).toHaveValue('44');
                    await expect(gridRow).toHaveCSS('height', '44px');
                    await expect(recipient.locator('.stage-code mark')).toHaveText(/^\s*rowHeight\s*: 44,\s*$/);

                    await recipient.reload();
                    await expect(gridRow).toHaveCSS('height', '44px');
                    // A normal member link and class link are not another recipe.
                    await recipient.locator('.member-card-name', {hasText: /^rowHeight$/}).click();
                    await expect(recipient.locator('.reference-content h1')).toHaveText('rowHeight');
                    await recipient.locator('.class-path a').click();
                    await expect(gridRow).toHaveCSS('height', '32px');
                    await recipient.goBack();
                    await expect(recipient.locator('.reference-content h1')).toHaveText('rowHeight');
                    await recipient.goBack();
                    await expect(gridRow).toHaveCSS('height', '44px');
                    await recipient.getByRole('button', {name: 'Reset the example'}).click();
                    await expect(restored).toHaveValue('32');
                    await expect(gridRow).toHaveCSS('height', '32px')
                } finally {
                    await fresh.close()
                }
            })
        }

        test(`${host.name} rejects unsafe and wrong-example recipes without applying a valid sibling`, async ({page, baseURL}) => {
            const raw = entries => JSON.stringify([1, gridId, gridPath, entries]),
                  row = page.locator('.class-stage .neo-grid-row').first();

            for (const recipe of [raw([['rowHeight', 44], ['windowId', 123]]), raw([['rowHeight', 61]]), raw([['rowHeight', '44']]),
                raw([['rowHeight', 44], ['__proto__', true]]), raw([['rowHeight', 44], ['rowHeight', 45]]), 'not json',
                JSON.stringify([1, 'Neo.button.Base', gridPath, [['rowHeight', 44]]])]) {
                await page.goto(experimentHref(new URL(host.path, baseURL), host.href, '', recipe));
                await expect(page.locator('.stage-experiment-status')).toHaveText('This shared configuration could not be fully restored.');
                await expect(page.getByText('Link invalid', {exact: true})).toBeVisible();
                await expect(row).toHaveCSS('height', '32px');
                await expect(page.getByRole('button', {name: 'Copy experiment link'})).toHaveCount(0)
            }
        })
    }

    for (const size of sizes) {
        test(`a second component at ${size.width}px and an unsupported text change use the native controls`, async ({context, page, browser}) => {
            await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            await page.setViewportSize(size);
            await page.goto('/docs/Neo.button.Base');
            const field = page.getByRole('spinbutton', {name: 'width', exact: true}),
                  share = page.getByRole('button', {name: 'Copy experiment link'});

            await field.fill('200');
            await expect(page.locator('.class-stage .neo-button').first()).toHaveCSS('width', '200px');
            await page.getByRole('checkbox', {name: 'disabled', exact: true}).check();
            await page.getByRole('combobox', {name: 'badgePosition', exact: true}).selectOption({label: 'bottom-start'});
            await expect(page.locator('.stage-code mark')).toContainText('disabled');
            await expect(page.locator('.stage-code mark')).toContainText('bottom-start');
            await share.click();
            await expect(page.locator('.stage-experiment-status')).toHaveText('Experiment link copied.');
            await expect(share).toHaveText('Copied');
            const link  = await page.evaluate(() => navigator.clipboard.readText());
            const fresh = await browser.newContext({viewport: size});

            try {
                const recipient = await fresh.newPage();
                await recipient.goto(link);
                await expect(recipient.locator('.class-stage .neo-button').first()).toHaveCSS('width', '200px');
                await expect(recipient.getByRole('checkbox', {name: 'disabled', exact: true})).toBeChecked();
                await expect(recipient.getByRole('combobox', {name: 'badgePosition', exact: true}).locator('option:checked')).toHaveText('bottom-start')
            } finally {
                await fresh.close()
            }

            await page.getByRole('textbox', {name: 'text', exact: true}).fill('not part of a public recipe');
            await expect(page.locator('.stage-experiment-status')).toHaveText('Some changed settings cannot be shared.');
            await expect(page.getByText('Cannot share', {exact: true})).toBeVisible();
            await expect(share).toHaveCount(0)
        });
    }
});
