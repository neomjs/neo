import {expect, test} from '../../fixtures.mjs';

const EMPTY_URL    = '/test/playwright/component/apps/empty-viewport/index.html',
      MONACO_URL   = '/test/playwright/component/apps/monaco-editor/index.html',
      COVER_SRC    = '/resources/gallery-books/preview-01/images/cover.jpg',
      PRE_EXISTING = {
          height       : '420px',
          left         : '16px',
          outlineOffset: '4px',
          overflow     : 'clip',
          position     : 'relative',
          top          : '12px',
          width        : '760px',
          zIndex       : '5'
      },
      CLEARED_MANAGED = {
          height       : '',
          left         : '',
          outlineOffset: '4px',
          overflow     : '',
          position     : '',
          top          : '',
          width        : '',
          zIndex       : ''
      },
      BOOK_PAGES      = [
          {id: 'plate-1', title: 'Plate I',  image: COVER_SRC, alt: 'Plate I'},
          {id: 'plate-2', title: 'Plate II', image: COVER_SRC, alt: 'Plate II'}
      ],
      BOOK_FRAGMENT   = [
          '<!-- neo-gallery-book: preview-01 -->',
          '',
          `[![Theme studies](${COVER_SRC})](https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01#spread)`
      ].join('\n');

async function readManagedInlineStyles(locator) {
    return locator.evaluate(el => ({
        height       : el.style.height,
        left         : el.style.left,
        outlineOffset: el.style.outlineOffset,
        overflow     : el.style.overflow,
        position     : el.style.position,
        top          : el.style.top,
        width        : el.style.width,
        zIndex       : el.style.zIndex
    }))
}

test.describe('Neo.mixin.ViewportFullscreen', () => {
    test('smoothly expands and collapses GalleryBook in normal motion and clears transient inline styles', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const created = await page.evaluate(value => Neo.worker.App.createNeoInstance({
            importPath: '../component/Markdown.mjs',
            ntype     : 'markdown',
            id        : 'article',
            parentId  : 'component-test-viewport',
            style     : {margin: '48px auto', width: '860px'},
            value
        }), BOOK_FRAGMENT);

        expect(created.success, JSON.stringify(created)).toBe(true);

        const book = page.locator('#article .neo-gallery-book');
        await book.waitFor();
        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');

        const beforeRect = await book.boundingBox();
        expect(beforeRect.width).toBeGreaterThan(700);
        expect(beforeRect.width).toBeLessThan(900);
        expect(beforeRect.x).toBeGreaterThan(100);
        expect(beforeRect.y).toBeGreaterThan(20);

        await book.getByRole('button', {name: 'Fullscreen', exact: true}).click();

        await expect(book).toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).toHaveAttribute('data-neo-fullscreen-motion', 'true');

        const motionCss = await book.evaluate(el => {
            const style = getComputedStyle(el);
            return {duration: style.transitionDuration, property: style.transitionProperty}
        });
        expect(motionCss.duration).toContain('0.3s');
        expect(motionCss.property).toContain('width');
        expect(motionCss.property).toContain('height');

        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).toHaveCSS('position', 'fixed');
        await expect(book.getByRole('button', {name: 'Exit fullscreen'})).toBeFocused();
        await expect(book.locator('.neo-focus-trap[tabindex="0"]')).toHaveCount(2);

        const expandedRect = await book.boundingBox();
        expect(expandedRect.x).toBeLessThanOrEqual(1);
        expect(expandedRect.y).toBeLessThanOrEqual(1);
        expect(expandedRect.width).toBeCloseTo(1280, 0);
        expect(expandedRect.height).toBeCloseTo(800, 0);

        // Once settled, GalleryBook CSS owns steady-state fixed layout rather than lingering inline geometry.
        const settledFullscreenInline = await book.evaluate(el => ({
            left    : el.style.left,
            position: el.style.position,
            top     : el.style.top
        }));
        expect(settledFullscreenInline).toEqual({left: '', position: '', top: ''});

        await book.getByRole('button', {name: 'Exit fullscreen'}).click();
        await expect(book).toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).not.toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).not.toHaveCSS('position', 'fixed');
        await expect(book.getByRole('button', {name: 'Fullscreen', exact: true})).toBeFocused();
        await expect(book.locator('.neo-focus-trap[tabindex="0"]')).toHaveCount(0);

        const afterRect = await book.boundingBox();
        expect(Math.abs(afterRect.x - beforeRect.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.y - beforeRect.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.width - beforeRect.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.height - beforeRect.height)).toBeLessThanOrEqual(2);
        expect(errors).toEqual([])
    });

    test('reverses cleanly when Escape interrupts an in-flight GalleryBook fullscreen expand', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        await page.evaluate(value => Neo.worker.App.createNeoInstance({
            importPath: '../component/Markdown.mjs',
            ntype     : 'markdown',
            id        : 'article',
            parentId  : 'component-test-viewport',
            value
        }), BOOK_FRAGMENT);

        const book = page.locator('#article .neo-gallery-book');
        await book.waitFor();
        await book.getByRole('button', {name: 'Open book'}).click();

        const beforeRect = await book.boundingBox();

        await book.getByRole('button', {name: 'Fullscreen', exact: true}).click();
        await expect(book).toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await page.keyboard.press('Escape');

        await expect(book).not.toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).not.toHaveCSS('position', 'fixed');
        await expect(book.getByRole('button', {name: 'Fullscreen', exact: true})).toBeFocused();
        await expect(book.locator('.neo-focus-trap[tabindex="0"]')).toHaveCount(0);

        const afterRect = await book.boundingBox();
        expect(Math.abs(afterRect.x - beforeRect.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.y - beforeRect.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.width - beforeRect.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(afterRect.height - beforeRect.height)).toBeLessThanOrEqual(2);
        expect(errors).toEqual([])
    });

    test('transitions LivePreview fullscreen via ViewportFullscreen and restores configured inline dimensions', async ({page, neo}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.goto(MONACO_URL);
        await expect(page.locator('#monaco-test-editor .monaco-editor')).toBeVisible();
        await neo.destroyComponent('monaco-test-editor');

        const created = await neo.createComponent({
            importPath: '../component/Markdown.mjs',
            ntype     : 'markdown',
            id        : 'live-preview-fullscreen-article',
            parentId  : 'monaco-test-viewport',
            style     : {margin: '40px auto', width: '800px'},
            value     : [
                '# Demo',
                '',
                '```mermaid live-preview',
                'flowchart TD',
                ' A[Start] --> B[End]',
                '```'
            ].join('\n')
        });
        expect(created.success, JSON.stringify(created)).toBe(true);

        try {
            const live   = page.locator('#live-preview-fullscreen-article .neo-code-live-preview'),
                  button = live.getByRole('button', {name: 'Toggle fullscreen preview'});

            await expect(button).toBeVisible();
            const beforeRect = await live.boundingBox();
            expect(beforeRect.width).toBeGreaterThan(200);
            expect(beforeRect.width).toBeLessThan(1280);
            expect(beforeRect.height).toBeCloseTo(400, 0);

            await button.click();
            await expect(live).toHaveAttribute('data-neo-fullscreen-motion', 'true');
            await expect(live).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
            await expect(live).toHaveCSS('position', 'fixed');

            const expandedRect = await live.boundingBox();
            expect(expandedRect.width).toBeCloseTo(1280, 0);
            expect(expandedRect.height).toBeCloseTo(800, 0);

            await button.click();
            await expect(live).toHaveAttribute('data-neo-fullscreen-motion', 'true');
            await expect(live).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
            await expect(live).not.toHaveCSS('position', 'fixed');

            const restored = await live.evaluate(el => ({
                height  : el.style.height,
                left    : el.style.left,
                position: el.style.position,
                top     : el.style.top,
                width   : el.style.width
            }));
            expect(restored).toEqual({height: '', left: '', position: '', top: '', width: ''});
            const afterRect = await live.boundingBox();
            expect(Math.abs(afterRect.width - beforeRect.width)).toBeLessThanOrEqual(2);
            expect(Math.abs(afterRect.height - beforeRect.height)).toBeLessThanOrEqual(2);
            expect(errors).toEqual([])
        } finally {
            await neo.destroyComponent('live-preview-fullscreen-article')
        }
    });

    test('toggles LivePreview fullscreen immediately under prefers-reduced-motion', async ({page, neo}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(MONACO_URL);
        await expect(page.locator('#monaco-test-editor .monaco-editor')).toBeVisible();
        await neo.destroyComponent('monaco-test-editor');

        const created = await neo.createComponent({
            importPath: '../code/LivePreview.mjs',
            ntype     : 'live-preview',
            id        : 'live-preview-reduced-test',
            parentId  : 'monaco-test-viewport',
            language  : 'mermaid',
            value     : 'flowchart TD\n A[Start] --> B[End]',
            height    : 500,
            width     : 800
        });
        expect(created.success, JSON.stringify(created)).toBe(true);

        try {
            const live   = page.locator('#live-preview-reduced-test'),
                  button = live.getByRole('button', {name: 'Toggle fullscreen preview'});

            await expect(button).toBeVisible();
            await button.click();
            await expect(live).toHaveCSS('position', 'fixed');
            await expect(live).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');

            await button.click();
            await expect(live).not.toHaveCSS('position', 'fixed');
            const restored = await live.evaluate(el => ({
                height  : el.style.height,
                position: el.style.position,
                width   : el.style.width
            }));
            expect(restored).toEqual({height: '500px', position: '', width: '800px'});
            expect(errors).toEqual([])
        } finally {
            await neo.destroyComponent('live-preview-reduced-test')
        }
    });

    test('preserves all seven pre-existing inline style keys across GalleryBook reduced-motion fullscreen toggle', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const created = await page.evaluate(({pages, style}) => Neo.worker.App.createNeoInstance({
            importPath      : '../component/GalleryBook.mjs',
            ntype           : 'gallery-book',
            id              : 'book-reduced-inline',
            parentId        : 'component-test-viewport',
            cover           : {title: 'Reduced motion book', image: pages[0].image, alt: 'Cover'},
            enableFullscreen: true,
            pages,
            style
        }), {pages: BOOK_PAGES, style: PRE_EXISTING});

        expect(created.success, JSON.stringify(created)).toBe(true);

        const book = page.locator('#book-reduced-inline');
        await book.waitFor();
        expect(await readManagedInlineStyles(book)).toEqual(PRE_EXISTING);

        await book.getByRole('button', {name: 'Fullscreen', exact: true}).click();
        await expect(book).toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).toHaveCSS('position', 'fixed');
        await expect(book).toHaveCSS('z-index', '103');
        expect(await readManagedInlineStyles(book)).toEqual(CLEARED_MANAGED);

        const expandedRect = await book.boundingBox();
        expect(expandedRect.x).toBeLessThanOrEqual(1);
        expect(expandedRect.y).toBeLessThanOrEqual(1);
        expect(expandedRect.width).toBeCloseTo(1280, 0);
        expect(expandedRect.height).toBeCloseTo(800, 0);

        await book.getByRole('button', {name: 'Exit fullscreen'}).click();
        await expect(book).not.toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).toHaveCSS('position', 'relative');
        expect(await readManagedInlineStyles(book)).toEqual(PRE_EXISTING);
        expect(errors).toEqual([])
    });

    test('applies fullscreen on mount and restores all seven inline style keys when GalleryBook starts with fullscreen: true', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const created = await page.evaluate(({pages, style}) => Neo.worker.App.createNeoInstance({
            importPath      : '../component/GalleryBook.mjs',
            ntype           : 'gallery-book',
            id              : 'book-initial-fullscreen',
            parentId        : 'component-test-viewport',
            cover           : {title: 'Initial fullscreen book', image: pages[0].image, alt: 'Cover'},
            enableFullscreen: true,
            fullscreen      : true,
            pages,
            style
        }), {pages: BOOK_PAGES, style: PRE_EXISTING});

        expect(created.success, JSON.stringify(created)).toBe(true);

        const book = page.locator('#book-initial-fullscreen');
        await book.waitFor();
        await expect(book).toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).toHaveCSS('position', 'fixed');
        await expect(book).toHaveCSS('z-index', '103');
        await expect(book.getByRole('button', {name: 'Exit fullscreen'})).toBeFocused();
        expect(await readManagedInlineStyles(book)).toEqual(CLEARED_MANAGED);

        const expandedRect = await book.boundingBox();
        expect(expandedRect.x).toBeLessThanOrEqual(1);
        expect(expandedRect.y).toBeLessThanOrEqual(1);
        expect(expandedRect.width).toBeCloseTo(1280, 0);
        expect(expandedRect.height).toBeCloseTo(800, 0);

        await book.getByRole('button', {name: 'Exit fullscreen'}).click();
        await expect(book).not.toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).toHaveCSS('position', 'relative');
        expect(await readManagedInlineStyles(book)).toEqual(PRE_EXISTING);
        expect(errors).toEqual([])
    });

    test('preserves all seven pre-existing inline style keys across normal-motion GalleryBook expand and collapse', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(String(err)));
        await page.setViewportSize({width: 1280, height: 800});
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const created = await page.evaluate(({pages, style}) => Neo.worker.App.createNeoInstance({
            importPath      : '../component/GalleryBook.mjs',
            ntype           : 'gallery-book',
            id              : 'book-animated-inline',
            parentId        : 'component-test-viewport',
            cover           : {title: 'Animated inline-styled book', image: pages[0].image, alt: 'Cover'},
            enableFullscreen: true,
            pages,
            style
        }), {pages: BOOK_PAGES, style: PRE_EXISTING});

        expect(created.success, JSON.stringify(created)).toBe(true);

        const book = page.locator('#book-animated-inline');
        await book.waitFor();
        expect(await readManagedInlineStyles(book)).toEqual(PRE_EXISTING);

        await book.getByRole('button', {name: 'Fullscreen', exact: true}).click();
        await expect(book).toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).toHaveCSS('position', 'fixed');
        expect(await readManagedInlineStyles(book)).toEqual(CLEARED_MANAGED);

        const expandedRect = await book.boundingBox();
        expect(expandedRect.width).toBeCloseTo(1280, 0);
        expect(expandedRect.height).toBeCloseTo(800, 0);

        await book.getByRole('button', {name: 'Exit fullscreen'}).click();
        await expect(book).toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).not.toHaveAttribute('data-book-fullscreen', 'true');
        await expect(book).not.toHaveAttribute('data-neo-fullscreen-motion', 'true');
        await expect(book).toHaveCSS('position', 'relative');
        expect(await readManagedInlineStyles(book)).toEqual(PRE_EXISTING);
        expect(errors).toEqual([])
    })
});
