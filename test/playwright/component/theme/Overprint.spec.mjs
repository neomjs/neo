import {expect, test} from '@playwright/test';
import {readFile}     from 'node:fs/promises';

const app = '/examples/theme/overprint/index.html';

/**
 * @summary Verify the actual painted choice as well as the theme on the body-mounted picker.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme Expected nearest theme class.
 */
async function checkPicker(page, theme) {
    const field = page.getByRole('combobox'),
          popup = page.locator('body > .neo-picker-container');

    await field.click();
    await expect(popup).toBeVisible();
    await expect(popup).toHaveClass(new RegExp(theme));
    await expect(popup).toHaveCSS('color-scheme', theme.endsWith('dark') ? 'dark' : 'light');
    await expect(popup.getByText('Pine + Marigold')).toHaveCSS('font-family', theme.includes('overprint') ? /IBM Plex Mono/ : /Source Sans 3/);
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden()
}

for (const scheme of ['light', 'dark']) {
    test(`${scheme} workspace, opposite panel and floating picker keep independent themes through live edits`, async ({page}) => {
        const other   = scheme === 'light' ? 'dark' : 'light',
              host    = page.locator('.overprint'),
              panel   = page.locator('.op-panel'),
              title   = page.locator('.op-edition input').first(),
              proof   = page.locator('.op-jacket'),
              primary = panel.getByRole('button', {name: 'Remix'});

        await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
        await page.setViewportSize({width: scheme === 'light' ? 1280 : 390, height: 844});
        await page.goto(app);
        await expect(host).toHaveClass(new RegExp('neo-theme-overprint-' + scheme));
        await expect(panel).toHaveClass(new RegExp('neo-theme-overprint-' + other));
        await expect(panel).toHaveCSS('color-scheme', other);
        await expect(title).toHaveCSS('font-family', /IBM Plex Mono/);
        await expect(primary).toHaveCSS('background-image', /linear-gradient/);
        await expect.poll(() => host.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
        await title.fill('North Sea');
        await title.press('Tab');
        await expect(proof).toHaveAttribute('alt', /^North Sea by/);
        const initial = await proof.getAttribute('src'),
              field   = await title.elementHandle(),
              paint   = () => primary.evaluate(node => getComputedStyle(node).backgroundColor),
              before  = await paint();

        await checkPicker(page, 'neo-theme-overprint-' + other);
        await page.locator('.op-workspace-switch').click();
        await expect(host).toHaveCSS('color-scheme', other);
        await expect(panel).toHaveClass(new RegExp('neo-theme-overprint-' + other));
        expect(await paint()).toBe(before);

        await page.locator('.op-panel-switch').click();
        await page.getByRole('menuitemradio', {name: scheme === 'light' ? 'Neo Light' : 'Neo Dark', exact: true}).click();
        await expect(panel).toHaveClass(new RegExp('neo-theme-neo-' + scheme));
        await expect(panel).toHaveCSS('color-scheme', scheme);
        await expect(primary).toHaveCSS('background-image', 'none');
        await expect(title).toHaveCSS('font-family', /Source Sans 3/);
        await checkPicker(page, 'neo-theme-neo-' + scheme);
        await expect(host).toHaveCSS('color-scheme', other);
        expect(await field.evaluate(node => node.isConnected)).toBe(true);
        await expect(title).toHaveValue('North Sea');
        await expect(proof).toHaveAttribute('src', initial)
    })
}

test('an Overprint panel inside Neo keeps its own paint and restores it after another family', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto(app + '?theme=neo-theme-neo-light');
    const host  = page.locator('.overprint'),
          panel = page.locator('.op-panel');

    await expect(host).toHaveClass(/neo-theme-neo-light/);
    await expect(panel).toHaveClass(/neo-theme-overprint-dark/);
    await expect(page.locator('.op-export')).toHaveCSS('background-image', 'none');
    for (const name of ['Neo Light', 'Overprint Dark']) {
        await page.locator('.op-panel-switch').click();
        await page.getByRole('menuitemradio', {name, exact: true}).click();
        await expect(panel).toHaveClass(name === 'Neo Light' ? /neo-theme-neo-light/ : /neo-theme-overprint-dark/);
        await expect(host).toHaveCSS('color-scheme', 'light')
    }
    await expect(panel.locator('.neo-button-primary')).toHaveCSS('background-image', /linear-gradient/);
    await checkPicker(page, 'neo-theme-overprint-dark')
});

test('the sleeve and vinyl export their displayed SVGs, including typed XML punctuation', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto(app);
    const jacket = page.locator('.op-jacket'),
          zoom   = page.getByRole('button', {name: 'Inspect print'});

    await expect(jacket).toHaveAttribute('alt', /^Blue Hour/);
    const initial = await jacket.getAttribute('src');

    await page.locator('.op-edition input').first().fill('Night <&> FM');
    await page.getByRole('button', {name: 'Peaks', exact: true}).click();
    await page.getByRole('combobox').click();
    await page.getByText('Pine + Marigold', {exact: true}).last().click();
    await expect(jacket).toHaveAttribute('alt', /peaks in Pine \+ Marigold/);
    await page.getByRole('slider').press('ArrowRight');
    await expect(page.getByText('Registration · 5 pt')).toBeVisible();
    await page.getByRole('slider').press('End');
    await expect(page.getByText('Registration · 18 pt')).toBeVisible();
    await page.getByRole('checkbox').uncheck();
    await zoom.click();
    await expect(zoom).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.op-disc')).toBeHidden();

    for (const [view, selector] of [['sleeve', '.op-jacket'], ['label', '.op-label']]) {
        if (view === 'label') await page.getByRole('button', {name: 'Vinyl'}).click();

        const image = page.locator(selector);
        await expect(image).toBeVisible();
        await expect.poll(() => image.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
        const content = await image.evaluate(node => decodeURIComponent(node.src.split(',').slice(1).join(',')));
        expect(content).toContain('NIGHT &lt;&amp;&gt; FM');
        expect(content).toContain('#ffae12');
        expect(content).not.toContain('fill="url(#screen)"');

        const [file] = await Promise.all([
            page.waitForEvent('download'), page.locator('.op-export').press('Enter')
        ]);
        expect(file.suggestedFilename()).toBe(`overprint-${view}.svg`);
        expect(await readFile(await file.path(), 'utf8')).toBe(content)
    }

    await page.getByRole('button', {name: 'Remix'}).click();
    await expect(jacket).toHaveAttribute('alt', /^Night <&> FM by Marlow Bay, (orbit|waves)/);
    await page.getByRole('button', {name: 'Reset'}).click();
    await expect(jacket).toHaveAttribute('src', initial);
    await expect(zoom).toHaveAttribute('aria-pressed', 'false')
});

test('a nested grid header inherits its host face without inheriting the outer ink plate', async ({page}) => {
    const sheets = [
        'theme-base/Global', 'theme-neo/Global', 'theme-overprint/Global',
        'theme-base/grid/header/Button', 'theme-overprint/grid/header/Button', 'src/grid/header/Button'
    ];
    const css = await Promise.all(sheets.map(name => readFile('dist/development/css/' + name + '.css', 'utf8')));

    await page.setContent(`<!doctype html><style>${css.join('\n')}</style>
        <body class="neo-theme-overprint-light">
            <section class="neo-theme-scope"><button class="neo-grid-header-button">Outer</button></section>
            <section class="neo-theme-neo-dark" style="font-family:Georgia">
                <button class="neo-grid-header-button">Inner</button>
                <div class="neo-theme-overprint-dark"><button class="neo-grid-header-button">Return</button></div>
            </section>
        </body>`);
    await expect(page.getByText('Outer')).toHaveCSS('font-family', /IBM Plex Mono/);
    await expect(page.getByText('Inner')).toHaveCSS('font-family', /Georgia/);
    await expect(page.getByText('Return')).toHaveCSS('font-family', /IBM Plex Mono/)
});
