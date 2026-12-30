import {expect, test} from '@playwright/test';

const route = '/examples/component/galleryBook/index.html';

test.describe('Standalone GalleryBook example', () => {
    for (const width of [1440, 390]) {
        test(`Engine 14.3 opens a chapter, shows its caption and launches the pictured example at ${width}px`, async ({page}) => {
            await page.setViewportSize({width, height: 900});
            await page.emulateMedia({reducedMotion: 'reduce'});
            await page.goto(route + '?edition=engine-14-3');

            const book            = page.locator('.neo-gallery-book'),
                  editionSelector = page.getByRole('button', {name: 'Edition: Neo.mjs 14.3'});

            await expect(editionSelector).toBeVisible({timeout: 15000});
            await expect(editionSelector).toHaveAttribute('aria-haspopup', 'menu');
            await expect(book.getByRole('heading', {name: 'Neo.mjs 14.3'})).toBeVisible();
            await expect.poll(() => book.locator('.neo-book-cover-image').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

            if (width === 1440) {
                await editionSelector.click();
                const menu  = page.getByRole('menu'),
                      items = menu.getByRole('menuitemcheckbox');

                await expect(items).toHaveCount(4);
                await expect(items).toHaveText([
                    'Neo.mjs 14.3✓',
                    'Neo.mjs 14.2',
                    'Working Light',
                    'Preview 01'
                ]);
                await expect(menu.getByRole('menuitemcheckbox', {name: 'Neo.mjs 14.3', exact: true})).toHaveAttribute('aria-checked', 'true');
                await expect(menu.getByRole('menuitemcheckbox', {name: 'Preview 01'})).toHaveAttribute('aria-checked', 'false');
                await page.keyboard.press('Escape');
                await expect(menu).toBeHidden();
                await expect(editionSelector).toBeFocused()
            }

            await book.getByRole('button', {name: 'Open book'}).click();
            const contentsList = book.locator('.neo-book-contents-page .neo-book-chapter-list');
            await expect(contentsList.getByRole('link')).toHaveCount(9);
            await expect.poll(() => contentsList.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);

            await book.locator('.neo-book-contents-page').getByRole('link', {name: /Physics off the main thread/}).click();
            await expect(page).toHaveURL(/page=gravity-tidal-bridge/);
            const plate = book.locator('article').filter({has: page.getByRole('heading', {name: /Collide two galaxies/})});
            await expect(plate.locator('.neo-book-caption')).toContainText('10,000 tracer stars');
            await expect.poll(() => plate.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
            await plate.getByRole('link', {name: 'Open Gravity Desk'}).click();
            await expect(page).toHaveURL(/gravityDesk\/index\.html\?theme=neo-theme-neo-dark$/);
            await expect(page.locator('body')).toHaveClass(/neo-theme-neo-dark/)
        })
    }

    for (const width of [1440, 390]) {
        test(`Engine 14.2 opens a chapter, shows its caption and launches the pictured example at ${width}px`, async ({page}) => {
            await page.setViewportSize({width, height: 900});
            await page.emulateMedia({reducedMotion: 'reduce'});
            await page.goto(route + '?edition=engine-14-2');

            const book = page.locator('.neo-gallery-book');
            await book.getByRole('button', {name: 'Open book'}).click();
            await book.locator('.neo-book-contents-page').getByRole('link', {name: /Take the night shift/}).click();
            await expect(page).toHaveURL(/page=north-jetty-light/);
            const plate = book.locator('article').filter({has: page.getByRole('heading', {name: /Mark a sound/})});
            await expect(plate.locator('.neo-book-caption')).toContainText('25-second passage');
            await expect.poll(() => plate.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
            await plate.getByRole('link', {name: 'Open Copper Signal Desk'}).click();
            await expect(page).toHaveURL(/copperSignalDesk\/index\.html\?theme=neo-theme-sophie-light$/);
            await expect(page.locator('body')).toHaveClass(/neo-theme-sophie-light/)
        })
    }

    test('a reader can choose Working Light, share a chapter and return to Preview 01', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(route + '?theme=neo-theme-neo-dark');

        const selector = page.locator('.neo-gallery-book-edition-selector'),
              book     = page.locator('.neo-gallery-book');

        await expect(selector).toHaveAccessibleName('Edition: Preview 01');
        await selector.focus();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('Enter');

        const menu = page.getByRole('menu');
        await expect(menu.getByRole('menuitemcheckbox', {name: 'Preview 01'})).toHaveAttribute('aria-checked', 'true');
        await menu.getByRole('menuitemcheckbox', {name: 'Working Light'}).click();

        await expect(menu).toBeHidden();
        await expect(selector).toBeFocused();
        await expect(selector).toHaveAccessibleName('Edition: Working Light');
        await expect(page).toHaveURL(/[?&]edition=working-light(?:&|$)/);
        await expect(page).toHaveURL(/[?&]theme=neo-theme-neo-dark(?:&|$)/);
        await expect(book.getByRole('heading', {name: 'Working Light'})).toBeVisible();
        await book.getByRole('button', {name: 'Open book'}).click();

        const chapter = book.locator('.neo-book-contents-page').getByRole('link', {name: /Revise the tower/});
        await chapter.click();
        await expect(book.getByRole('link', {name: 'Open Campanile Studio'}).first())
            .toHaveAttribute('href', /campanileStudio\/index\.html\?theme=neo-theme-julia-light$/);

        await page.setViewportSize({width: 390, height: 844});
        await page.reload();
        await expect(book.getByRole('heading', {name: 'Record the Bell Chamber'})).toBeVisible();
        await expect(page).toHaveURL(/page=campanile-light/);

        await selector.click();
        await page.getByRole('menu').getByRole('menuitemcheckbox', {name: 'Preview 01'}).click();
        await expect(book.getByRole('heading', {name: 'Theme studies'})).toBeVisible();
        await expect(selector).toHaveAccessibleName('Edition: Preview 01');

        await page.goBack();
        await expect(book.getByRole('heading', {name: 'Record the Bell Chamber'})).toBeVisible();
        await expect(selector).toHaveAccessibleName('Edition: Working Light');
        await selector.click();
        await expect(page.getByRole('menu').getByRole('menuitemcheckbox', {name: 'Working Light'})).toHaveAttribute('aria-checked', 'true');
        await expect(page.getByRole('menu').getByRole('menuitemcheckbox', {name: 'Preview 01'})).toHaveAttribute('aria-checked', 'false')
    });

    test('the original seven Working Light chapters fit in Contents without scrolling', async ({page}) => {
        const original = new Set(['shoreline', 'north-jetty', 'campanile', 'floor-sheet', 'note-g', 'last-connection', 'middle-watch']);
        await page.route('**/working-light/edition.json', async request => {
            const response = await request.fetch(),
                  edition  = await response.json();

            edition.chapters = edition.chapters.filter(chapter => original.has(chapter.id));
            await request.fulfill({response, json: edition})
        });
        await page.goto(route + '?edition=working-light&page=contents');

        const list = page.locator('.neo-book-contents-page .neo-book-chapter-list');
        await expect(list.getByRole('link')).toHaveCount(7);
        for (const width of [390, 1280]) {
            await page.setViewportSize({width, height: 844});
            await expect.poll(() => list.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1)
        }
    });

    test.describe('Working Light chapter targets', () => {
        test.use({hasTouch: true});

        for (const [width, height] of [[390, 844], [1440, 900], [960, 540]]) {
            test(`the final chapter is reachable at ${width} × ${height}`, async ({page}) => {
                await page.setViewportSize({width, height});
                await page.emulateMedia({reducedMotion: 'reduce'});
                await page.goto(route + '?edition=working-light&page=contents');

                // GalleryBook.onBookResize switches to single-page mode below 650 px. Scope the
                // list to that layout, so links of the layout it replaces are never measured.
                const layout   = width < 650 ? 'single' : 'spread',
                      chapters = 10,
                      list     = page.locator(`.neo-book-${layout} .neo-book-contents-page .neo-book-chapter-list`),
                      links    = list.getByRole('link'),
                      last     = links.last();

                await expect(last).toContainText('Hand over the watch');
                // Count, connection and height come from one fresh sample of the whole set.
                await expect.poll(() => links.evaluateAll(nodes => ({
                    count    : nodes.length,
                    connected: nodes.filter(node => node.isConnected).length,
                    short    : nodes.filter(node => !(node.getBoundingClientRect().height >= 44)).length
                }))).toEqual({count: chapters, connected: chapters, short: 0});

                if (height === 540) {
                    const overflow = await list.evaluate(node => node.scrollHeight - node.clientHeight);
                    expect(overflow).toBeGreaterThan(0)
                } else {
                    await expect.poll(() => list.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
                    await expect(last).toBeInViewport({ratio: 0.99});
                    await expect(page.getByRole('navigation', {name: 'Book navigation'})).toBeInViewport({ratio: 0.99})
                }

                if (width === 390) {
                    await last.tap()
                } else {
                    await links.first().focus();
                    for (let i = 1; i < chapters; i++) {
                        await page.keyboard.press('Tab')
                    }
                    await expect(last).toBeFocused();
                    await expect(last).toBeInViewport({ratio: 0.99});
                    await page.keyboard.press('Enter')
                }

                await expect(page).toHaveURL(/[?&]page=middle-watch-night(?:&|$)/);
                await expect(page.getByRole('link', {name: 'Open Middle Watch'}).first()).toBeVisible()
            })
        }
    });

    test.describe('Short-window book navigation', () => {
        for (const [width, height] of [[960, 540], [844, 390]]) {
            test(`Previous, Next and Contents are reachable by mouse wheel at ${width} × ${height}`, async ({page}) => {
                await page.setViewportSize({width, height});
                await page.emulateMedia({reducedMotion: 'reduce'});
                await page.goto(route + '?edition=working-light&page=contents');

                const nav      = page.getByRole('navigation', {name: 'Book navigation'}),
                      previous = nav.getByRole('button', {name: 'Previous'}),
                      next     = nav.getByRole('button', {name: 'Next'}),
                      contents = nav.getByRole('button', {name: 'Contents'});

                await expect(page.locator('.neo-book-contents-page')).toBeVisible();
                await expect(nav).toBeVisible();

                // Roll a mouse wheel over the non-scrolling left half of the spread to bring the bar into view.
                const stageBox = await page.locator('.neo-book-stage').boundingBox();
                await page.mouse.move(stageBox.x + stageBox.width * 0.25, Math.min(height - 24, stageBox.y + stageBox.height * 0.5));
                await page.mouse.wheel(0, 600);

                for (const button of [previous, next, contents]) {
                    await expect(button).toBeInViewport({ratio: 0.99})
                }

                await next.click();
                await expect(page).toHaveURL(/[?&]page=shoreline-light(?:&|$)/)
            })
        }
    });

    test.describe('Short-window book navigation (touch)', () => {
        test.use({hasTouch: true, isMobile: true});

        for (const [width, height] of [[960, 540], [844, 390]]) {
            test(`Previous, Next and Contents are reachable by touch drag at ${width} × ${height}`, async ({page}) => {
                await page.setViewportSize({width, height});
                await page.emulateMedia({reducedMotion: 'reduce'});
                await page.goto(route + '?edition=working-light&page=contents');

                const nav      = page.getByRole('navigation', {name: 'Book navigation'}),
                      previous = nav.getByRole('button', {name: 'Previous'}),
                      next     = nav.getByRole('button', {name: 'Next'}),
                      contents = nav.getByRole('button', {name: 'Contents'}),
                      stage    = page.locator('.neo-book-stage');

                await expect(page.locator('.neo-book-contents-page')).toBeVisible();
                await expect(nav).toBeVisible();
                await expect.poll(() => stage.evaluate(node => {
                    const gesture = Neo.main.addon.Gesture;
                    if (!gesture || node.clientHeight < 100) return false;
                    const sequence = gesture.createSequence({
                        composedPath: () => [node], isTrusted: false, target: node, timeStamp: performance.now(), type: 'touchstart'
                    }, 'touch');
                    return sequence.claims.get('pan')?.node === node
                })).toBe(true);

                const cdp   = await page.context().newCDPSession(page),
                      rect  = await stage.boundingBox(),
                      x     = Math.round(rect.x + rect.width * 0.25),
                      y0    = Math.round(Math.min(height - 24, rect.y + rect.height - 24)),
                      span  = Math.max(120, y0 - 24),
                      touch = (type, px, py) => cdp.send('Input.dispatchTouchEvent', {
                          type, touchPoints: type === 'touchEnd' ? [] : [{x: px, y: py}]
                      });

                try {
                    for (let pass = 0; pass < 2; pass++) {
                        await touch('touchStart', x, y0);
                        for (let step = 1; step <= 12; step++) {
                            await touch('touchMove', x, Math.round(y0 - (span * step) / 12))
                        }
                        await touch('touchEnd')
                    }
                } finally {
                    await cdp.detach()
                }

                for (const button of [previous, next, contents]) {
                    await expect(button).toBeInViewport({ratio: 0.99})
                }

                await next.tap();
                await expect(page).toHaveURL(/[?&]page=shoreline-light(?:&|$)/)
            })
        }
    });

    test('opens Preview 01 cover by default, navigates via controls and Contents, and keeps history duplicate-free', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(route);

        const book = page.locator('.neo-gallery-book');

        await expect(book).toBeVisible();
        await expect(book.getByRole('heading', {level: 2, name: 'Theme studies'})).toBeVisible();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect.poll(() => book.locator('.neo-book-cover-image').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

        const initialHistory = await page.evaluate(() => history.length);

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('contents');
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 1);

        await book.locator('.neo-book-contents-page a.neo-book-chapter-link').first().click();
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('finance-light');
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 2);

        await book.getByRole('button', {name: 'Contents'}).click();
        await book.getByRole('button', {name: '2/2 twill · Amber Thread Dark'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('5–6 / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('pattern-room-dark');
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 3);

        // Selecting the same page again does not push a duplicate history entry.
        await book.getByRole('button', {name: 'Contents'}).click();
        await book.getByRole('button', {name: '2/2 twill · Amber Thread Dark'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('5–6 / 6');
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 3);

        await page.goBack();
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('finance-light');

        await page.goBack();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('contents');

        await page.goBack();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBeNull();

        await page.goForward();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');

        // Returning to cover from Next/Previous removes only ?page and keeps edition/theme intact.
        await book.getByRole('button', {name: 'Previous'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBeNull()
    });

    test('preserves exact recto page ID through desktop spread, reload, and phone resize while keeping edition and theme', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&page=copper-signal-desk-dark&theme=neo-theme-neo-dark`);

        const book = page.locator('.neo-gallery-book');

        await expect(book.locator('.neo-book-folio')).toHaveText('3–4 / 6');
        await expect(book.getByRole('heading', {level: 3, name: 'North Jetty · Copper Threshold Light'})).toBeVisible();
        await expect(book.getByRole('heading', {level: 3, name: 'North Jetty · Copper Threshold Dark'})).toBeVisible();

        const beforeResizeUrl = new URL(page.url());
        expect(beforeResizeUrl.searchParams.get('edition')).toBe('preview-01');
        expect(beforeResizeUrl.searchParams.get('page')).toBe('copper-signal-desk-dark');
        expect(beforeResizeUrl.searchParams.get('theme')).toBe('neo-theme-neo-dark');

        // Shrinking to phone width keeps the exact recto page selected rather than snapping to the verso page.
        await page.setViewportSize({width: 390, height: 844});
        await expect(book.locator('.neo-book-folio')).toHaveText('4 / 6');
        await expect(book.getByRole('heading', {level: 3, name: 'North Jetty · Copper Threshold Dark'})).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

        await page.reload();
        await expect(book.locator('.neo-book-folio')).toHaveText('4 / 6');
        await expect(book.getByRole('heading', {level: 3, name: 'North Jetty · Copper Threshold Dark'})).toBeVisible();

        await book.getByRole('button', {name: 'Previous'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('3 / 6');

        const afterTurnUrl = new URL(page.url());
        expect(afterTurnUrl.searchParams.get('edition')).toBe('preview-01');
        expect(afterTurnUrl.searchParams.get('page')).toBe('copper-signal-desk-light');
        expect(afterTurnUrl.searchParams.get('theme')).toBe('neo-theme-neo-dark')
    });

    test('recovers an invalid page parameter to the cover without breaking subsequent navigation', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&page=unknown-plate`);

        const book = page.locator('.neo-gallery-book');

        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect(book.getByRole('heading', {level: 2, name: 'Theme studies'})).toBeVisible();

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('contents')
    });

    test('keeps page heading, alt text, and launch destination usable when a plate image fails to load', async ({page, context}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await context.route('**/resources/gallery-books/preview-01/images/finance-light.jpg', request =>
            request.fulfill({status: 404})
        );

        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&page=finance-light`);

        const leftPage = page.locator('.neo-book-left .neo-book-paper'),
              img      = leftPage.locator('img'),
              link     = leftPage.getByRole('link', {name: 'Open Market Desk'});

        await expect(leftPage.getByRole('heading', {level: 3, name: 'Market Desk · Blue Slate Light'})).toBeVisible();
        await expect(img).toHaveAttribute('alt', /equities watchlist/i);
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', /\/apps\/finance\/index\.html\?theme=neo-theme-blue-slate-light$/)
    });

    test('offers retry and fallback recovery when an edition cannot load', async ({page, context}) => {
        let failedOnce = false;

        await context.route('**/resources/gallery-books/preview-01/edition.json', request => {
            if (!failedOnce) {
                failedOnce = true;
                return request.fulfill({status: 503})
            }

            return request.continue()
        });

        await page.goto(`${route}?edition=preview-01`);
        await expect(page.getByText('Could not load edition "preview-01".')).toBeVisible();
        await page.getByRole('button', {name: 'Retry edition'}).click();
        await expect(page.locator('.neo-gallery-book .neo-book-folio')).toHaveText('Cover / 6');

        await page.goto(`${route}?edition=../escape`);
        await expect(page.getByText(/lowercase letters, digits, and hyphens/i)).toBeVisible();
        await page.getByRole('button', {name: 'Open Preview 01'}).click();
        await expect(page.locator('.neo-gallery-book .neo-book-folio')).toHaveText('Cover / 6')
    });

    test('keeps the rendered book bound to the current edition across Back and Forward when an abandoned fetch settles late', async ({page, context}) => {
        let unavailableRequests = 0,
            heldRequestFulfilled,
            heldRequestStarted,
            releaseHeldRequest;

        const heldRequestReady = new Promise(resolve => {
            heldRequestStarted = resolve
        });

        const heldRequestGate = new Promise(resolve => {
            releaseHeldRequest = resolve
        });

        const heldRequestDone = new Promise(resolve => {
            heldRequestFulfilled = resolve
        });

        await context.route('**/resources/gallery-books/unavailable-review/edition.json', async route => {
            unavailableRequests++;

            if (unavailableRequests === 1) {
                return route.fulfill({status: 404})
            }

            heldRequestStarted();
            await heldRequestGate;
            await route.fulfill({status: 404});
            heldRequestFulfilled()
        });

        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=unavailable-review`);

        const book = page.locator('.neo-gallery-book');

        await expect(page.getByText('Could not load edition "unavailable-review".')).toBeVisible();
        await expect(book).toBeHidden();

        await page.getByRole('button', {name: 'Open Preview 01'}).click();
        await expect(book).toBeVisible();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('edition')).toBe('preview-01');

        await page.goBack();
        await heldRequestReady;
        await expect.poll(() => new URL(page.url()).searchParams.get('edition')).toBe('unavailable-review');
        await expect(page.getByText('Loading edition "unavailable-review"…')).toBeVisible();
        await expect(book).toBeHidden();

        await page.goForward();
        await expect.poll(() => new URL(page.url()).searchParams.get('edition')).toBe('preview-01');
        await expect(book).toBeVisible();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect(page.locator('.neo-gallery-book-example-status')).toBeHidden();
        await expect(page.locator('.neo-gallery-book-example-subtitle')).toHaveText('Preview 01 · 6 themed plates');

        releaseHeldRequest();
        await heldRequestDone;

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect.poll(() => new URL(page.url()).searchParams.get('edition')).toBe('preview-01');
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('contents');
        await expect(book).toBeVisible();
        await expect(page.getByText('Could not load edition "unavailable-review".')).toBeHidden();
        await expect(page.locator('.neo-gallery-book-example-status')).toBeHidden()
    });

    test('exposes all six themed launch links pointing at the active build with exact theme query params', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01`);

        const book     = page.locator('.neo-gallery-book'),
              expected = [
                  ['finance-light', '/apps/finance/index.html', 'neo-theme-blue-slate-light'],
                  ['finance-dark', '/apps/finance/index.html', 'neo-theme-blue-slate-dark'],
                  ['copper-signal-desk-light', '/examples/theme/copperSignalDesk/index.html', 'neo-theme-sophie-light'],
                  ['copper-signal-desk-dark', '/examples/theme/copperSignalDesk/index.html', 'neo-theme-sophie-dark'],
                  ['pattern-room-light', '/examples/theme/patternRoom/index.html', 'neo-theme-emmy-light'],
                  ['pattern-room-dark', '/examples/theme/patternRoom/index.html', 'neo-theme-emmy-dark']
              ],
              observed = [];

        // Step past the opening contents spread onto the three paired picture spreads.
        await book.getByRole('button', {name: 'Next'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');

        for (let step = 0; step < 3; step++) {
            await book.getByRole('button', {name: 'Next'}).click();
            await expect(book.locator('.neo-book-folio')).toHaveText(`${step * 2 + 1}–${step * 2 + 2} / 6`);
            await expect(book.locator('.neo-book-resting .neo-book-paper a')).toHaveCount(2);

            const hrefs = await book.locator('.neo-book-resting .neo-book-paper a').evaluateAll(nodes =>
                nodes.map(node => ({href: node.href, text: node.textContent.trim()}))
            );

            observed.push(...hrefs)
        }

        expect(observed).toHaveLength(6);

        for (let i = 0; i < expected.length; i++) {
            const [, pathname, theme] = expected[i],
                  url                 = new URL(observed[i].href);

            expect(url.pathname, expected[i][0]).toBe(pathname);
            expect(url.searchParams.get('theme'), expected[i][0]).toBe(theme)
        }
    });

    test('mounts the checked-in Preview 01 edition inside Neo.component.Markdown with decoded plates and themed links', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.locator('#component-test-viewport').waitFor();
        await page.evaluate(() => Neo.worker.App.loadModule({path: '../component/GalleryBook.mjs'}));

        const editionUrl = new URL('/resources/gallery-books/preview-01/edition.json', page.url()).href,
              edition    = await page.evaluate(url => fetch(url).then(res => res.json()), editionUrl),
              bookConfig = {
                  className: 'Neo.component.GalleryBook',
                  cover    : {
                      alt  : edition.cover.alt,
                      image: new URL(edition.cover.image, editionUrl).href,
                      title: edition.cover.title
                  },
                  id   : 'preview-markdown-book',
                  pages: edition.pages.map(item => ({
                      alt     : item.alt,
                      href    : item.href,
                      id      : item.id,
                      image   : new URL(item.image, editionUrl).href,
                      linkText: item.linkText,
                      title   : item.title
                  }))
              },
              markdown = [
                  '# Release Preview',
                  '',
                  'Explore the three paired theme studies directly inside the article.',
                  '',
                  '```json neo-component',
                  JSON.stringify(bookConfig),
                  '```'
              ].join('\n');

        await page.evaluate(value => Neo.worker.App.createNeoInstance({
            height    : 780,
            id        : 'preview-markdown-article',
            importPath: '../component/Markdown.mjs',
            ntype     : 'markdown',
            parentId  : 'component-test-viewport',
            style     : {overflowY: 'auto'},
            value,
            width     : 1120
        }), markdown);

        const book = page.locator('#preview-markdown-book');

        await expect(book).toBeVisible();
        await expect(book.getByRole('heading', {level: 2, name: 'Theme studies'})).toBeVisible();
        await expect.poll(() => book.locator('.neo-book-cover-image').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect(book.getByRole('link', {name: 'Open Market Desk'}).first()).toHaveAttribute('href', /\/apps\/finance\/index\.html\?theme=neo-theme-blue-slate-light$/)
    });

    test('switches physical cover bindings live, persists ?cover= across reload and history, and avoids phone overflow', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&theme=neo-theme-neo-light`);

        const book     = page.locator('.neo-gallery-book'),
              switcher = page.getByRole('toolbar', {name: 'Cover binding'});

        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);
        await expect(switcher.getByRole('button', {name: 'Cloth'})).toHaveAttribute('aria-pressed', 'true');

        const initialHistory = await page.evaluate(() => history.length);

        await switcher.getByRole('button', {name: 'Leather'}).click();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--leather/);
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBe('leather');
        expect(new URL(page.url()).searchParams.get('edition')).toBe('preview-01');
        expect(new URL(page.url()).searchParams.get('theme')).toBe('neo-theme-neo-light');
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 1);

        // Clicking the already active binding does not push a duplicate history entry.
        await switcher.getByRole('button', {name: 'Leather'}).click();
        expect(await page.evaluate(() => history.length)).toBe(initialHistory + 1);

        await page.reload();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--leather/);
        await expect(switcher.getByRole('button', {name: 'Leather'})).toHaveAttribute('aria-pressed', 'true');

        await switcher.getByRole('button', {name: 'Swiss'}).click();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--swiss/);
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBe('swiss');

        await page.goBack();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--leather/);
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBe('leather');

        // Returning to default Cloth removes ?cover= cleanly.
        await switcher.getByRole('button', {name: 'Cloth'}).click();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBeNull();

        // Unknown ?cover= falls back cleanly to cloth and phone width stays overflow-free.
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(`${route}?edition=preview-01&cover=unknown-style`);
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    });

    test('preserves an explicit Cloth choice made while a Leather-default edition manifest is still loading', async ({page, context}) => {
        let manifestRequests = 0,
            released         = false,
            manifestHeld,
            releaseManifest;

        const manifestReady = new Promise(resolve => {
            manifestHeld = resolve
        });

        const manifestGate = new Promise(resolve => {
            releaseManifest = () => {
                released = true;
                resolve()
            }
        });

        await context.route('**/resources/gallery-books/preview-01/edition.json', async route => {
            manifestRequests++;

            const response = await route.fetch(),
                  edition  = await response.json();

            edition.cover = {...edition.cover, style: 'leather'};

            if (!released) {
                manifestHeld();
                await manifestGate
            }

            await route.fulfill({
                body       : JSON.stringify(edition),
                contentType: 'application/json',
                status     : 200
            })
        });

        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&theme=neo-theme-neo-light`);

        const book     = page.locator('.neo-gallery-book'),
              switcher = page.getByRole('toolbar', {name: 'Cover binding'});

        await manifestReady;
        await expect(page.getByText('Loading edition "preview-01"…')).toBeVisible();
        await expect(book).toBeHidden();

        await switcher.getByRole('button', {name: 'Leather'}).click();
        await expect(switcher.getByRole('button', {name: 'Leather'})).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBe('leather');

        await switcher.getByRole('button', {name: 'Cloth'}).click();
        await expect(switcher.getByRole('button', {name: 'Cloth'})).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBe('cloth');

        releaseManifest();

        await expect(book).toBeVisible();
        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);
        await expect(switcher.getByRole('button', {name: 'Cloth'})).toHaveAttribute('aria-pressed', 'true');
        expect(new URL(page.url()).searchParams.get('cover')).toBe('cloth');
        expect(manifestRequests).toBe(1);

        // Reloading preserves the explicit Cloth override over the edition's Leather default.
        await page.reload();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);
        await expect(switcher.getByRole('button', {name: 'Cloth'})).toHaveAttribute('aria-pressed', 'true');

        // Selecting the loaded edition's own default (Leather) clears ?cover= cleanly.
        await switcher.getByRole('button', {name: 'Leather'}).click();
        await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--leather/);
        await expect.poll(() => new URL(page.url()).searchParams.get('cover')).toBeNull()
    });

    test('showcases Preview 01 opening contents, bundled chapter turn with single history entry, shareable chapter hrefs, and phone deep links', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?edition=preview-01&theme=neo-theme-neo-light`);

        const book = page.locator('.neo-gallery-book');

        await expect(book.locator('.neo-book-folio')).toHaveText('Cover / 6');

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(book.locator('.neo-book-frontispiece')).toBeVisible();
        await expect(book.locator('.neo-book-contents-page')).toBeVisible();

        const chapterLinks = book.locator('.neo-book-contents-page a.neo-book-chapter-link');
        await expect(chapterLinks).toHaveCount(3);
        await expect(chapterLinks.nth(0).locator('.neo-book-chapter-folio')).toHaveText('01');
        await expect(chapterLinks.nth(1).locator('.neo-book-chapter-folio')).toHaveText('03');
        await expect(chapterLinks.nth(2).locator('.neo-book-chapter-folio')).toHaveText('05');

        const ch3Href = new URL(await chapterLinks.nth(2).getAttribute('href'));
        expect(ch3Href.searchParams.get('edition')).toBe('preview-01');
        expect(ch3Href.searchParams.get('page')).toBe('pattern-room-light');
        expect(ch3Href.searchParams.get('theme')).toBe('neo-theme-neo-light');

        // Clicking Chapter 3 runs a grouped bundled turn and commits exactly one history entry.
        const historyBeforeJump = await page.evaluate(() => history.length);
        await chapterLinks.nth(2).click();
        await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(3);
        await expect(book.locator('.neo-book-folio')).toHaveText('5–6 / 6');
        await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('pattern-room-light');
        expect(await page.evaluate(() => history.length)).toBe(historyBeforeJump + 1);
        await expect(book.getByRole('link', {name: 'Open Pattern Room'}).first())
            .toHaveAttribute('href', /\/examples\/theme\/patternRoom\/index\.html\?theme=neo-theme-emmy-light$/);

        // Deep-linking directly to ?page=contents works on phone width without horizontal overflow.
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(`${route}?edition=preview-01&page=contents&theme=neo-theme-neo-dark`);
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(book.locator('.neo-book-contents-page')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    });

    test('renders chaptered Preview 01 inside Neo.component.Markdown via edition reuse with working chapter turns and launch links', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.locator('#component-test-viewport').waitFor();
        await page.evaluate(() => Neo.worker.App.loadModule({path: '../component/GalleryBook.mjs'}));

        const editionUrl = new URL('/resources/gallery-books/preview-01/edition.json', page.url()).href,
              edition    = await page.evaluate(url => fetch(url).then(res => res.json()), editionUrl),
              bookConfig = {
                  chapters : edition.chapters,
                  className: 'Neo.component.GalleryBook',
                  cover    : {
                      alt  : edition.cover.alt,
                      image: new URL(edition.cover.image, editionUrl).href,
                      title: edition.cover.title
                  },
                  id   : 'chaptered-markdown-book',
                  pages: edition.pages.map(item => ({
                      alt     : item.alt,
                      href    : item.href,
                      id      : item.id,
                      image   : new URL(item.image, editionUrl).href,
                      linkText: item.linkText,
                      title   : item.title
                  })),
                  standaloneHref: '/examples/component/galleryBook/index.html?edition=preview-01'
              },
              markdown = [
                  '# Chaptered Preview',
                  '',
                  '```json neo-component',
                  JSON.stringify(bookConfig),
                  '```'
              ].join('\n');

        await page.evaluate(value => Neo.worker.App.createNeoInstance({
            height    : 780,
            id        : 'chaptered-markdown-article',
            importPath: '../component/Markdown.mjs',
            ntype     : 'markdown',
            parentId  : 'component-test-viewport',
            style     : {overflowY: 'auto'},
            value,
            width     : 1120
        }), markdown);

        const book = page.locator('#chaptered-markdown-book');

        await expect(book).toBeVisible();
        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(book.locator('.neo-book-contents-page a.neo-book-chapter-link')).toHaveCount(3);
        await expect(book.locator('.neo-book-contents-page a.neo-book-chapter-link').nth(1))
            .toHaveAttribute('href', '/examples/component/galleryBook/index.html?edition=preview-01&page=copper-signal-desk-light');

        await book.locator('.neo-book-contents-page a.neo-book-chapter-link').nth(1).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('3–4 / 6');
        await expect(book.getByRole('link', {name: 'Open Copper Signal Desk'}).first())
            .toHaveAttribute('href', /\/examples\/theme\/copperSignalDesk\/index\.html\?theme=neo-theme-sophie-light$/)
    });

    test.describe('The host shows the page canvas around the book', () => {
        const tall = {width: 1145, height: 1190};

        /**
         * @summary Points on the page margin, in the header's lower padding and in the empty main area below the book.
         * @param {import('@playwright/test').Page} page
         * @returns {Promise<Object>} `{margin, header, main}` in viewport coordinates, and `gap`: main's empty height below the book
         */
        function backdropPoints(page) {
            return page.evaluate(() => {
                const rect   = selector => document.querySelector(selector).getBoundingClientRect(),
                      header = rect('.neo-gallery-book-example-header'),
                      main   = rect('.neo-gallery-book-example-main'),
                      book   = rect('.neo-gallery-book-example-main > .neo-gallery-book');

                return {
                    gap   : main.bottom - book.bottom,
                    header: {x: header.left + 2, y: header.bottom - 4},
                    main  : {x: main.left + 2, y: (book.bottom + main.bottom) / 2},
                    margin: {x: 4, y: 4}
                }
            })
        }

        /**
         * @summary Asserts that the browser paints the page margin's pixel in the header and below the book, and,
         * unless `control`, that the header, its layout wrappers and main fill nothing themselves.
         * @param {import('@playwright/test').Page} page
         * @param {String} theme
         * @param {Boolean} [control=false] A theme whose canvas and surface match, so only the pixels are compared
         */
        async function expectCanvasBackdrop(page, theme, control=false) {
            await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${theme}\\b`));

            const points = await backdropPoints(page),
                  pixel  = async ({x, y}) => (await page.screenshot({clip: {x, y, width: 1, height: 1}})).toString('base64');

            expect(points.gap, 'main leaves an empty area below the book').toBeGreaterThan(40);

            // A transparent wrapper reads rgba(0, 0, 0, 0) whatever shows through it, so the screenshot decides
            await expect.poll(async () => {
                const margin = await pixel(points.margin);
                return [await pixel(points.header) === margin, await pixel(points.main) === margin]
            }, `${theme}: the header and the area below the book paint the page canvas`).toEqual([true, true]);

            if (!control) {
                expect(await page.evaluate(() => [...document.querySelectorAll(
                    '.neo-gallery-book-example-header, .neo-gallery-book-example-header > .neo-container, .neo-gallery-book-example-main'
                )].map(node => getComputedStyle(node).backgroundColor))).toEqual(Array(4).fill('rgba(0, 0, 0, 0)'))
            }
        }

        for (const theme of ['neo-theme-blue-slate-light', 'neo-theme-blue-slate-dark', 'neo-theme-neo-light']) {
            test(`a fresh load in ${theme} shows the canvas behind the header and below the book`, async ({page}) => {
                await page.setViewportSize(tall);
                await page.goto(`${route}?edition=working-light&cover=jacket&theme=${theme}`);
                await expect(page.locator('.neo-gallery-book')).toBeVisible();
                await expectCanvasBackdrop(page, theme, theme === 'neo-theme-neo-light')
            })
        }

        test('the canvas stays behind the host after Contents closes and through theme switches both ways', async ({page}) => {
            await page.setViewportSize(tall);
            await page.goto(`${route}?edition=working-light&cover=jacket&theme=neo-theme-blue-slate-light`);

            const contents = page.locator('.neo-gallery-book [data-book-action="contents"]');

            await contents.click();
            await expect(contents).toHaveAttribute('aria-expanded', 'true');
            await contents.click();
            await expect(contents).toHaveAttribute('aria-expanded', 'false');
            await expectCanvasBackdrop(page, 'neo-theme-blue-slate-light');

            for (const [name, theme] of [['Blue Slate Dark', 'neo-theme-blue-slate-dark'], ['Blue Slate Light', 'neo-theme-blue-slate-light']]) {
                await page.locator('.neo-themeswitcher').click();
                await page.getByRole('dialog', {name: 'Choose a theme'}).getByRole('menuitemradio', {name, exact: true}).click();
                await expectCanvasBackdrop(page, theme)
            }
        })
    });

    test('preserves saved page-only bookmark URLs by defaulting to Preview 01 with requested page and theme', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.setViewportSize({width: 1280, height: 860});
        await page.goto(`${route}?page=finance-light&theme=neo-theme-neo-dark`);

        const book     = page.locator('.neo-gallery-book'),
              selector = page.getByRole('button', {name: 'Edition: Preview 01', exact: true});

        await expect(selector).toBeVisible({timeout: 15000});
        await expect(page.locator('body')).toHaveClass(/neo-theme-neo-dark/);
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect(book.getByRole('heading', {level: 3, name: 'Market Desk · Blue Slate Light'})).toBeVisible();
        await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('finance-light');
        await expect.poll(() => new URL(page.url()).searchParams.get('theme')).toBe('neo-theme-neo-dark');

        await selector.click();
        const menu  = page.getByRole('menu'),
              items = menu.getByRole('menuitemcheckbox');
        await expect(items).toHaveText([
            'Neo.mjs 14.3',
            'Neo.mjs 14.2',
            'Working Light',
            'Preview 01✓'
        ]);
        await expect(items.first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(selector).toBeFocused()
    });

    test('edition selector defaults to Preview 01 with 4 production editions newest-first and supports keyboard navigation', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});

        for (const [width, height] of [[1440, 900], [390, 844]]) {
            await page.setViewportSize({width, height});
            await page.goto(`${route}?theme=neo-theme-neo-light`);

            const selector = page.getByRole('button', {name: 'Edition: Preview 01', exact: true}),
                  nav      = page.getByRole('navigation', {name: 'Book navigation'});

            await expect(selector).toBeVisible({timeout: 15000});
            await expect(selector).toHaveAttribute('aria-haspopup', 'menu');
            await expect(selector).toHaveAttribute('aria-expanded', 'false');
            await expect(page.locator('.neo-gallery-book').getByRole('heading', {name: 'Theme studies', exact: true})).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

            for (const label of ['Previous', 'Next', 'Contents']) {
                await expect(nav.getByRole('button', {name: label})).toBeVisible()
            }

            // Open with Space, verify 4 production editions newest-first, select Neo.mjs 14.3 with Enter
            await selector.focus();
            await page.keyboard.press('Space');

            const menu = page.getByRole('menu');
            await expect(menu).toBeVisible();
            await expect(selector).toHaveAttribute('aria-expanded', 'true');
            const items = menu.getByRole('menuitemcheckbox');
            await expect(items).toHaveText([
                'Neo.mjs 14.3',
                'Neo.mjs 14.2',
                'Working Light',
                'Preview 01✓'
            ]);
            await expect(items.nth(0)).toBeFocused();

            await page.keyboard.press('ArrowDown');
            await expect(items.nth(1)).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await expect(items.nth(0)).toBeFocused();
            await page.keyboard.press('Enter');

            await expect(menu).toBeHidden();
            const updatedSelector = page.getByRole('button', {name: 'Edition: Neo.mjs 14.3', exact: true});
            await expect(updatedSelector).toBeFocused();
            await expect(updatedSelector).toHaveAttribute('aria-expanded', 'false');
            await expect(page).toHaveURL(/[?&]edition=engine-14-3(?:&|$)/);
            await expect(page).toHaveURL(/[?&]theme=neo-theme-neo-light(?:&|$)/);
            await expect(page.locator('.neo-gallery-book').getByRole('heading', {name: 'Neo.mjs 14.3', exact: true})).toBeVisible({timeout: 15000});
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        }
    });

    test('edition selector supports a fifth edition supplied only by a test fixture', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.route('**/examples/component/galleryBook/ViewportController.mjs', async route => {
            const response = await route.fetch(),
                  source   = await response.text();

            await route.fulfill({
                body       : source.replace(
                    "{slug: 'engine-14-3',   text: 'Neo.mjs 14.3'},",
                    "{slug: 'test-edition-5', text: 'Test Edition 5'},\n        {slug: 'engine-14-3',   text: 'Neo.mjs 14.3'},"
                ),
                contentType: 'application/javascript',
                response
            })
        });
        await page.route('**/test-edition-5/edition.json', async request => {
            await request.fulfill({
                json: {
                    cover: {alt: 'Test Edition 5 cover', title: 'Test Edition 5'},
                    id   : 'test-edition-5',
                    label: 'Test Edition 5',
                    pages: [{id: 'intro', title: 'Test Edition 5 Plate'}]
                }
            })
        });

        for (const [width, height] of [[1440, 900], [390, 844]]) {
            await page.setViewportSize({width, height});
            await page.goto(`${route}?theme=neo-theme-neo-light`);

            const selector = page.getByRole('button', {name: 'Edition: Preview 01', exact: true}),
                  nav      = page.getByRole('navigation', {name: 'Book navigation'});

            await expect(selector).toBeVisible({timeout: 15000});

            await selector.focus();
            await page.keyboard.press('Space');

            const menu  = page.getByRole('menu');
            const items = menu.getByRole('menuitemcheckbox');
            await expect(items).toHaveText([
                'Test Edition 5',
                'Neo.mjs 14.3',
                'Neo.mjs 14.2',
                'Working Light',
                'Preview 01✓'
            ]);
            await expect(items.nth(0)).toBeFocused();

            await page.keyboard.press('ArrowDown');
            await expect(items.nth(1)).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await expect(items.nth(0)).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(menu).toBeHidden();

            const updatedSelector = page.getByRole('button', {name: 'Edition: Test Edition 5', exact: true});
            await expect(updatedSelector).toBeFocused();
            await expect(page).toHaveURL(/[?&]edition=test-edition-5(?:&|$)/);
            await expect(page).toHaveURL(/[?&]theme=neo-theme-neo-light(?:&|$)/);
            await expect(page.locator('.neo-gallery-book').getByRole('heading', {name: 'Test Edition 5', exact: true})).toBeVisible();

            // Verify zero horizontal overflow and header/navigation controls stay within viewport bounds.
            const overflow = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth
            }));
            expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

            const selectorBox = await updatedSelector.boundingBox();
            expect(selectorBox).not.toBeNull();
            expect(selectorBox.x).toBeGreaterThanOrEqual(0);
            expect(selectorBox.x + selectorBox.width).toBeLessThanOrEqual(width);

            for (const label of ['Previous', 'Next', 'Contents']) {
                const btn = nav.getByRole('button', {name: label});
                await expect(btn).toBeVisible();
                const box = await btn.boundingBox();
                expect(box, `${label} boundingBox at ${width}x${height}`).not.toBeNull();
                expect(box.width, `${label} width`).toBeGreaterThan(0);
                expect(box.height, `${label} height`).toBeGreaterThan(0);
                expect(box.x, `${label} left`).toBeGreaterThanOrEqual(0);
                expect(box.y, `${label} top`).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width, `${label} right`).toBeLessThanOrEqual(width);
                expect(box.y + box.height, `${label} bottom`).toBeLessThanOrEqual(height)
            }
        }
    })
});
