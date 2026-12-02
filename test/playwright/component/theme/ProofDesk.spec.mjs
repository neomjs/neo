import {expect, test} from '@playwright/test';

const deskPath = '/examples/theme/proofDesk/index.html',
      loomPath = deskPath + '?view=loom',
      position = 'neo.examples.proofDesk.dog-ear.completed.v1';

/** @summary Reads the printed image at the centers of its actual thread crossings. */
async function pigments(page) {
    return page.locator('.loom-drawdown').evaluate(async image => {
        await image.decode();
        const canvas = new OffscreenCanvas(32, 144), ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 32, 144);
        const rgba = ctx.getImageData(0, 0, 32, 144).data, colors = [];
        for (let i = 0; i < rgba.length; i += 4) {
            colors.push((rgba[i] << 16) | (rgba[i+1] << 8) | rgba[i+2])
        }
        return colors
    })
}

test('Dog-ear paper follows only its own desk and prints the edited crossings', async ({page, context}) => {
    await page.goto(deskPath);
    const deskField  = page.getByRole('combobox', {name: 'Warp yarn'}),
          paperField = page.getByRole('combobox', {name: 'Show face'});
    await deskField.click();
    const darkPicker = page.locator('body > .neo-picker-container:visible');
    await expect(darkPicker).toHaveClass(/neo-theme-emmy-dark/);
    await darkPicker.getByRole('option', {name: 'Graphite'}).click();
    await expect(page.getByText('Graphite warp.', {exact: false})).toBeVisible();
    await paperField.click();
    const lightPicker = page.locator('body > .neo-picker-container:visible');
    await expect(lightPicker).toHaveClass(/neo-theme-emmy-light/);
    await lightPicker.getByRole('option', {name: 'Front', exact: true}).click();

    const other = await context.newPage();
    await other.goto(deskPath);
    await expect(other.locator('.proof-tie').first()).toHaveText('T1 / 1 + 2');
    const detach = () => Promise.all([
        page.waitForEvent('popup'), page.getByRole('button', {name: 'Detach proof'}).click()
    ]).then(([popup]) => popup);
    const proof = await detach();
    await expect(proof.locator('.proof-tie').first()).toHaveText('T1 / 1 + 2');
    await page.getByRole('button', {name: 'Treadle 1, shaft 1', exact: true}).click();
    await expect(proof.locator('.proof-tie').first()).toHaveText('T1 / 2');
    await expect(other.locator('.proof-tie').first()).toHaveText('T1 / 1 + 2');
    await expect(other.getByText('Indigo warp.', {exact: false})).toBeVisible();
    await proof.close();
    const reopened = await detach();
    await expect(reopened.locator('.proof-tie').first()).toHaveText('T1 / 2');

    const face = reopened.getByRole('combobox', {name: 'Show face'});
    await face.click();
    await reopened.getByRole('option', {name: 'Reverse'}).click();
    await expect(reopened.locator('.proof-face')).toHaveText('Reverse face');
    await reopened.emulateMedia({media: 'print'});
    await page.emulateMedia({media: 'print'});
    await expect(reopened.locator('.proof-face')).toBeVisible();
    await expect(page.locator('.loom-tools')).toBeHidden();
    await expect(reopened.locator('.neo-combobox')).toBeHidden();
    const front = [], reverse = [];
    for (let pick = 144; pick >= 1; pick--) {
        const phase = pick <= 72 ? pick-1 : 143-pick;
        for (let end = 0; end < 32; end++) {
            const shaft  = end % 4, treadle = (phase % 4 + 4) % 4,
                  raised = (shaft - treadle + 4) % 4 < 2 && !(shaft === 0 && treadle === 0),
                  warp   = end === 3 || end === 7 ? 0x966400 : 0x494656;
            front.push(raised ? warp : 0xfbfaf4);
            reverse.push(raised ? 0xfbfaf4 : warp)
        }
    }
    expect(await pigments(page)).toEqual(front);
    expect(await pigments(reopened)).toEqual(reverse)
});

test('phone counter restores the fold, undoes a pick and stops at 144', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(loomPath);
    const next = page.getByRole('button', {name: 'Finish pick'}),
          undo = page.getByRole('button', {name: 'Undo one pick'}),
          pick = page.locator('.loom-pick'), treadle = page.locator('.loom-treadle');
    await expect(undo).toBeDisabled();
    await expect(pick).toHaveText('Pick 1 of 144');
    for (let i = 1; i <= 72; i++) {
        await next.click();
        await expect(pick).toHaveText(`Pick ${i+1} of 144`)
    }
    await page.reload();
    await expect(pick).toHaveText('Pick 73 of 144');
    await expect(treadle).toHaveText('3');
    await undo.click();
    await expect(pick).toHaveText('Pick 72 of 144');
    await expect(treadle).toHaveText('4');
    for (let i = 72; i <= 144; i++) {
        await next.click();
        await expect(pick).toHaveText(i === 144 ? '144 of 144 picks woven' : `Pick ${i+1} of 144`)
    }
    await expect(next).toBeDisabled();
    await expect(treadle).toHaveText('Done');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(pick).toHaveText('Pick 144 of 144')
});

test('an invalid saved position gives the weaver a fresh first pick', async ({page}) => {
    await page.addInitScript(key => localStorage.setItem(key, '145'), position);
    await page.goto(loomPath);
    await expect(page.locator('.loom-pick')).toHaveText('Pick 1 of 144');
    await expect(page.locator('.loom-notice')).toContainText('Starting at pick 1');
    await page.getByRole('button', {name: 'Finish pick'}).click();
    await expect(page.locator('.loom-pick')).toHaveText('Pick 2 of 144');
    expect(await page.evaluate(key => localStorage.getItem(key), position)).toBe('1')
});

test('a printed design opens independently and resumes only its own picks', async ({page, browser}) => {
    await page.goto(deskPath);
    const link = page.getByRole('link', {name: /At the loom/});
    await expect(link).toHaveAttribute('href', /design=1-c639-i$/);
    const original = await link.getAttribute('href');
    await page.getByRole('button', {name: 'Treadle 1, shaft 1', exact: true}).click();
    await expect(link).toHaveAttribute('href', /design=1-4639-i$/);
    const indigo = await link.getAttribute('href');
    await page.getByRole('combobox', {name: 'Warp yarn'}).click();
    await page.getByRole('option', {name: 'Graphite'}).click();
    await expect(link).toHaveAttribute('href', /design=1-4639-g$/);
    const graphite = await link.getAttribute('href'), phone = await browser.newPage();
    try {
        await expect(page.locator('.loom-address')).toHaveText(graphite);
        await phone.goto(graphite);
        await expect(phone.getByText('Graphite warp · amber ends 4 and 8 · ivory weft')).toBeVisible();
        await expect(phone.locator('.loom-counter-tie')).toHaveText(['T1 / 2', 'T2 / 2 + 3', 'T3 / 3 + 4', 'T4 / 1 + 4']);
        await phone.getByRole('button', {name: 'Finish pick'}).click();
        await expect(phone.locator('.loom-pick')).toHaveText('Pick 2 of 144');
        await phone.goto(indigo);
        await expect(phone.locator('.loom-pick')).toHaveText('Pick 1 of 144');
        await phone.evaluate(key => localStorage.setItem(key, '72'), position);
        await phone.goto(original);
        await expect(phone.locator('.loom-pick')).toHaveText('Pick 73 of 144');
        await phone.goto(original.replace('1-c639-i', 'invalid'));
        await expect(phone.getByRole('heading', {name: 'Unrecognized Dog-ear design'})).toBeVisible();
        await expect(phone.getByRole('button', {name: 'Finish pick'})).toHaveCount(0);
        await phone.getByRole('link', {name: 'Open the original counter'}).click();
        await expect(phone.locator('.loom-pick')).toHaveText('Pick 73 of 144');
        await phone.goto(graphite);
        await expect(phone.locator('.loom-pick')).toHaveText('Pick 2 of 144');
    } finally {
        await phone.context().close()
    }
});
