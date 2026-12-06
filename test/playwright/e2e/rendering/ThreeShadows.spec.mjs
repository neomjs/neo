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
    await expect(page.getByText('64 bronze blocks')).toBeVisible()
    await expect.poll(async () => bronzePixels(await canvas.screenshot())).toBeGreaterThan(3000)
    await first.focus()
    await page.keyboard.press('Space')
    await expect(page.getByText('62 bronze blocks')).toBeVisible()
    await expect(page.getByRole('status')).toContainText('1 requested square cannot cast')
    await page.getByRole('button', {name: 'Sight and edit top'}).click()
    await expect(page.locator('.ts-stencil .ts-missing')).toHaveCount(1)
    const link = await page.getByRole('link', {name: /open a shareable link/i}).getAttribute('href')
    await page.goto(link)
    await expect(page.getByText('62 bronze blocks')).toBeVisible()
    const file = page.waitForEvent('download')
    await page.getByRole('link', {name: /Download OBJ/}).click()
    const obj = await file
    expect(obj.suggestedFilename()).toBe('three-shadows.obj')
    const mesh = await readFile(await obj.path(), 'utf8')
    expect(mesh.match(/^f /gm)?.length).toBeGreaterThan(6)
    expect(mesh.match(/^f /gm)?.length).not.toBe(264)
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
    expect(printedBlocks).toBe(62)
    await page.getByRole('button', {name: 'Clear stencil'}).click()
    await expect(page.getByText('0 bronze blocks')).toBeVisible()
    await expect(page.locator('a[download]')).not.toHaveAttribute('href', /.+/)
    await page.getByRole('button', {name: 'Undo', exact: true}).click()
    await expect(page.getByText('62 bronze blocks')).toBeVisible()
    await page.getByRole('button', {name: 'Reset', exact: true}).click()
    await expect(page.getByText('64 bronze blocks')).toBeVisible()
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
