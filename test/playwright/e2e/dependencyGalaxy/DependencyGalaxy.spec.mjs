import {test, expect} from '../../fixtures.mjs';

const PAGE = '/examples/worker/dependencyGalaxy/index.html';

test.describe('Dependency Galaxy', () => {
    test.use({viewport: {width: 1440, height: 900}});

    test('loads a local lockfile without network requests', async ({page}) => {
        await page.goto(PAGE);

        await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

        // wall-clock-under-test: Allow initial background requests to settle before recording.
        await page.waitForTimeout(1000);

        const requests = [];

        page.context().on('request', request => requests.push(request.url()));

        await page.locator('input[type=file]').setInputFiles(
            'test/playwright/unit/examples/dependencyGalaxy/fixtures/duplicates-v3.json'
        );

        await expect(page.getByText('4 packages · 6 dependencies')).toBeVisible();

        // wall-clock-under-test: Observe whether local lockfile processing triggers delayed requests.
        await page.waitForTimeout(1000);

        expect(requests).toEqual([])
    });

    test('moves the galaxy into a second window and back', async ({page, context}) => {
        await page.goto(PAGE);

        await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

        const tab = page.locator('.neo-tab-header-button', {hasText: 'Galaxy'});

        await tab.click();

        const popOut = page.locator(
            '.neo-toolbar-action:has(.fa-window-restore)'
        ).filter({visible: true});

        await expect(popOut).toHaveCount(1);

        const [vessel] = await Promise.all([
            context.waitForEvent('page'),
            popOut.click()
        ]);

        await vessel.waitForURL(/[?&]tearout=galaxy\b/);

        await expect(vessel.locator('.tear-out-target')).toHaveCount(1);
        await expect(vessel.locator('canvas').first()).toBeVisible();
        await expect(tab).toHaveCount(0);

        // Sample the composited WebGL output in window two. The renderer dims
        // off-path nodes while keeping the selected dependency path bright.
        const canvas             = vessel.locator('canvas').first();
        const brightVioletPixels = async () => vessel.evaluate(async png => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + png;
            await image.decode();

            const surface = document.createElement('canvas');
            surface.width = image.width;
            surface.height = image.height;

            const ctx = surface.getContext('2d');
            ctx.drawImage(image, 0, 0);
            const {data} = ctx.getImageData(0, 0, image.width, image.height);
            let   count  = 0;

            for (let i = 0; i < data.length; i += 4) {
                if (data[i + 2] > 150 && data[i + 2] - data[i + 1] > 70) {
                    count++
                }
            }

            return count
        }, (await canvas.screenshot()).toString('base64'));

        await expect.poll(brightVioletPixels).toBeGreaterThan(100);
        const initial = await brightVioletPixels();

        await page.getByRole('gridcell', {
            name : '@colordx/core',
            exact: true
        }).first().click();

        await expect.poll(brightVioletPixels).toBeLessThan(initial / 2);

        await page.getByRole('tab', {
            name: 'Dependency paths'
        }).click();

        await expect(page.getByText(/→.*@colordx\/core/)).toBeVisible();

        // The detached scene must retain bright path nodes, not go blank.
        const focused = await brightVioletPixels();
        expect(focused).toBeGreaterThan(0);
        expect(focused).toBeLessThan(initial / 2);

        await vessel.close({runBeforeUnload: true});

        await expect(tab).toBeVisible()
    })
});

test.describe('Dependency Galaxy mobile', () => {
    test.use({viewport: {width: 390, height: 844}});

    test('supports local lockfile exploration on mobile', async ({page}, testInfo) => {
        await page.goto(PAGE);

        await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

        await expect(page.locator('.dependency-galaxy-legend')).toBeVisible();

        await page.locator('input[type=file]').setInputFiles(
            'test/playwright/unit/examples/dependencyGalaxy/fixtures/duplicates-v3.json'
        );

        await expect(page.getByText('4 packages · 6 dependencies')).toBeVisible();

        expect(await page.evaluate(() =>
            document.documentElement.scrollWidth
        )).toBeLessThanOrEqual(390);

        await page.screenshot({
            path: testInfo.outputPath('dependency-galaxy-mobile.png')
        })
    })
});

test('renders 3000 packages within two seconds without long tasks', async ({page}, testInfo) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(PAGE);

    await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

    await page.locator('.neo-tab-header-button', {hasText: 'Galaxy'}).click();

    const graph = page.locator('canvas[data-drawn="true"], [data-drawn="true"] canvas');

    await expect(graph.first()).toBeVisible();

    const packages = {
        '': {name: 'benchmark', version: '1.0.0', dependencies: {}}
    };

    for (let i = 0; i < 3000; i++) {
        const name = `benchmark-package-${i}`;
        packages[''].dependencies[name] = '1.0.0';
        packages[`node_modules/${name}`] = {version: '1.0.0'}
    }

    const buffer = Buffer.from(JSON.stringify({
        name           : 'benchmark',
        version        : '1.0.0',
        lockfileVersion: 3,
        packages
    }));

    await page.evaluate(() => {
        window.renderTransitions = [];
        window.renderObserver = new MutationObserver(records => {
            for (const record of records) {
                window.renderTransitions.push({
                    oldValue: record.oldValue,
                    value   : record.target.getAttribute('data-drawn')
                })
            }
        });
        window.renderObserver.observe(document.body, {
            subtree          : true,
            attributes       : true,
            attributeOldValue: true,
            attributeFilter  : ['data-drawn']
        });

        window.longTasks = [];
        window.longTaskObserver = new PerformanceObserver(list => {
            window.longTasks.push(...list.getEntries().map(entry => entry.duration))
        });
        window.longTaskObserver.observe({type: 'longtask'})
    });

    const start = performance.now();

    await page.locator('input[type=file]').setInputFiles({
        name    : 'package-lock.json',
        mimeType: 'application/json',
        buffer
    });

    await expect(page.getByText('3000 packages · 3000 dependencies')).toBeVisible();

    await expect(graph.first()).toBeVisible();

    await page.waitForFunction(() =>
        window.renderTransitions.some(entry => entry.oldValue === 'true') &&
        window.renderTransitions.some(entry => entry.oldValue === null && entry.value === 'true')
    );

    const elapsed = performance.now() - start;

    await page.evaluate(() => window.renderObserver.disconnect());

    const longTasks = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.longTasks.push(...window.longTaskObserver.takeRecords().map(entry => entry.duration));
        window.longTaskObserver.disconnect();
        return window.longTasks
    });

    console.log(`3000-package render: ${elapsed.toFixed(2)}ms`);
    console.log('Main-thread long tasks:', longTasks);

    expect(elapsed).toBeLessThanOrEqual(2000);
    expect(longTasks.filter(duration => duration > 50)).toEqual([]);

    await page.screenshot({
        path: testInfo.outputPath('dependency-galaxy-desktop.png')
    })
});
