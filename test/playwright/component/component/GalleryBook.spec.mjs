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
