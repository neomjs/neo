import {expect, test} from '@playwright/test';

const pages = Array.from({length: 7}, (_, index) => ({
    id   : 'plate-' + index, title: 'Plate ' + (index + 1), alt: 'Neo logo',
    image: '/resources/images/logo/neo_logo_primary.svg', href: '/examples/component/gallery/?plate=' + index
}));

/** Mounts the public reader from the same empty viewport another consumer can use. */
async function openBook(page, config={}) {
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await page.locator('#component-test-viewport').waitFor();
    const result = await page.evaluate(config => Neo.worker.App.createNeoInstance({
        importPath: '../component/GalleryBook.mjs', ntype: 'gallery-book', id: 'book',
        parentId  : 'component-test-viewport', ...config
    }), {cover: {title: 'Illustrated edition'}, pages, ...config});
    expect(result.success, JSON.stringify(result)).toBe(true);
    await expect.poll(() => page.locator('#book-stage').evaluate(node => {
        const gesture = Neo.main.addon.Gesture;
        if (!gesture || node.clientHeight < 100) return false;
        const sequence = gesture.createSequence({
            composedPath: () => [node], isTrusted: false, target: node, timeStamp: performance.now(), type: 'touchstart'
        }, 'touch');
        return sequence.claims.get('pan')?.node === node
    })).toBe(true);
    return page.locator('#book')
}

const selected = page => page.evaluate(() => Neo.worker.App.getConfigs({id: 'book', keys: 'pageId'}));

test('Home and End in a Markdown book move the reader without scrolling its article', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await page.locator('#component-test-viewport').waitFor();
    await page.evaluate(() => Neo.worker.App.loadModule({path: '../component/GalleryBook.mjs'}));
    const prose = Array.from({length: 35}, (_, i) => '## Section ' + (i + 1) + '\n\nRelease notes.').join('\n\n'),
          book  = {className: 'Neo.component.GalleryBook', id: 'book', cover: {title: 'Preview edition'}, pages},
          value = [prose, '```json neo-component\n' + JSON.stringify(book) + '\n```', prose].join('\n\n');
    await page.evaluate(value => Neo.worker.App.createNeoInstance({
        importPath: '../component/Markdown.mjs', ntype: 'markdown', parentId: 'component-test-viewport',
        id        : 'article', width: 900, height: 650, style: {overflowY: 'auto'}, value
    }), value);
    const article = page.locator('#article'), reader = page.locator('#book'),
          scroll  = () => article.evaluate(node => node.scrollTop);
    await reader.scrollIntoViewIfNeeded();
    await reader.focus();
    const position = await scroll();
    expect(position).toBeGreaterThan(500);
    await page.evaluate(() => window.addEventListener('keydown', event => {window.bookKeyPrevented = event.defaultPrevented}));
    await page.keyboard.press('End');
    await expect.poll(() => selected(page)).toBe(pages.at(-1).id);
    expect(await page.evaluate(() => window.bookKeyPrevented)).toBe(true);
    expect(await scroll()).toBe(position);
    await reader.getByRole('button', {name: 'Contents'}).focus();
    await page.keyboard.press('Home');
    await expect.poll(() => selected(page)).toBe(null);
    expect(await page.evaluate(() => window.bookKeyPrevented)).toBe(true);
    expect(await scroll()).toBe(position);
    await page.keyboard.press('Shift+End');
    expect(await page.evaluate(() => window.bookKeyPrevented)).toBe(false);
    expect(await selected(page)).toBe(null);
    await reader.evaluate(node => {
        const input = document.createElement('input');
        input.value = 'Draft note';
        node.append(input);
        input.focus();
        input.setSelectionRange(0, 0)
    });
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => window.bookKeyPrevented)).toBe(false);
    expect(await reader.locator('input').evaluate(input => input.selectionStart)).toBe(1);
    expect(await selected(page)).toBe(null)
});

test('opens the cover, curls and reverses the paper, then commits the next spread', async ({page}) => {
    const book = await openBook(page, {width: 900});
    await book.getByRole('button', {name: 'Open book'}).click();
    await expect.poll(() => selected(page)).toBe('plate-0');
    await expect(book.getByRole('link')).toHaveCount(2);

    const stage = book.locator('.neo-book-stage'), rect = await stage.boundingBox(),
          x     = rect.x + rect.width * .94, y = rect.y + rect.height * .8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - rect.width * .26, y, {steps: 12});
    await expect(book.locator('.neo-book-hinge')).toHaveCount(16);
    await expect.poll(() => stage.evaluate(node => Number(node.style.getPropertyValue('--neo-gallery-book-progress')))).toBeGreaterThan(.3);
    const rotations = await book.locator('.neo-book-hinge').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).transform));
    expect(rotations[0]).not.toBe(rotations[1]);
    expect(rotations[1]).not.toBe('none');
    const facing = await book.locator('.neo-book-hinge').evaluateAll(nodes => nodes.map(node =>
        getComputedStyle(node.querySelector('.neo-book-front')).visibility));
    expect(new Set(facing)).toEqual(new Set(['hidden', 'visible']));
    const paperBottom = await book.locator('.neo-book-hinge').evaluateAll(nodes =>
        Math.max(...nodes.map(node => node.getBoundingClientRect().bottom)));
    expect(paperBottom).toBeLessThan((await book.locator('.neo-book-controls').boundingBox()).y);
    await page.mouse.move(x - 9, y, {steps: 8});
    await page.mouse.up();
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await selected(page)).toBe('plate-0');
    await book.getByRole('button', {name: 'Next', exact: true}).click();
    await expect.poll(() => selected(page)).toBe('plate-2');
    await expect(book.getByRole('link').first()).toHaveAttribute('href', pages[2].href);
    await book.getByRole('button', {name: 'Previous'}).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => selected(page)).toBe('plate-0');
    await page.keyboard.press('Enter');
    await expect.poll(() => selected(page)).toBe(null);
    await expect(book.getByRole('button', {name: 'Previous'})).toBeFocused();
    await expect(book.getByRole('button', {name: 'Previous'})).toBeDisabled()
});

test('preserves a recto deep link on resize and can reach the last odd page with reduced motion', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    const book = await openBook(page, {width: 900, pageId: 'plate-3'});
    await expect(book.getByRole('link')).toHaveCount(2);
    await page.evaluate(() => Neo.worker.App.setConfigs({id: 'book', width: 360}));
    await expect(book.getByRole('link')).toHaveCount(1);
    expect(await selected(page)).toBe('plate-3');
    await expect(book.getByRole('heading', {name: 'Plate 4'})).toBeVisible();
    await book.getByRole('button', {name: 'Contents'}).click();
    await book.getByRole('button', {name: 'Plate 7'}).click();
    await expect.poll(() => selected(page)).toBe('plate-6');
    await expect(book.getByRole('button', {name: 'Next', exact: true})).toBeDisabled();
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused();
    await book.focus();
    await page.keyboard.press('Home');
    await expect(book.getByRole('heading', {name: 'Illustrated edition'})).toBeVisible();
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0)
});

test('a late pointer release cannot advance a turn started after a host jump', async ({page}) => {
    const book  = await openBook(page, {width: 850, pageId: pages[0].id}),
          stage = book.locator('.neo-book-stage'), rect = await stage.boundingBox(),
          x     = rect.x + rect.width * .9, y = rect.y + rect.height * .76;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - rect.width * .33, y, {steps: 12});
    await expect(book.locator('.neo-book-leaf')).toBeAttached();
    const worker = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));
    await worker.evaluate(() => {
        const reader = Neo.get('book');
        reader.goToPage('plate-4');
        reader.previous()
    });
    await page.mouse.up();
    await expect.poll(() => selected(page)).toBe('plate-2');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0)
});

test.describe('phone input', () => {
    test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 720}});

    test('a touch swipe selects one page while a vertical touch scrolls the reader', async ({page}) => {
        const book = await openBook(page, {width: 370, pageId: pages[0].id});
        await expect(book.locator('.neo-book-single')).toBeVisible();
        await page.evaluate(() => {
            const viewport = document.getElementById('component-test-viewport');
            viewport.style.display = 'block';
            viewport.style.overflowY = 'auto';
            const spacer = document.createElement('div');
            spacer.style.height = '150vh';
            viewport.appendChild(spacer)
        });
        const cdp   = await page.context().newCDPSession(page),
              rect  = await book.locator('.neo-book-stage').boundingBox(),
              x     = rect.x + rect.width * .8, y = rect.y + rect.height * .75,
              touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
                  type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]
              });
        await touch('touchStart', x, y);
        for (let d = 20; d < 220; d += 20) await touch('touchMove', x - d, y);
        await touch('touchEnd');
        await expect.poll(() => selected(page)).toBe('plate-1');
        await touch('touchStart', x, y);
        for (let d = 20; d < 180; d += 20) await touch('touchMove', x, y - d);
        await touch('touchEnd');
        await expect.poll(() => page.locator('#component-test-viewport').evaluate(node => node.scrollTop)).toBeGreaterThan(10);
        expect(await selected(page)).toBe('plate-1')
    })
});

test('changing editions retires a moving page and keeps two embedded readers independent', async ({page}) => {
    const book  = await openBook(page, {width: 860, pageId: pages[0].id}),
          other = await page.evaluate(() => Neo.worker.App.createNeoInstance({
              ntype: 'gallery-book', id: 'other-book', parentId: 'component-test-viewport',
              cover: {title: 'Empty edition'}, pages: [], width: 340
          }));
    expect(other.success).toBe(true);
    await expect(page.locator('#other-book-next')).toBeDisabled();
    await book.getByRole('button', {name: 'Next', exact: true}).click();
    await expect(book.locator('.neo-book-leaf')).toBeAttached();
    await page.evaluate(() => Neo.worker.App.setConfigs({
        id: 'book', pages: [{id: 'solo', title: 'Single plate', href: '#destination'}]
    }));
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    await expect.poll(() => selected(page)).toBe(null);
    await book.getByRole('button', {name: 'Open book'}).click();
    await expect.poll(() => selected(page)).toBe('solo');
    await expect(book.getByRole('link')).toHaveCount(1);
    await book.getByRole('link').click();
    await expect(page).toHaveURL(/#destination$/);
    await expect(page.locator('#other-book').getByRole('heading', {name: 'Empty edition'})).toBeVisible();

    await page.evaluate(pages => Neo.worker.App.setConfigs({
        id: 'book', pageId: 'unknown', pages: Array.from({length: 50}, (_, i) => ({...pages[0], id: String(i)}))
    }), pages);
    await expect(book.getByRole('heading', {name: 'Illustrated edition'})).toBeVisible();
    await book.focus();
    await page.keyboard.press('End');
    await expect.poll(() => selected(page)).toBe('49');
    await expect(book.locator('.neo-book-plate img')).toHaveCount(2)
});

test('supports reactive coverStyle presets, invalid fallback, and mid-turn live binding updates', async ({page}) => {
    const book = await openBook(page, {width: 900, coverStyle: 'unknown-binding'});

    await expect(book).toHaveClass(/neo-book-binding-cloth/);
    await expect(book.locator('.neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);

    for (const style of ['leather', 'quarter', 'swiss', 'jacket', 'cloth']) {
        await page.evaluate(coverStyle => Neo.worker.App.setConfigs({id: 'book', coverStyle}), style);
        await expect(book).toHaveClass(new RegExp(`neo-book-binding-${style}`));
        await expect(book.locator('.neo-book-stage')).toHaveClass(new RegExp(`neo-book-binding-${style}`));
        await expect(book.locator('.neo-book-cover')).toHaveClass(new RegExp(`neo-book-cover--${style}`))
    }

    // Hold a mid-turn cover drag and mutate coverStyle live: leaf repaints without disturbing turn progress or pageId.
    const stage = book.locator('.neo-book-stage'),
          rect  = await stage.boundingBox(),
          x     = rect.x + rect.width * .72,
          y     = rect.y + rect.height * .65;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - rect.width * .18, y, {steps: 10});
    await expect(book.locator('.neo-book-leaf .neo-book-cover')).toHaveClass(/neo-book-cover--cloth/);

    const progressBefore = await stage.evaluate(node => Number(node.style.getPropertyValue('--neo-gallery-book-progress')));
    expect(progressBefore).toBeGreaterThan(.15);

    await page.evaluate(() => Neo.worker.App.setConfigs({id: 'book', coverStyle: 'leather'}));
    await expect(book.locator('.neo-book-leaf .neo-book-cover')).toHaveClass(/neo-book-cover--leather/);
    await expect(stage).toHaveClass(/neo-book-binding-leather/);

    const progressAfter = await stage.evaluate(node => Number(node.style.getPropertyValue('--neo-gallery-book-progress')));
    expect(Math.abs(progressAfter - progressBefore)).toBeLessThan(.05);
    expect(await selected(page)).toBe(null);

    await page.mouse.up();
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);

    // Mutating coverStyle while on an open spread preserves pageId.
    await page.evaluate(() => Neo.worker.App.setConfigs({id: 'book', pageId: 'plate-2'}));
    await expect.poll(() => selected(page)).toBe('plate-2');
    await page.evaluate(() => Neo.worker.App.setConfigs({id: 'book', coverStyle: 'swiss'}));
    await expect(book).toHaveClass(/neo-book-binding-swiss/);
    expect(await selected(page)).toBe('plate-2')
});

test('opens a printed contents spread on a 50-page chaptered edition and runs forward and backward bundled multi-leaf turns with bounded images and duration', async ({page}) => {
    const fiftyPages = Array.from({length: 50}, (_, index) => ({
              alt  : 'Neo logo',
              href : '/examples/component/gallery/?plate=' + index,
              id   : 'plate-' + index,
              image: '/resources/images/logo/neo_logo_primary.svg',
              title: 'Plate ' + (index + 1)
          })),
          chapters   = [
              {id: 'ch-1', pageId: 'plate-0', subtitle: 'Opening plates', title: 'Chapter 1 · Foundations'},
              {id: 'ch-2', pageId: 'plate-9', subtitle: 'Light and dark studies', title: 'Chapter 2 · Colour and material'},
              {id: 'ch-ghost', pageId: 'does-not-exist', title: 'Ghost chapter'},
              {id: 'ch-3', pageId: 'plate-25', subtitle: 'Interactive surfaces', title: 'Chapter 3 · Motion and touch'},
              {id: 'ch-4', pageId: 'plate-49', subtitle: 'Final spread', title: 'Chapter 4 · Closing studies'}
          ],
          book       = await openBook(page, {chapters, cover: {title: 'Release 14.1'}, pages: fiftyPages, width: 920}),
          worker     = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

    await worker.evaluate(() => {
        globalThis.__bookPageLog = [];
        Neo.get('book').on('changePage', ({pageId}) => globalThis.__bookPageLog.push(pageId))
    });

    const pageLog = () => worker.evaluate(() => [...globalThis.__bookPageLog]);

    // Opening a chaptered cover lands on the printed opening contents spread rather than page 1.
    await book.getByRole('button', {name: 'Open book'}).click();
    await expect.poll(() => selected(page)).toBe('contents');
    await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 50');
    await expect(book.locator('.neo-book-frontispiece')).toBeVisible();
    await expect(book.locator('.neo-book-contents-page')).toBeVisible();
    await expect(book.locator('.neo-book-chapter-link')).toHaveCount(4);
    await expect(book.getByText('Ghost chapter')).toHaveCount(0);
    await expect(book.locator('.neo-book-chapter-link').nth(1)).toContainText('Chapter 2 · Colour and material');
    await expect(book.locator('.neo-book-chapter-link').nth(1).locator('.neo-book-chapter-folio')).toHaveText('10');

    // Forward bundled multi-leaf jump to Chapter 2 (page 10, right-hand recto).
    const forwardStart = Date.now();
    await book.locator('.neo-book-chapter-link').nth(1).click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(4);

    // Wait for mid-flight stagger so distinct leaf progress and bounded mounted images are observed live.
    await expect.poll(() => book.locator('.neo-book-bundle-leaf').evaluateAll(nodes =>
        new Set(nodes.map(node => Number(node.style.getPropertyValue('--neo-gallery-book-leaf-progress')).toFixed(2))).size
    )).toBeGreaterThanOrEqual(2);
    const midTurnForwardImages = await book.locator('img').count();
    expect(midTurnForwardImages).toBeLessThanOrEqual(28);

    await expect.poll(() => selected(page)).toBe('plate-9');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(Date.now() - forwardStart).toBeLessThan(2200);
    await expect(book.locator('.neo-book-folio')).toHaveText('9–10 / 50');
    await expect(book.getByRole('heading', {level: 3, name: 'Plate 10'})).toBeVisible();
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused();
    expect(await pageLog()).toEqual(['contents', 'plate-9']);

    // Jump 40 pages ahead to Chapter 4 (page 50) via the Contents drawer: duration and mounted images remain bounded.
    await book.getByRole('button', {name: 'Contents'}).click();
    await expect(book.locator('.neo-book-contents-chapters [aria-current="true"]')).toContainText('Chapter 2 · Colour and material');
    const farStart = Date.now();
    await book.locator('.neo-book-contents-chapters').getByRole('button', {name: /Chapter 4 · Closing studies/}).click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(4);
    const midTurnFarImages = await book.locator('img').count();
    expect(midTurnFarImages).toBeLessThanOrEqual(28);

    await expect.poll(() => selected(page)).toBe('plate-49');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(Date.now() - farStart).toBeLessThan(2200);
    await expect(book.locator('.neo-book-folio')).toHaveText('49–50 / 50');
    expect(await pageLog()).toEqual(['contents', 'plate-9', 'plate-49']);

    // Backward bundled multi-leaf jump from Page 50 back to Opening contents exposes multiple leaves moving in reverse.
    await book.getByRole('button', {name: 'Contents'}).click();
    await book.locator('.neo-book-contents-chapters').getByRole('button', {name: 'Opening contents'}).click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(4);
    await expect.poll(() => book.locator('.neo-book-stage').evaluate(node =>
        Number(node.style.getPropertyValue('--neo-gallery-book-progress'))
    )).toBeLessThan(.9);
    await expect.poll(() => selected(page)).toBe('contents');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 50');
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused();
    expect(await pageLog()).toEqual(['contents', 'plate-9', 'plate-49', 'contents'])
});

test('handles mid-flight redirection without committing superseded chapters, mid-flight resize to one page, native shareable links, keyboard, and reduced motion', async ({page}) => {
    const fiftyPages = Array.from({length: 50}, (_, index) => ({
              alt  : 'Neo logo',
              href : '/examples/component/gallery/?plate=' + index,
              id   : 'plate-' + index,
              image: '/resources/images/logo/neo_logo_primary.svg',
              title: 'Plate ' + (index + 1)
          })),
          chapters   = [
              {id: 'ch-1', pageId: 'plate-0', title: 'Chapter 1 · Foundations'},
              {id: 'ch-2', pageId: 'plate-9', title: 'Chapter 2 · Colour and material'},
              {id: 'ch-4', pageId: 'plate-49', title: 'Chapter 4 · Closing studies'}
          ],
          book       = await openBook(page, {
              chapters,
              cover         : {title: 'Release 14.1'},
              pageId        : 'contents',
              pages         : fiftyPages,
              standaloneHref: '/examples/component/galleryBook/index.html?edition=release-50',
              width         : 920
          }),
          worker     = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

    await worker.evaluate(() => {
        globalThis.__redirectLog = [];
        Neo.get('book').on('changePage', ({pageId}) => globalThis.__redirectLog.push(pageId))
    });

    // Native shareable chapter anchors expose exact deep-link hrefs and leave modified clicks un-prevented.
    const ch2Link = book.locator('.neo-book-contents-page a.neo-book-chapter-link').nth(1);
    await expect(ch2Link).toHaveAttribute('href', '/examples/component/galleryBook/index.html?edition=release-50&page=plate-9');
    await expect(ch2Link).toHaveAttribute('data-neo-worker-click', 'true');

    await page.evaluate(() => {
        window.__modifiedClickAllowed = null;
        document.addEventListener('click', event => {
            if (event.shiftKey) {
                window.__modifiedClickAllowed = !event.defaultPrevented;
                event.preventDefault()
            }
        })
    });
    await ch2Link.click({modifiers: ['Shift']});
    expect(await page.evaluate(() => window.__modifiedClickAllowed)).toBe(true);
    expect(await selected(page)).toBe('contents');

    // Keyboard Enter on chapter link starts a bundled turn; redirecting mid-flight to ch-4 must NEVER commit ch-2.
    await ch2Link.focus();
    await page.keyboard.press('Enter');
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(4);
    await worker.evaluate(() => Neo.get('book').openChapter('ch-4'));

    await expect.poll(() => selected(page)).toBe('plate-49');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await worker.evaluate(() => [...globalThis.__redirectLog])).toEqual(['plate-49']);
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused();

    // Resizing to single-page mid-flight settles cleanly on the exact recto chapter target (page 10).
    await worker.evaluate(() => Neo.get('book').openChapter('ch-2'));
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(4);
    await page.evaluate(() => Neo.worker.App.setConfigs({id: 'book', width: 360}));
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    await expect.poll(() => selected(page)).toBe('plate-9');
    await expect(book.locator('.neo-book-folio')).toHaveText('10 / 50');
    await expect(book.getByRole('heading', {level: 3, name: 'Plate 10'})).toBeVisible();

    // Escape closes the Contents drawer and retains focus on the Contents button.
    await book.getByRole('button', {name: 'Contents'}).click();
    await expect(book.locator('.neo-book-contents')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(book.locator('.neo-book-contents')).toBeHidden();
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused();

    // Reduced motion settles distant chapter jumps immediately with zero moving leaves and retains focus.
    await page.emulateMedia({reducedMotion: 'reduce'});
    await worker.evaluate(() => {
        Neo.config.prefersReducedMotion = true
    });
    await book.getByRole('button', {name: 'Contents'}).click();
    await book.locator('.neo-book-contents-chapters').getByRole('link', {name: 'Opening contents'}).click();
    await expect.poll(() => selected(page)).toBe('contents');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 50');
    await expect(book.getByRole('button', {name: 'Contents'})).toBeFocused()
});

test('groups rapid Next and Previous button presses into one bundled turn, clamps at ends, and lets chapter/host jumps supersede a burst', async ({page}) => {
    const twentyPages = Array.from({length: 20}, (_, index) => ({
              alt  : 'Neo logo',
              href : '/examples/component/gallery/?plate=' + index,
              id   : 'plate-' + index,
              image: '/resources/images/logo/neo_logo_primary.svg',
              title: 'Plate ' + (index + 1)
          })),
          chapters    = [
              {id: 'ch-1', pageId: 'plate-0', title: 'Chapter 1'},
              {id: 'ch-3', pageId: 'plate-14', title: 'Chapter 3'}
          ],
          book        = await openBook(page, {chapters, pageId: 'plate-4', pages: twentyPages, width: 920}),
          worker      = page.workers().find(worker => worker.url().includes('/worker/App.mjs')),
          nextBtn     = book.getByRole('button', {name: 'Next', exact: true}),
          prevBtn     = book.getByRole('button', {name: 'Previous', exact: true});

    await worker.evaluate(() => {
        globalThis.__burstLog = [];
        Neo.get('book').on('changePage', ({pageId}) => globalThis.__burstLog.push(pageId))
    });

    const burstLog = () => worker.evaluate(() => [...globalThis.__burstLog]);

    // Single press still turns one spread (plate-4 -> plate-6).
    await nextBtn.click();
    await expect.poll(() => selected(page)).toBe('plate-6');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6']);

    // Three rapid mouse Next presses from plate-6 advance three desktop spreads (6 -> 8 -> 10 -> 12) in one bundled turn.
    await nextBtn.click();
    await expect(book.locator('.neo-book-leaf')).toHaveCount(1);
    await nextBtn.click();
    await nextBtn.click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(3);
    await expect.poll(() => selected(page)).toBe('plate-12');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6', 'plate-12']);

    // Three rapid keyboard Previous presses from plate-12 return three desktop spreads (12 -> 10 -> 8 -> 6).
    await prevBtn.focus();
    await page.keyboard.press('Enter');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(3);
    await expect.poll(() => selected(page)).toBe('plate-6');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6', 'plate-12', 'plate-6']);

    // Chapter jump during an active burst supersedes the burst and never commits an obsolete spread.
    await nextBtn.click();
    await nextBtn.click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(2);
    await worker.evaluate(() => Neo.get('book').openChapter('ch-3'));
    await expect.poll(() => selected(page)).toBe('plate-14');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6', 'plate-12', 'plate-6', 'plate-14']);

    // Host jump during an active burst supersedes the burst without stale commits.
    await prevBtn.click();
    await prevBtn.click();
    await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(2);
    await worker.evaluate(() => Neo.get('book').goToPage('plate-16'));
    await expect.poll(() => selected(page)).toBe('plate-16');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6', 'plate-12', 'plate-6', 'plate-14', 'plate-16']);

    // Extra activations at the final spread clamp cleanly (plate-16 -> plate-18, extra presses stay at plate-18).
    await nextBtn.click();
    await nextBtn.click();
    await nextBtn.click();
    await expect.poll(() => selected(page)).toBe('plate-18');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
    expect(await burstLog()).toEqual(['plate-6', 'plate-12', 'plate-6', 'plate-14', 'plate-16', 'plate-18']);

    // Reduced motion advances three spreads directly without mounting animated leaves.
    await page.emulateMedia({reducedMotion: 'reduce'});
    await worker.evaluate(() => {
        Neo.config.prefersReducedMotion = true
    });
    await prevBtn.click();
    await prevBtn.click();
    await prevBtn.click();
    await expect.poll(() => selected(page)).toBe('plate-12');
    await expect(book.locator('.neo-book-leaf')).toHaveCount(0)
});

test.describe('phone rapid button bursts', () => {
    test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 720}});

    test('three rapid Next taps advance three compact pages in one bundled turn', async ({page}) => {
        const book    = await openBook(page, {pageId: 'plate-0', width: 370}),
              worker  = page.workers().find(worker => worker.url().includes('/worker/App.mjs')),
              nextBtn = book.getByRole('button', {name: 'Next', exact: true});

        await worker.evaluate(() => {
            globalThis.__touchBurstLog = [];
            Neo.get('book').on('changePage', ({pageId}) => globalThis.__touchBurstLog.push(pageId))
        });

        await nextBtn.tap();
        await nextBtn.tap();
        await nextBtn.tap();
        await expect(book.locator('.neo-book-bundle-leaf')).toHaveCount(3);
        await expect.poll(() => selected(page)).toBe('plate-3');
        await expect(book.locator('.neo-book-leaf')).toHaveCount(0);
        expect(await worker.evaluate(() => [...globalThis.__touchBurstLog])).toEqual(['plate-3'])
    })
});
