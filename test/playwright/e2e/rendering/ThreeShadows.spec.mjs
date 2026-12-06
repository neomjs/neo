import {readFile}     from 'node:fs/promises'
import {expect, test} from '../../fixtures.mjs'
import {decodePng}    from '../utils/pngPixels.mjs'

const route = '/examples/worker/threeShadows/index.html'

/** @summary Counts warm bronze pixels in the compositor output, where a transferred worker canvas can be read. */
function bronzePixels(buffer) {
    const {channels, pixels} = decodePng(buffer)
    let   count              = 0
    for (let i = 0; i < pixels.length; i += channels) {
        if (pixels[i] > 105 && pixels[i] - pixels[i + 1] > 18 && pixels[i + 1] - pixels[i + 2] > 12) count++
    }
    return count
}

test('a visitor carves, sees the missing cast, reopens the edition and downloads both real artifacts', async ({
    page
}) => {
    await page.emulateMedia({reducedMotion: 'reduce'})
    await page.goto(route + '?theme=neo-theme-emmy-dark')
    const canvas = page.locator('.ts-canvas'),
        first    = page.getByRole('button', {name: 'Front, row 1, column 2', exact: true})
    await expect(page.getByText('92 bronze blocks')).toBeVisible()
    await expect.poll(async () => bronzePixels(await canvas.screenshot())).toBeGreaterThan(3000)
    await first.focus()
    await page.keyboard.press('Space')
    await expect(page.getByText('88 bronze blocks')).toBeVisible()
    await expect(first).toBeFocused()
    await expect(page.getByRole('status')).toContainText('4 requested squares cannot cast')
    await page.getByRole('button', {name: 'Sight and edit top'}).click()
    await expect(page.locator('.ts-stencil .ts-missing')).toHaveCount(2)
    const link = await page.getByRole('link', {name: /open a shareable link/i}).getAttribute('href')
    await page.goto(link)
    await expect(page.getByText('88 bronze blocks')).toBeVisible()
    const file = page.waitForEvent('download')
    await page.getByRole('link', {name: /Download OBJ/}).click()
    const obj = await file
    expect(obj.suggestedFilename()).toBe('three-shadows.obj')
    const mesh = await readFile(await obj.path(), 'utf8')
    expect(mesh.match(/^f /gm)?.length).toBeGreaterThan(6)
    expect(mesh.match(/^f /gm)?.length).not.toBe(288)
    const print = page.waitForEvent('download')
    await page.getByRole('button', {name: 'Save study print'}).click()
    const sheet = await print
    expect(sheet.suggestedFilename()).toBe('three-shadows-study.png')
    const picture = decodePng(await readFile(await sheet.path()))
    expect([picture.width, picture.height]).toEqual([1600, 1200])
    const inkAt = (x, y) => {
        const index = (y * picture.width + x) * picture.channels
        return picture.pixels[index] === 41 && picture.pixels[index + 1] === 57 && picture.pixels[index + 2] === 54
    }
    // The exported front print lost precisely the edited square. Count the printed horizontal sections independently.
    expect(inkAt(1142, 196)).toBe(true)
    expect(inkAt(1166, 196)).toBe(false)
    let printedBlocks = 0
    for (let layer = 0; layer < 7; layer++) {
        for (let z = 0; z < 7; z++) {
            for (let x = 0; x < 7; x++) {
                if (inkAt(88 + layer * 215 + x * 22, 921 + z * 22)) printedBlocks++
            }
        }
    }
    expect(printedBlocks).toBe(88)
    await page.getByRole('button', {name: 'Clear stencil'}).click()
    await expect(page.getByText('0 bronze blocks')).toBeVisible()
    await expect(page.locator('a[download]')).not.toHaveAttribute('href', /.+/)
    await page.getByRole('button', {name: 'Undo', exact: true}).click()
    await expect(page.getByText('88 bronze blocks')).toBeVisible()
    await page.getByRole('button', {name: 'Reset', exact: true}).click()
    await expect(page.getByText('92 bronze blocks')).toBeVisible()
})

test('free orbit moves the painted sculpture, a named view restores it, and phone controls stay reachable', async ({
    page
}) => {
    await page.emulateMedia({reducedMotion: 'reduce'})
    await page.goto(route + '?theme=neo-theme-emmy-light')
    await page.getByRole('button', {name: 'Sight and edit right'}).click()
    const canvas = page.locator('.ts-canvas')
    await expect(page.locator('.ts-caption')).toContainText('Right elevation')
    await expect.poll(async () => bronzePixels(await canvas.screenshot())).toBeGreaterThan(3000)
    const before = await canvas.screenshot(),
        box      = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, {steps: 9})
    await page.mouse.up()
    await expect(page.locator('.ts-caption')).toContainText('Studio view')
    await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false)
    await page.setViewportSize({width: 390, height: 844})
    await expect(page.locator('.ts-stencil button')).toHaveCount(49)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await page.getByRole('button', {name: 'Sight and edit front'}).click()
    await expect(page.getByRole('heading', {name: 'Front stencil'})).toBeVisible()
})

test('a shared shadow hunt can be missed, solved from the keyboard, sounded and restarted', async ({page}) => {
    await page.goto(route + '?play=1')
    const hunt = page.locator('.ts-hunt'),
        action = (name) => hunt.getByRole('button', {name, exact: true})
    await expect(hunt.getByRole('heading', {name: 'Shadow hunt'})).toBeVisible()
    await expect(page.getByRole('button', {name: 'Sight and edit front'})).toBeHidden()
    await action('Lock shadow').click()
    await expect(hunt.getByRole('status')).toContainText('misses')
    await action('Sound off').click()
    await expect(action('Sound on')).toHaveAttribute('aria-pressed', 'true')
    const turn = async (name, count) => {
        await action(name).focus()
        for (let i = 0; i < count; i++) await page.keyboard.press('Space')
    }
    await turn('Turn left', 2)
    await turn('Tilt down', 2)
    await expect(hunt).toContainText('100% fit')
    await expect(action('Tilt down')).toBeFocused()
    await action('Lock shadow').click()
    await expect(hunt).toContainText('Exposure 2 of 3')
    await turn('Turn right', 6)
    await expect(hunt).toContainText('100% fit')
    await expect(action('Turn right')).toBeFocused()
    await action('Lock shadow').click()
    await expect(hunt).toContainText('Exposure 3 of 3')
    await turn('Turn left', 6)
    await turn('Tilt up', 6)
    await expect(hunt).toContainText('100% fit')
    await expect(action('Tilt up')).toBeFocused()
    await action('Lock shadow').click()
    await expect(hunt.getByRole('status')).toHaveText('All three exposures locked.')
    await expect(action('Sound on')).toHaveAttribute('aria-pressed','true')
    await expect(hunt.getByRole('link', {name: /Share this challenge/})).toHaveAttribute('href', /play=1/)
    await action('Play again').click()
    await expect(hunt).toContainText('Exposure 1 of 3')
    await action('Return to studio').click()
    await expect(page.getByRole('button', {name: 'Play shadow hunt'})).toBeVisible()
    await expect(page.locator('[data-shadow-audio]')).toHaveCount(0)
})

test('a live canvas edit updates the sight, the stencil, and the same inks as the optical bench', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.goto(route + '?theme=neo-theme-emmy-dark');

    let canvas = page.locator('.ts-canvas'),
        proof  = page.locator('.ts-target'),
        hunt   = page.getByRole('button', {name: 'Play shadow hunt', exact: true}),
        id, worker, before, previousInks, colors;

    await expect(canvas).toHaveAttribute('data-drawn', 'true');
    id = await canvas.getAttribute('id');
    worker = page.workers().find(entry => entry.url().includes('/worker/App'));
    before = await canvas.screenshot();
    // Use the same public config setter as a Neural Link property write.
    await worker.evaluate(key => Neo.getComponent(key).set({axis: 2}), id);
    await expect(page.locator('.ts-caption')).toContainText('Top elevation');
    await expect(page.getByRole('heading', {name: 'Top stencil'})).toBeVisible();
    await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);

    for (let scheme of ['dark', 'light']) {
        if (scheme === 'light') {
            await page.getByRole('button', {name: 'Return to studio'}).click();
            await page.locator('.ts-head .neo-button').click();
        }
        await expect.poll(async () => {
            colors = await page.locator('.ts-stencil').evaluate(el =>
                ['.ts-ink', '.ts-paper'].map(selector => getComputedStyle(el.querySelector(selector)).backgroundColor)
            );
            return colors.join();
        }).not.toBe(previousInks);
        previousInks = colors.join();
        await hunt.click();
        await expect.poll(async () => {
            let src = await proof.getAttribute('src');
            return src && colors.every(color => decodeURIComponent(src).includes('fill="' + color + '"'));
        }).toBe(true);
    }
});
