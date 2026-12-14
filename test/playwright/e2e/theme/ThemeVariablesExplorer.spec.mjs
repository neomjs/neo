
import {expect, test} from '../../fixtures.mjs';

const EXPLORER = '/examples/theme/variables/index.html?theme=neo-theme-neo-dark';

/**
 * @summary Reads the manifest served by this development build.
 * @param {Object} page Playwright page.
 * @returns {Promise<Object>}
 */
async function loadManifest(page) {
    return page.evaluate(async () => (await fetch('/resources/theme-hooks.json')).json())
}

/**
 * @summary Finds one Semantic Role card by its full custom-property name.
 * @param {Object} page Playwright page.
 * @param {String} role CSS custom property.
 * @returns {Object} Card locator.
 */
function getRoleCard(page, role) {
    return page.locator('.theme-variable-card').filter({
        has: page.getByText(role, {exact: true})
    })
}

test('Theme Variables Explorer initializes when the manifest loads after mount', async ({page}) => {
    let releaseManifest,
        manifestRequested;

    const
        manifestResponse = new Promise(resolve => {
            releaseManifest = resolve;
        }),
        manifestRequest = new Promise(resolve => {
            manifestRequested = resolve;
        });

    await page.route('**/theme-hooks.json*', async route => {
        manifestRequested();
        await manifestResponse;
        await route.continue();
    });

    await page.goto(EXPLORER);

    await manifestRequest;

    const placeholder = page.locator('.theme-variables-placeholder');

    await expect(placeholder).toBeVisible();
    await expect(placeholder).toContainText('Loading theme variables');

    releaseManifest();

    await expect(page.locator('.theme-variable-card').first()).toBeVisible();
    await expect(placeholder).toHaveCount(0);
});

test('Semantic Role previews use matching CSS properties and show token values', async ({page}) => {
    await page.goto(EXPLORER);

    const roles         = (await loadManifest(page)).roles,
          colorRole     = roles.find(role => role.startsWith('--neo-color-background-')),
          radiusRole    = roles.find(role => role.startsWith('--neo-radius-')),
          elevationRole = roles.find(role => role.startsWith('--neo-elevation-') && role !== '--neo-elevation-0'),
          durationRole  = roles.find(role => role.startsWith('--neo-duration-'));

    expect(colorRole).toBeTruthy();
    expect(radiusRole).toBeTruthy();
    expect(elevationRole).toBeTruthy();
    expect(durationRole).toBeTruthy();

    const colorCard  = getRoleCard(page, colorRole),
          colorValue = colorCard.locator('.theme-variable-value');

    await expect(colorCard.locator('.theme-variable-swatch')).toHaveClass(/theme-variable-swatch--color-background/);
    await expect.poll(() => colorValue.textContent()).not.toBe('Resolving value…');

    const color = await colorCard.locator('.theme-variable-swatch').evaluate(node => getComputedStyle(node).backgroundColor);

    expect(color).not.toBe('rgba(0, 0, 0, 0)');

    const radiusCard = getRoleCard(page, radiusRole),
          radius     = await radiusCard.locator('.theme-variable-swatch').evaluate(node => {
              const role = node.closest('.theme-variable-card').querySelector('.theme-variable-name').textContent,
                    root = document.querySelector('.theme-variables-viewport');

              return {
                  computed: getComputedStyle(node).borderRadius,
                  token   : getComputedStyle(root).getPropertyValue(role).trim()
              }
          });

    expect(radius.computed).toBe(radius.token);

    const elevationCard = getRoleCard(page, elevationRole),
          shadow        = await elevationCard.locator('.theme-variable-swatch').evaluate(node => getComputedStyle(node).boxShadow);

    expect(shadow).not.toBe('none');

    const durationCard = getRoleCard(page, durationRole);

    await expect(durationCard.locator('.theme-variable-swatch')).toHaveCount(0);
    await expect.poll(() => durationCard.locator('.theme-variable-value').textContent()).not.toBe('Resolving value…');
});

test('Component Hook previews combine border roles and omit unsupported previews', async ({page}) => {
    await page.goto(EXPLORER);

    const hooks      = Object.values((await loadManifest(page)).components).flat(),
          borderHook = hooks.find(hook => hook.roles?.some(role => role.startsWith('--neo-color-border-')) &&
              hook.roles?.some(role => role.startsWith('--neo-border-width-') || role === '--neo-control-border-width') &&
              hook.readers?.some(reader => reader.property === 'border')),
          rolelessHook = hooks.find(hook => !hook.roles?.length);

    expect(borderHook).toBeTruthy();
    expect(rolelessHook).toBeTruthy();

    await page.getByPlaceholder('Search theme variables...').fill(borderHook.name);
    await page.getByRole('button', {name: 'Component Hooks', exact: true}).click();

    const borderCell    = page.getByRole('row').filter({hasText: borderHook.name}).first().locator('[data-field="name"]'),
          borderPreview = borderCell.locator('.theme-hook-preview');

    await expect(borderCell).toBeVisible();
    await expect(borderPreview).toHaveClass(/theme-hook-preview--border/);

    const borderStyle = await borderPreview.evaluate(node => ({
        color: getComputedStyle(node).borderTopColor,
        width: getComputedStyle(node).borderTopWidth
    }));

    expect(borderStyle.width).not.toBe('0px');
    expect(borderStyle.color).not.toBe('rgba(0, 0, 0, 0)');

    await page.reload();
    await page.getByPlaceholder('Search theme variables...').fill(rolelessHook.name);
    await page.getByRole('button', {name: 'Component Hooks', exact: true}).click();

    const rolelessCell = page.getByRole('row').filter({hasText: rolelessHook.name}).first().locator('[data-field="name"]');

    await expect(rolelessCell).toBeVisible();
    await expect(rolelessCell.locator('.theme-hook-preview')).toHaveCount(0);
});

test('Explorer filters preserve multi-term search and expose hook readers', async ({page}) => {
    await page.goto(EXPLORER);

    const roleFilter = page.getByRole('combobox', {name: 'Role category'});

    await roleFilter.click();
    await page.getByRole('option', {name: 'radius', exact: true}).click();
    await expect(page.locator('.theme-variable-name').first()).toContainText('--neo-radius-');
    await expect(page.locator('.theme-variable-name').filter({hasText: '--neo-color-'})).toHaveCount(0);

    const hooks = Object.entries((await loadManifest(page)).components).flatMap(([component, items]) =>
        items.map(item => ({...item, component}))
    ),
          hook = hooks.find(item => item.roles?.length && item.readers?.length);

    expect(hook).toBeTruthy();

    await page.getByRole('button', {name: 'Component Hooks', exact: true}).click();

    const componentFilter = page.getByRole('combobox', {name: 'Component'});

    await componentFilter.click();
    await page.getByRole('option', {name: hook.component, exact: true}).click();

    await expect.poll(async () => {
        let components = await page.locator('[data-field="component"]').allTextContents();

        return components.length > 0 && components.every(value => value.trim() === hook.component)
    }).toBe(true);

    await page.getByPlaceholder('Search theme variables...').fill(`${hook.name} ${hook.roles[0]}`);

    const row = page.getByRole('row').filter({hasText: hook.name}).first();

    await expect(row).toBeVisible();
    await expect(row.locator('[data-field="component"]')).toContainText(hook.component);
    await expect(row.locator('[data-field="declaredIn"]')).toContainText(hook.readers[0].property);
    await expect(row.locator('[data-field="declaredIn"]')).toContainText(hook.readers[0].selector);
    await expect(row.locator('[data-field="declaredIn"]')).toContainText(String(hook.readers[0].line));
});

test('Explorer copies var() values with accessible feedback and keyboard activation', async ({page}) => {
    await page.addInitScript(() => {
        window.__neoClipboard = {fail: false, value: ''};

        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value       : {
                writeText: async value => {
                    if (window.__neoClipboard.fail) {
                        throw new Error('Clipboard write rejected');
                    }

                    window.__neoClipboard.value = value;
                }
            }
        });
    });

    await page.goto(EXPLORER);

    const roles = (await loadManifest(page)).roles,
          role  = roles.find(item => item.startsWith('--neo-color-') && item !== '--neo-color-scheme');

    expect(role).toBeTruthy();

    const roleCard   = getRoleCard(page, role),
          roleButton = roleCard.locator('button');

    await roleButton.click();
    await expect.poll(() => page.evaluate(() => window.__neoClipboard.value)).toBe(`var(${role})`);
    await expect(page.getByRole('status')).toHaveText(`Copied var(${role}) to clipboard.`);
    await expect(roleButton).toHaveText('Copied!');

    await page.evaluate(() => {window.__neoClipboard.fail = true});
    await roleButton.click();
    await expect(page.getByRole('status')).toHaveText(`Unable to copy var(${role}) to clipboard.`);
    await expect(roleButton).toHaveText('Copy failed');

    const hooks = Object.entries((await loadManifest(page)).components).flatMap(([component, items]) =>
        items.map(item => ({...item, component}))
    ),
          hook = hooks.find(item => item.roles?.length);

    expect(hook).toBeTruthy();

    await page.evaluate(() => {window.__neoClipboard.fail = false});
    await page.getByPlaceholder('Search theme variables...').fill(hook.name);
    await page.getByRole('button', {name: 'Component Hooks', exact: true}).click();

    const hookButton = page.getByRole('button', {name: `Copy CSS variable var(${hook.name})`, exact: true}).first();

    await hookButton.focus();
    await expect(hookButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__neoClipboard.value)).toBe(`var(${hook.name})`);
    await expect(page.getByRole('status')).toHaveText(`Copied var(${hook.name}) to clipboard.`);

    await hookButton.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__neoClipboard.value)).toBe(`var(${hook.name})`);
});
