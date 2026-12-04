import {expect, test} from '@playwright/test';

const route = '/examples/theme/firstActualCase/index.html';

/** @summary The grid row of one relay of panel F. */
const relayRow = (page, relay) => page.locator('.fac-grid .neo-grid-row', {
    has: page.locator('[data-field="relay"]', {hasText: new RegExp(`^${relay}$`)})
});

/** @summary A field of the repair plate by its label. */
const field = (page, label) => page.locator('.fac-repair .neo-textfield', {hasText: label});

/**
 * @summary Reads how each of Moth Light's states paints, from computed styles: the catch is eight corner gradients on
 * the active cell or a field's box, and its layers' geometry says whether it marks focus or an invalid value, which
 * also rules its floor; the breakpoint bar is the selected row's leading border; the unsaved mark is a modified cell's
 * corner triangle; a disabled button wears the disabled roles, read from a probe painted in them.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function statePaints(page) {
    return page.evaluate(() => {
        const desk   = document.querySelector('.fac-desk'),
              cellOf = relay => [...desk.querySelectorAll('.fac-grid .neo-grid-row')]
                  .find(row => row.querySelector('[data-field="relay"]')?.textContent.trim() === String(relay)),
              boxOf    = label => [...desk.querySelectorAll('.fac-repair .neo-textfield')]
                  .find(node => node.textContent.includes(label)).querySelector('.neo-input-wrapper'),
              catchOf  = node => {
                  const style = getComputedStyle(node),
                        image = style.backgroundImage;

                  return {
                      colour  : image.match(/(oklch|rgb)\([^)]*\)/)?.[0] ?? null,
                      geometry: `${style.backgroundSize} | ${style.backgroundPosition}`,
                      layers  : (image.match(/linear-gradient/g) || []).length
                  }
              },
              row70    = cellOf(70),
              after    = getComputedStyle(row70.querySelector('[data-field="measured"]'), '::after'),
              bar      = getComputedStyle(row70, '::before'),
              logNode  = [...desk.querySelectorAll('.neo-button')].find(node => node.textContent.includes('Log the repair')),
              button   = getComputedStyle(logNode),
              label    = getComputedStyle(logNode.querySelector('.neo-button-text')),
              probe    = desk.appendChild(document.createElement('div'));

        probe.style.cssText = 'background-color: var(--neo-color-background-disabled); color: var(--neo-color-text-disabled)';

        const disabledRoles = getComputedStyle(probe),
              paints        = {
                  activeCell: catchOf(row70.querySelector('[data-field="measured"]')),
                  disabled  : button.backgroundColor === disabledRoles.backgroundColor && label.color === disabledRoles.color,
                  focus     : catchOf(boxOf('Note')),
                  invalid   : catchOf(boxOf('Replacement')),
                  resting   : catchOf(cellOf(61).querySelector('[data-field="measured"]')),
                  selection : `${bar.borderInlineStartWidth} ${bar.borderInlineStartStyle}`,
                  unsaved   : after.borderInlineEndWidth !== '0px' && after.content !== 'none'
              };

        probe.remove();
        return paints
    })
}

/**
 * @summary Checks that the six states paint apart in grayscale while the focus sits in a field: the active cell keeps
 * only its clear, the catch closes on the focused field, the danger catch on the invalid one also rules its floor, the
 * bar marks the selected row, the unsaved corner stays, and the disabled button is faded.
 * @param {Object} paints See {@link statePaints}
 */
function expectDistinct(paints) {
    expect(paints.activeCell.layers, 'away from the grid, the active cell keeps only its clear').toBe(1);
    expect(paints.resting.layers, 'a resting cell carries none').toBe(0);
    expect(paints.focus.layers, 'the catch closes on the focused field').toBe(8);
    expect(paints.invalid.layers, 'the danger catch holds the invalid field and rules its floor').toBe(9);
    expect(paints.invalid.geometry, 'in another shape than focus, which grayscale keeps').not.toBe(paints.focus.geometry);
    expect(paints.invalid.colour, 'in another colour than focus').not.toBe(paints.focus.colour);
    expect(paints.selection, 'the breakpoint bar marks the selected row').toBe('4px solid');
    expect(paints.unsaved, 'the corrected reading keeps its unsaved mark').toBe(true);
    expect(paints.disabled, 'the log button wears the disabled roles until the repair is complete').toBe(true)
}

for (const scheme of ['light', 'dark']) {
    test(`panel F opens in Moth Light ${scheme}, with the fault not yet found`, async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', error => pageErrors.push(error.message));
        await page.goto(`${route}?theme=neo-theme-grace-${scheme}`);

        await expect(page.locator('.fac-desk')).toHaveClass(new RegExp(`neo-theme-grace-${scheme}`));
        await expect(page.locator('.fac-grid .neo-grid-row')).toHaveCount(20);
        await expect(page.locator('.fac-grid .neo-selected')).toHaveCount(0);
        await expect(relayRow(page, 70).locator('[data-field="measured"]')).toHaveText('open');
        await expect(field(page, 'Replacement')).toHaveClass(/neo-invalid/);
        await expect(field(page, 'Replacement')).toContainText('S-12 is not a spare in stock');
        await expect(field(page, 'Relay').locator('input')).toBeDisabled();
        await expect(page.getByRole('button', {name: 'Log the repair'})).toBeDisabled();
        await expect(page.locator('.fac-entry')).toHaveCount(4);
        expect(pageErrors).toEqual([])
    })
}

test('the arrows find relay 70, every state paints apart in both schemes, and the repair survives a flip', async ({page}) => {
    const pageErrors = [];

    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`${route}?theme=neo-theme-grace-light`);

    const row70       = relayRow(page, 70),
          reading     = row70.locator('[data-field="measured"]'),
          replacement = field(page, 'Replacement'),
          logButton   = page.getByRole('button', {name: 'Log the repair'});

    // The arrows move the catch down panel F to the relay that failed
    await relayRow(page, 61).locator('[data-field="measured"]').click();

    for (let step = 0; step < 9; step++) {
        await page.keyboard.press('ArrowDown')
    }

    await expect(reading).toHaveClass(/neo-selected/);
    await expect(row70).toHaveClass(/neo-selected/);
    await expect(field(page, 'Relay').locator('input')).toHaveValue('70');

    // While the grid holds the focus, the catch closes on the active cell over its clear
    expect((await statePaints(page)).activeCell.layers, 'the catch closes on the active cell').toBe(9);

    // Its reading corrected stays unsaved, and the slip's replacement is still no spare in stock
    await page.keyboard.press('Enter');
    await page.locator('.neo-grid-editor input').fill('closed');
    await page.keyboard.press('Enter');
    await expect(reading).toHaveText('closed');
    await expect(reading).toHaveClass(/neo-is-modified/);
    await expect(logButton).toBeDisabled();

    // Every state is on the desk at once: the focus sits in the note
    await field(page, 'Note').locator('input').focus();
    await expect(field(page, 'Note')).toHaveClass(/neo-focus/);
    expectDistinct(await statePaints(page));

    // The scheme flips in the middle of the repair, and nothing of the repair is lost
    await page.getByRole('button', {name: 'Switch to Moth Light Dark', exact: true}).click();
    await expect(page.locator('.fac-desk')).toHaveClass(/neo-theme-grace-dark/);
    await expect(row70).toHaveClass(/neo-selected/);
    await expect(reading).toHaveClass(/neo-is-modified/);
    await expect(replacement).toHaveClass(/neo-invalid/);

    await field(page, 'Note').locator('input').focus();
    await expect(field(page, 'Note')).toHaveClass(/neo-focus/);
    expectDistinct(await statePaints(page));

    // A spare in stock completes the repair, and logging it tapes the moth into the book
    await replacement.locator('input').fill('S-27');
    await expect(replacement).not.toHaveClass(/neo-invalid/);
    await expect(logButton).toBeEnabled();

    await logButton.click();
    await expect(reading).not.toHaveClass(/neo-is-modified/);
    await expect(page.locator('.fac-entry')).toHaveCount(6);
    await expect(page.locator('.fac-entry').last()).toContainText('First actual case of bug being found.');
    await expect(page.getByRole('img', {name: 'A moth, taped in'})).toBeVisible();
    await expect(logButton).toBeDisabled();
    expect(pageErrors).toEqual([])
});
