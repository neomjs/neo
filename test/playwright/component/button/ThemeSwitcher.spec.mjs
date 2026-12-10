import {expect, test} from '@playwright/test';

const APP      = '/test/playwright/component/apps/theme-switcher/index.html',
      VIEWPORT = 'theme-switcher-test-viewport',
      LIGHT    = 'neo-theme-neo-light',
      DARK     = 'neo-theme-neo-dark',
      THEMES   = {
          'Neo Light'    : LIGHT,
          'Neo Dark'     : DARK,
          'Classic Light': 'neo-theme-light',
          'Classic Dark' : 'neo-theme-dark',
          Cyberpunk      : 'neo-theme-cyberpunk'
      };

/**
 * @summary Checks both the owner viewport's effective theme and its browser surface after a switch.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function expectTheme(page, theme) {
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    expect(worker, 'the fixture must be running its own App Worker').toBeDefined();
    await expect.poll(() => worker.evaluate(id => Neo.getComponent(id).getTheme(), VIEWPORT)).toBe(theme);
    await expect(page.locator(`#${VIEWPORT}`)).toHaveClass(new RegExp(`\\b${theme}\\b`))
}

/**
 * @summary Checks the menu offers every configured choice and marks exactly the effective theme.
 * @param {import('@playwright/test').Locator} menu
 * @param {String} activeName
 */
async function expectChoices(menu, activeName) {
    await expect(menu.getByRole('menuitemradio')).toHaveCount(5);

    for (const name of Object.keys(THEMES)) {
        await expect(menu.getByRole('menuitemradio', {name, exact: true})).toHaveAttribute('aria-checked', String(name === activeName))
    }
}

test('two themes toggle from the URL-selected boot theme with a wave from the click', async ({page}) => {
    await page.addInitScript(() => {
        const animate = Element.prototype.animate,
              start   = document.startViewTransition?.bind(document);

        if (start) {
            document.startViewTransition = callback => {
                const transition = start(callback);

                window.themeSwitcherTransition = transition;
                return transition
            }
        }

        Element.prototype.animate = function (keyframes, options) {
            if (options?.pseudoElement === '::view-transition-new(root)') {
                window.themeSwitcherWave = keyframes[0].clipPath
            }

            return animate.call(this, keyframes, options)
        };

        document.addEventListener('click', event => {
            if (event.target.closest('.neo-themeswitcher')) {
                window.themeSwitcherOrigin = [event.clientX / innerWidth * 100, event.clientY / innerHeight * 100]
            }
        })
    });
    await page.goto(`${APP}?mode=two&theme=${DARK}`);

    const switcher = page.locator('.neo-themeswitcher');

    await expect(switcher).toHaveAccessibleName('Switch to Neo Light');
    await expectTheme(page, DARK);
    await switcher.click();
    await expectTheme(page, LIGHT);
    await expect(switcher).toHaveAccessibleName('Switch to Neo Dark');
    await expect.poll(() => page.evaluate(() => window.themeSwitcherWave)).toMatch(/^circle\(0% at [\d.]+% [\d.]+%\)$/);

    const {origin, wave} = await page.evaluate(() => ({origin: window.themeSwitcherOrigin, wave: window.themeSwitcherWave})),
          [waveX, waveY] = wave.match(/[\d.]+(?=%)/g).slice(1).map(Number);

    expect(waveX).toBeCloseTo(origin[0], 1);
    expect(waveY).toBeCloseTo(origin[1], 1);
    await page.evaluate(() => window.themeSwitcherTransition.finished);

    await switcher.press('Space');
    await expectTheme(page, DARK);
    await expect(switcher).toHaveAccessibleName('Switch to Neo Light');
    await expect(page.getByRole('menu')).toHaveCount(0)
});

test('the five-theme menu switches by pointer and keyboard and restores trigger focus', async ({page}) => {
    await page.addInitScript(() => { document.startViewTransition = undefined });
    await page.goto(`${APP}?theme=${THEMES['Classic Light']}`);

    const switcher  = page.locator('.neo-themeswitcher'),
          menu      = page.getByRole('menu'),
          cyberpunk = menu.getByRole('menuitemradio', {name: 'Cyberpunk', exact: true}),
          neoLight  = menu.getByRole('menuitemradio', {name: 'Neo Light', exact: true}),
          neoDark   = menu.getByRole('menuitemradio', {name: 'Neo Dark', exact: true});

    await expect(switcher).toHaveAccessibleName('Theme: Classic Light');
    await expectTheme(page, THEMES['Classic Light']);
    await expect(switcher).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(switcher).toHaveAttribute('aria-expanded', 'false');
    await switcher.click();
    await expectChoices(menu, 'Classic Light');
    await expect(switcher).toHaveAttribute('aria-expanded', 'true');
    await expect(switcher).not.toHaveClass(/\bneo-theme-/);
    await expect(switcher.locator('.neo-button-glyph')).not.toHaveClass(/\bneo-theme-/);
    await expect(page.getByRole('dialog', {name: 'Choose a theme'})).toHaveClass(/\bneo-theme-light\b/);
    await cyberpunk.click();
    await expectTheme(page, THEMES.Cyberpunk);
    await expect(switcher).toHaveAccessibleName('Theme: Cyberpunk');
    await expect(menu).toBeHidden();
    await expect(switcher).toBeFocused();

    await page.keyboard.press('Enter');
    await expectChoices(menu, 'Cyberpunk');
    await expect(page.getByRole('textbox', {name: 'Search themes'})).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitemradio').first()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(neoLight).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(neoDark).toBeFocused();
    await page.keyboard.press('Enter');
    await expectTheme(page, DARK);
    await expect(switcher).toHaveAccessibleName('Theme: Neo Dark');
    await expect(menu).toBeHidden();
    await expect(switcher).toBeFocused();

    await page.keyboard.press('Enter');
    await expectChoices(menu, 'Neo Dark');
    await expect(page.getByRole('textbox', {name: 'Search themes'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(switcher).toHaveAttribute('aria-expanded', 'false');
    await expect(switcher).toBeFocused()
});

test('the five-theme picker reveals pointer and keyboard picks from the trigger, or from the pointer without a reveal origin', async ({page}) => {
    await page.addInitScript(() => {
        const animate = Element.prototype.animate,
              start   = document.startViewTransition?.bind(document);

        if (start) {
            document.startViewTransition = callback => {
                const transition = start(callback);

                window.themeSwitcherTransition = transition;
                return transition
            }
        }

        Element.prototype.animate = function (keyframes, options) {
            if (options?.pseudoElement === '::view-transition-new(root)') {
                window.themeSwitcherWave = keyframes[0].clipPath
            }

            return animate.call(this, keyframes, options)
        };

        document.addEventListener('click', event => {
            if (event.target.closest('[role="menuitemradio"]')) {
                window.themeSwitcherOrigin = [event.clientX / innerWidth * 100, event.clientY / innerHeight * 100]
            }
        })
    });
    await page.goto(`${APP}?theme=${THEMES['Classic Light']}`);

    const switcher = page.locator('.neo-themeswitcher'),
          menu     = page.getByRole('menu');

    /**
     * @summary The trigger's center in viewport percent. Its width follows the theme name in its label.
     * @returns {Promise<Number[]>}
     */
    async function triggerCenter() {
        const box      = await switcher.boundingBox(),
              viewport = page.viewportSize();

        return [(box.x + box.width / 2) / viewport.width * 100, (box.y + box.height / 2) / viewport.height * 100]
    }

    /**
     * @summary Waits for the next reveal and returns its origin in viewport percent.
     * @returns {Promise<Number[]>}
     */
    async function nextWave() {
        await expect.poll(() => page.evaluate(() => window.themeSwitcherWave)).toMatch(/^circle\(0% at [\d.]+% [\d.]+%\)$/);

        const wave = await page.evaluate(async () => {
            const wave = window.themeSwitcherWave;

            await window.themeSwitcherTransition?.finished;
            window.themeSwitcherWave = null;
            return wave
        });

        return wave.match(/[\d.]+(?=%)/g).slice(1).map(Number)
    }

    await expect(switcher).toHaveAccessibleName('Theme: Classic Light');
    await expectTheme(page, THEMES['Classic Light']);

    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    // A pointer pick grows from the trigger, not from the card it clicked
    await switcher.click();

    let center = await triggerCenter();

    await menu.getByRole('menuitemradio', {name: 'Cyberpunk', exact: true}).click();
    await expectTheme(page, THEMES.Cyberpunk);

    let [x, y] = await nextWave();

    expect(x).toBeCloseTo(center[0], 0);
    expect(y).toBeCloseTo(center[1], 0);

    // An Enter pick of a card grows from the same point
    await expect(switcher).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', {name: 'Search themes'})).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitemradio').first()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(menu.getByRole('menuitemradio', {name: 'Neo Light', exact: true})).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(menu.getByRole('menuitemradio', {name: 'Neo Dark', exact: true})).toBeFocused();
    center = await triggerCenter();
    await page.keyboard.press('Enter');
    await expectTheme(page, DARK);

    [x, y] = await nextWave();

    expect(x).toBeCloseTo(center[0], 0);
    expect(y).toBeCloseTo(center[1], 0);

    // A picker without a reveal origin keeps growing a pointer pick from the pointer
    await worker.evaluate(id => {
        const button = Neo.getComponent(id);

        button.menuList.revealOrigin = null
    }, await switcher.getAttribute('id'));
    await switcher.click();
    center = await triggerCenter();
    await menu.getByRole('menuitemradio', {name: 'Neo Light', exact: true}).click();
    await expectTheme(page, LIGHT);

    const origin = await page.evaluate(() => window.themeSwitcherOrigin);

    [x, y] = await nextWave();

    expect(x).toBeCloseTo(origin[0], 1);
    expect(y).toBeCloseTo(origin[1], 1);
    expect(Math.abs(y - center[1]), 'the card sits below the trigger').toBeGreaterThan(1)
});

test('the phone toolbar keeps a visible glyph, an accessible name, and room for its other control', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(APP);

    const switcher = page.getByRole('button', {name: 'Theme: Neo Light', exact: true}),
          glyph    = switcher.locator('.neo-button-glyph'),
          toolbar  = page.locator('#theme-switcher-test-toolbar');

    await expect(switcher).toBeInViewport();
    await expect(toolbar.getByRole('button', {name: 'Run example'})).toBeInViewport();
    await expect(switcher.locator('.neo-button-text')).toBeHidden();
    await expect(glyph).toBeVisible();
    await expect.poll(() => glyph.evaluate(node => {
        const paints = [getComputedStyle(node), getComputedStyle(node, '::before')];

        return Boolean(node.querySelector('svg')) || paints.some(style => style.backgroundImage !== 'none' || style.maskImage !== 'none')
    })).toBe(true);
    await expect.poll(() => toolbar.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(toolbar.getByRole('button', {name: 'Run example'})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(switcher).toBeFocused();
    await expect(switcher).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Enter');
    await expectChoices(page.getByRole('menu'), 'Neo Light')
});

test('a held choice the painted theme supersedes never reveals, and leaves the page, a typed note and an open toast on it', async ({page}) => {
    await page.addInitScript(() => {
        const start = document.startViewTransition?.bind(document);

        window.themeSwitcherReveals = 0;

        if (start) {
            document.startViewTransition = callback => {
                window.themeSwitcherReveals++;
                return start(callback)
            }
        }
    });
    await page.goto(`${APP}?theme=${LIGHT}`);

    const switcher = page.locator('.neo-themeswitcher'),
          menu     = page.getByRole('menu'),
          neoDark  = menu.getByRole('menuitemradio', {name: 'Neo Dark', exact: true}),
          neoLight = menu.getByRole('menuitemradio', {name: 'Neo Light', exact: true}),
          note     = page.getByRole('textbox', {name: 'Note'}),
          toast    = page.locator('.neo-toast');

    await expect(switcher).toHaveAccessibleName('Theme: Neo Light');
    await expectTheme(page, LIGHT);

    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    // Boot loaded every listed theme, so the App Worker holds Neo Dark as a load still in flight
    await worker.evaluate(theme => {
        const app      = Neo.currentWorker,
              canPaint = app.canPaintTheme.bind(app),
              load     = app.loadThemeFiles.bind(app),
              held     = globalThis.heldTheme = {};

        held.gate          = new Promise(resolve => {held.release = () => {held.released = true; resolve()}});
        app.canPaintTheme  = (windowId, name) => (name !== theme || held.released) && canPaint(windowId, name);
        app.loadThemeFiles = (windowId, name) => name !== theme ? load(windowId, name) :
            held.gate.then(() => load(windowId, name)).finally(() => {held.settled = true})
    }, DARK);

    await note.fill('Ship on Friday');
    await worker.evaluate(id => {
        // Away from the switcher at the top end, which it would cover
        Neo.toast({appName: 'Test.Playwright.ThemeSwitcher', msg: 'Saved', position: 'bottom-start', removeDelay: 0, windowId: Neo.getComponent(id).windowId})
    }, VIEWPORT);
    await expect(toast).toBeVisible();

    const toastColor = await toast.evaluate(node => getComputedStyle(node).backgroundColor);

    await switcher.click();
    await neoDark.click();
    await expect(switcher, 'the trigger marks the loading choice').toHaveAttribute('aria-busy', 'true');
    await expectTheme(page, LIGHT);

    await switcher.click();
    await expect(neoDark, 'and so does its menu row').toHaveAttribute('aria-busy', 'true');
    await expect(neoLight).toHaveAttribute('aria-checked', 'true');
    await neoLight.click();
    await expect(switcher).not.toHaveAttribute('aria-busy');

    await worker.evaluate(() => globalThis.heldTheme.release());
    await expect.poll(() => worker.evaluate(() => globalThis.heldTheme.settled)).toBe(true);

    await expectTheme(page, LIGHT);
    await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));
    await expect(page.locator('body')).not.toHaveClass(new RegExp(`\\b${DARK}\\b`));
    await expect(note).toHaveValue('Ship on Friday');
    await expect(toast).toBeVisible();
    expect(await toast.evaluate(node => getComputedStyle(node).backgroundColor), 'the toast keeps its colors').toBe(toastColor);
    await expect(switcher).toHaveAccessibleName('Theme: Neo Light');
    expect(await page.evaluate(() => window.themeSwitcherReveals), 'no reveal ever started').toBe(0)
});

test('a theme change from the viewport refreshes the trigger and selected menu row', async ({page}) => {
    await page.goto(APP);

    const switcher = page.locator('.neo-themeswitcher');

    await expect(switcher).toHaveAccessibleName('Theme: Neo Light');

    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await worker.evaluate(({id, theme}) => { Neo.getComponent(id).theme = theme }, {id: VIEWPORT, theme: THEMES['Classic Dark']});
    await expectTheme(page, THEMES['Classic Dark']);
    await expect(switcher).toHaveAccessibleName('Theme: Classic Dark');
    await switcher.click();
    await expectChoices(page.getByRole('menu'), 'Classic Dark')
});

test('filtering compacts the dialog, preserves surviving cards and admits a standalone dark theme', async ({page}) => {
    await page.goto(APP);
    const trigger = page.locator('.neo-themeswitcher');
    await trigger.click();
    const picker = page.getByRole('dialog', {name: 'Choose a theme'}),
          search = picker.getByRole('textbox'), status = picker.getByRole('status'),
          menu   = picker.getByRole('menu'), rows = menu.getByRole('menuitemradio');
    await expect(rows).toHaveCount(5);
    await expect(menu).toHaveCSS('transition-duration', '0.16s');
    await expect.poll(() => rows.first().evaluate(node => getComputedStyle(node).transitionDuration)).toContain('0.4s');
    const cyber = rows.filter({hasText: 'Cyberpunk'}), id = await cyber.getAttribute('id');
    await picker.getByRole('button', {name: 'Dark', exact: true}).click();
    await expect(rows).toHaveCount(3);
    await expect(cyber).toHaveAttribute('id', id);
    await search.fill('x');
    await search.fill('neo');
    await search.fill('cyber');
    await expect(status).toHaveText('1 theme');
    await expect(rows).toHaveCount(1);
    await expect(cyber).toHaveAttribute('id', id);
    await search.fill('no matching option');
    await expect(status).toHaveText('No matching themes');
    await expect(menu).toHaveCSS('height', '0px');
    await search.press('Enter');
    await expect(picker).toBeVisible();
    await search.fill('cyber');
    await search.press('Enter');
    await expectTheme(page, THEMES.Cyberpunk);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(rows).toHaveCount(5);
    await expect(cyber).toHaveAttribute('aria-checked', 'true');
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    await worker.evaluate(() => {
        const cards = Neo.getComponent('theme-switcher-test-button').menuList.getReference('results');
        cards.getPlugin('list-animate').set({transitionDuration: 250, transitionEasing: 'linear'})
    });
    await expect(menu).toHaveCSS('transition-duration', '0.1s');
    await expect(cyber).toHaveCSS('transition-duration', '0.25s');
    await expect(cyber).toHaveCSS('transition-timing-function', 'linear');
    await page.getByRole('button', {name: 'Run example'}).click();
    await expect(picker).toBeHidden()
});

test('Gallery Book reflows an open picker with the available width and packs a single scheme', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.setViewportSize({width: 1280, height: 844});
    await page.goto('/examples/component/galleryBook/index.html?theme=neo-theme-blue-slate-dark');
    await expect(page.locator('.neo-gallery-book-example')).toHaveClass(/neo-theme-blue-slate-dark/);
    const otherThemeSheets = [];
    page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (/\/css\/theme-(?!base\/|blue-slate\/)[^/]+\/.*\.css$/.test(path)) otherThemeSheets.push(path)
    });
    await page.locator('.neo-themeswitcher').click();
    const picker = page.getByRole('dialog', {name: 'Choose a theme'}), menu = picker.getByRole('menu'),
          rows   = menu.getByRole('menuitemradio');
    await expect(menu).toHaveCSS('transition-duration', '0s');
    await picker.getByRole('button', {name: 'Dark', exact: true}).click();
    await expect(rows.filter({hasText: 'Cyberpunk'})).toHaveCount(1);
    await expect(rows.filter({hasText: 'Blue Slate Light'})).toHaveCount(0);
    await expect(rows.first().locator('.neo-themepicker-card-sample')).toBeVisible();
    for (const [width, columns] of [[1280, 5], [768, 4], [600, 3], [390, 2]]) {
        await page.setViewportSize({width, height: 844});
        await expect.poll(() => rows.evaluateAll(items => {
            const firstRow = items[0].getBoundingClientRect().top;
            return items.filter(item => Math.abs(item.getBoundingClientRect().top - firstRow) < 1).length
        })).toBe(columns);
        const bounds = await picker.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1)
    }
    await expect(picker.getByRole('status')).toContainText('Scroll to browse');
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows.last()).toBeInViewport();
    expect(await menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    const search = picker.getByRole('textbox');
    await search.fill('blue slate');
    await expect(rows).toHaveCount(1);
    await search.press('ArrowDown');
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toHaveAccessibleName('Blue Slate Dark');
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    expect(otherThemeSheets).toEqual([])
});

for (const motion of ['reduce', 'no-preference']) {
    test(`Gallery Book handles an immediate resize and clears its scroll hint after a search (${motion})`, async ({page}) => {
        await page.emulateMedia({reducedMotion: motion});
        await page.setViewportSize({width: 1280, height: 844});
        await page.goto('/examples/component/galleryBook/index.html?theme=neo-theme-blue-slate-dark');
        await page.locator('.neo-themeswitcher').click();
        const dialog = page.getByRole('dialog'), menu = dialog.getByRole('menu'), rows = menu.getByRole('menuitemradio');
        await dialog.waitFor({state: 'visible'});
        // Resize while the popup is opening, before waiting for its rows or filtering them.
        await page.setViewportSize({width: 390, height: 844});
        await expect.poll(() => rows.evaluateAll(items => {
            if (!items.length) return null;
            const rects = items.map(item => item.getBoundingClientRect()),
                  right = items[0].parentNode.getBoundingClientRect().right;
            return {columns: rects.filter(r => Math.abs(r.top - rects[0].top) < 1).length,
                fits: rects.every(r => r.right <= right + 1)}
        })).toEqual({columns: 2, fits: true});
        await expect(dialog.getByRole('status')).toContainText('Scroll to browse');

        // A bounded five-theme workspace yields two rows of dark choices on a phone. Clearing
        // a single match grows the list again, but the restored choices all fit in that space.
        await page.goto(APP);
        await page.locator('.neo-themeswitcher').click();
        await dialog.getByRole('button', {name: 'Dark', exact: true}).click();
        await expect(rows).toHaveCount(3);
        const search = dialog.getByRole('textbox');
        await search.fill('cyber');
        await expect(menu).toHaveCSS('height', '102px');
        await search.fill('');
        await expect(rows).toHaveCount(3);
        await expect(menu).toHaveCSS('height', '196px');
        await expect.poll(() => menu.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
        await expect(dialog.getByRole('status')).toHaveText('3 themes')
    })
}

test('filter reordering and replacement preserve application contributions', async ({page}) => {
    await page.goto(APP);
    await page.locator('.neo-themeswitcher').click();
    const dialog = page.getByRole('dialog'), search = dialog.getByRole('textbox'), rows = dialog.getByRole('menuitemradio'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    await search.fill('dark');
    await dialog.getByRole('button', {name: 'Dark', exact: true}).click();
    await expect(rows).toHaveCount(2);
    await worker.evaluate(() => {
        const store = Neo.getComponent('theme-switcher-test-button').menuList.store;
        store.filters = [{property: 'id', ownerRole: 'workspace', value: 'neo-theme-neo-dark',
            filterBy: ({item, value}) => item.id === value}, ...store.filters.reverse()];
        globalThis.workspaceThemeFilter = store.getFilter('id', 'workspace')
    });
    await search.fill('');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({hasText: 'Cyberpunk'})).toHaveCount(1);
    await expect(rows.filter({hasText: 'Classic Dark'})).toHaveCount(1);
    await worker.evaluate(() => {
        Neo.getComponent('theme-switcher-test-button').menuList.store.filters = [globalThis.workspaceThemeFilter]
    });
    await search.fill('classic');
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAccessibleName('Classic Dark');
    expect(await worker.evaluate(() => {
        const store = Neo.getComponent('theme-switcher-test-button').menuList.store;
        return store.getFilter('id', 'workspace') === globalThis.workspaceThemeFilter &&
            store.getFilter('id', 'workspace').value === 'neo-theme-neo-dark'
    })).toBe(true)
});

test('retiring an open picker releases its main-view outside listener', async ({page}) => {
    await page.goto(APP);
    await page.locator('.neo-themeswitcher').click();
    await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused();
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    expect(await worker.evaluate(() => {
        const button     = Neo.getComponent('theme-switcher-test-button'), picker = button.menuList,
              owner      = picker.app.mainView,
              registered = () => owner.domListeners.filter(config => config.scope === picker && config.mousedown === picker.onOutsidePress).length,
              before     = registered();
        button.menu = null;
        return [before, registered(), picker.isDestroyed]
    })).toEqual([1, 0, true])
});

test('an open picker updates its copy and plural status without losing focus, query or scheme', async ({page}) => {
    await page.goto(APP + '?mode=localized');
    await page.locator('.neo-themeswitcher').click();
    const dialog = page.getByRole('dialog'), search = dialog.getByRole('textbox'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));
    await dialog.getByRole('button', {name: 'Dark', exact: true}).click();
    await search.fill('cyber');
    await expect(dialog.getByRole('status')).toHaveText('1 theme');
    await worker.evaluate(id => {
        const provider = Neo.getComponent(id).localeProvider,
              list     = Neo.getComponent('theme-switcher-test-button').menuList.getReference('results');
        delete Neo.cssMap.fileInfo.previews['neo-theme-cyberpunk'];
        list.createItems();
        provider.catalogs = {de: {
            'neo.menu.themePicker.title'             : 'Thema wählen', 'neo.menu.themePicker.search': 'Themen suchen',
            'neo.menu.themePicker.scheme'            : 'Farbschema', 'neo.menu.themePicker.dark': 'Dunkel',
            'neo.menu.themePicker.empty'             : 'Keine Treffer',
            'neo.menu.themePicker.previewUnavailable': 'Keine Vorschau',
            'neo.menu.themePicker.count'             : {one: 'Ein Treffer ({count})', other: 'Treffer: {count}'}
        }};
        provider.locale = 'de'
    }, VIEWPORT);
    await expect(dialog).toHaveAccessibleName('Thema wählen');
    await expect(search).toHaveAccessibleName('Themen suchen');
    await expect(search).toHaveAttribute('placeholder', 'Themen suchen');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('cyber');
    await expect(dialog.getByRole('button', {name: 'Dunkel'})).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('status')).toHaveText('Ein Treffer (1)');
    await expect(dialog.locator('.neo-themepicker-card-unavailable')).toHaveText('Keine Vorschau');
    await search.fill('');
    await expect(dialog.getByRole('status')).toHaveText('Treffer: 3');
    await search.fill('no matching option');
    await expect(dialog.getByRole('status')).toHaveText('Keine Treffer')
});
