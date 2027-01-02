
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

test('Theme Variables Explorer reports a manifest loading error', async ({page, workerErrors}) => {
    workerErrors.expect(/^App Worker: Failed to load theme manifest:/);
    await page.route('**/theme-hooks.json*', route => route.fulfill({status: 503, body: ''}));
    await page.goto(EXPLORER);

    const placeholder = page.locator('.theme-variables-placeholder');

    await expect(placeholder).toContainText('Unable to load theme variables');
    await expect(page.locator('.theme-variable-card')).toHaveCount(0);
});

test('Semantic Role swatches have visible interiors and usable geometry at desktop size', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(EXPLORER);
    await expect(page.locator('.theme-variable-card').first()).toBeVisible();
    // The explorer rebuilds the cards when theme values resolve.
    await expect(page.getByText('Resolving value…')).toHaveCount(0);

    const swatches = await page.locator('.theme-variable-swatch').evaluateAll(nodes => nodes.map(node => {
        const
            rect        = node.getBoundingClientRect(),
            style       = getComputedStyle(node),
            previewMark = [...node.querySelectorAll('.theme-variable-preview-mark')].some(mark => {
                const markRect = mark.getBoundingClientRect();

                return markRect.width > 0 && markRect.height >= 8
            }),
            textSample  = [...node.querySelectorAll('.theme-variable-preview-sample, span')].some(sample =>
                sample.textContent.trim().length > 0
            ),
            visibleBackground = style.backgroundColor !== 'rgba(0, 0, 0, 0)' && Number(style.opacity) > 0,
            visibleBorder     = style.borderTopStyle !== 'none' && parseFloat(style.borderTopWidth) > 0 &&
                style.borderTopColor !== 'rgba(0, 0, 0, 0)' && Number(style.opacity) > 0,
            visibleEffect     = style.boxShadow !== 'none' || style.outlineStyle !== 'none';

        return {
            height: rect.height,
            name  : node.closest('.theme-variable-card')?.querySelector('.theme-variable-name')?.textContent,
            usable: rect.width >= 80 && rect.height >= 48 &&
                (visibleBackground || visibleBorder || visibleEffect || textSample || previewMark)
        }
    }));

    expect(swatches.length).toBeGreaterThan(0);
    expect(swatches.filter(swatch => !swatch.usable), JSON.stringify(swatches.filter(swatch => !swatch.usable))).toEqual([]);

    const canvasCard   = getRoleCard(page, '--neo-color-background-canvas'),
          canvasSwatch = canvasCard.locator('.theme-variable-swatch'),
          canvasStyle  = await canvasSwatch.evaluate(node => ({
              background: getComputedStyle(node).backgroundColor,
              height    : node.getBoundingClientRect().height,
              width     : node.getBoundingClientRect().width
          }));

    expect(canvasStyle.height).toBeGreaterThanOrEqual(48);
    expect(canvasStyle.width).toBeGreaterThanOrEqual(80);
    expect(canvasStyle.background).not.toBe('rgba(0, 0, 0, 0)');
});

test('Semantic Role previews represent color, radius, spacing, border, elevation and typography', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(EXPLORER);

    const roles               = (await loadManifest(page)).roles,
          representativeRoles = [
              '--neo-color-background-canvas',
              '--neo-radius-small',
              '--neo-space-0-5',
              '--neo-border-width-thin',
              '--neo-elevation-1',
              '--neo-font-size-body'
          ];

    expect(roles).toEqual(expect.arrayContaining(representativeRoles));

    for (let role of representativeRoles) {
        const card = getRoleCard(page, role);

        await expect(card.locator('.theme-variable-swatch')).toBeVisible();
        await expect.poll(async () => (await card.locator('.theme-variable-value').textContent())?.trim())
            .not.toBe('Resolving value…');

        const size = await card.locator('.theme-variable-swatch').evaluate(node => {
            const rect = node.getBoundingClientRect();

            return {height: rect.height, width: rect.width}
        });

        expect(size.height).toBeGreaterThanOrEqual(48);
        expect(size.width).toBeGreaterThanOrEqual(80);
    }

    const
        canvasCard  = getRoleCard(page, '--neo-color-background-canvas'),
        canvasState = await canvasCard.evaluate(card => ({
            actual   : getComputedStyle(card.querySelector('.theme-variable-swatch')).backgroundColor,
            displayed: card.querySelector('.theme-variable-value').textContent.trim()
        })),
        radiusCard = getRoleCard(page, '--neo-radius-small'),
        radius     = await radiusCard.evaluate(card => {
            const
                root = document.querySelector('.theme-variables-viewport'),
                role = card.querySelector('.theme-variable-name').textContent,
                node = card.querySelector('.theme-variable-swatch');

            return {
                actual   : getComputedStyle(node).borderRadius,
                displayed: card.querySelector('.theme-variable-value').textContent.trim(),
                token    : getComputedStyle(root).getPropertyValue(role).trim()
            }
        }),
        spaceCard = getRoleCard(page, '--neo-space-0-5'),
        space     = await spaceCard.evaluate(card => {
            const
                root = document.querySelector('.theme-variables-viewport'),
                role = card.querySelector('.theme-variable-name').textContent,
                mark = card.querySelector('.theme-variable-preview-mark');

            return {
                displayed: card.querySelector('.theme-variable-value').textContent.trim(),
                height   : mark.getBoundingClientRect().height,
                token    : getComputedStyle(root).getPropertyValue(role).trim(),
                width    : mark.getBoundingClientRect().width
            }
        }),
        borderCard = getRoleCard(page, '--neo-border-width-thin'),
        border     = await borderCard.evaluate(card => {
            const
                root = document.querySelector('.theme-variables-viewport'),
                role = card.querySelector('.theme-variable-name').textContent,
                node = card.querySelector('.theme-variable-swatch');

            return {
                actual   : getComputedStyle(node).borderTopWidth,
                displayed: card.querySelector('.theme-variable-value').textContent.trim(),
                token    : getComputedStyle(root).getPropertyValue(role).trim()
            }
        }),
        elevationCard = getRoleCard(page, '--neo-elevation-1'),
        elevation     = await elevationCard.evaluate(card => {
            const
                root = document.querySelector('.theme-variables-viewport'),
                role = card.querySelector('.theme-variable-name').textContent,
                node = card.querySelector('.theme-variable-swatch');

            return {
                actual   : getComputedStyle(node).boxShadow,
                displayed: card.querySelector('.theme-variable-value').textContent.trim(),
                token    : getComputedStyle(root).getPropertyValue(role).trim()
            }
        }),
        fontCard = getRoleCard(page, '--neo-font-size-body'),
        font     = await fontCard.evaluate(card => {
            const
                root   = document.querySelector('.theme-variables-viewport'),
                role   = card.querySelector('.theme-variable-name').textContent,
                sample = card.querySelector('.theme-variable-preview-sample');

            return {
                actual   : getComputedStyle(sample).fontSize,
                displayed: card.querySelector('.theme-variable-value').textContent.trim(),
                sample   : sample.textContent,
                token    : getComputedStyle(root).getPropertyValue(role).trim()
            }
        });

    expect(canvasState.displayed).toBe(canvasState.actual);
    expect(radius.displayed).toBe(radius.token);
    expect(radius.actual).toBe(radius.token);
    expect(space.displayed).toBe(space.token);
    expect(space.width).toBeGreaterThan(0);
    expect(space.height).toBeGreaterThanOrEqual(8);
    expect(border.displayed).toBe(border.token);
    expect(border.actual).toBe(border.token);
    expect(elevation.displayed).toBe(elevation.token);
    expect(elevation.actual).not.toBe('none');
    expect(font.displayed).toBe(font.token);
    expect(font.sample).toBe('Aa');
    expect(parseFloat(font.actual)).toBeGreaterThan(0);
});

test('Canvas color value follows the applied theme after Neo Dark to Neo Light', async ({page}) => {
    await page.goto(EXPLORER);

    const card = getRoleCard(page, '--neo-color-background-canvas');

    await expect(card.locator('.theme-variable-swatch')).toBeVisible();
    await expect.poll(async () => (await card.locator('.theme-variable-value').textContent())?.trim())
        .not.toBe('Resolving value…');

    const readState = () => card.evaluate(node => ({
        actual   : getComputedStyle(node.querySelector('.theme-variable-swatch')).backgroundColor,
        displayed: node.querySelector('.theme-variable-value').textContent.trim(),
        light    : document.querySelector('.theme-variables-viewport').classList.contains('neo-theme-neo-light')
    }));

    const dark = await readState();

    expect(dark.light).toBe(false);
    expect(dark.displayed).toBe(dark.actual);

    await page.getByRole('button', {name: 'Theme: Neo Dark', exact: true}).click();
    await page.getByRole('dialog', {name: 'Choose a theme'}).getByRole('menuitemradio', {name: 'Neo Light', exact: true}).click();
    await expect.poll(async () => (await readState()).light).toBe(true);
    await expect.poll(async () => {
        const state = await readState();

        return state.displayed === state.actual && state.actual !== dark.actual
    }).toBe(true);
});

test('Control height value follows the applied default, compact and comfortable densities', async ({page}) => {
    await page.goto(EXPLORER);

    const card      = getRoleCard(page, '--neo-control-height-medium'),
          displayed = card.locator('.theme-variable-value'),
          readState = () => card.evaluate(node => {
              const
                  root = document.querySelector('.theme-variables-viewport'),
                  role = node.querySelector('.theme-variable-name').textContent,
                  mark = node.querySelector('.theme-variable-preview-mark');

              return {
                  displayed: node.querySelector('.theme-variable-value').textContent.trim(),
                  height   : mark.getBoundingClientRect().height,
                  token    : getComputedStyle(root).getPropertyValue(role).trim()
              }
          });

    await expect(displayed).toHaveText('32px');
    await expect.poll(readState).toEqual({displayed: '32px', height: 32, token: '32px'});

    for (let [density, value] of [['Compact', '26px'], ['Comfortable', '44px'], ['Default', '32px']]) {
        await page.getByRole('button', {name: density, exact: true}).click();
        await expect(displayed).toHaveText(value);
        await expect.poll(readState).toEqual({displayed: value, height: parseFloat(value), token: value});
    }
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
    await page.goto(EXPLORER);

    await page.evaluate(() => {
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

    const roles = (await loadManifest(page)).roles,
          role  = roles.find(item => item.startsWith('--neo-color-') && item !== '--neo-color-scheme');

    expect(role).toBeTruthy();

    const roleCard = getRoleCard(page, role);

    await expect.poll(async () => (await roleCard.locator('.theme-variable-value').textContent())?.trim())
        .not.toBe('Resolving value…');

    const roleButton = roleCard.locator('button');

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

test('Component Hook recycled cells update the copy action and accessible feedback', async ({page}) => {
    await page.goto(EXPLORER);

    await page.evaluate(() => {
        window.__neoClipboard = {value: ''};

        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value       : {writeText: async value => {window.__neoClipboard.value = value}}
        });
    });

    const hooks = Object.entries((await loadManifest(page)).components).flatMap(([component, items]) =>
        items.map(item => ({...item, component}))
    ),
          targetHook = hooks.find(item => item.component === 'button/Base.css' &&
              item.name === '--neo-button-ghost-background-color-active'),
          componentHooks = hooks.filter(item => item.component === 'button/Base.css');

    expect(targetHook).toBeTruthy();
    expect(componentHooks.length).toBeGreaterThan(1);
    expect(targetHook.readers).toContainEqual(expect.objectContaining({
        property: '--neo-button-background-color-active',
        selector: '.neo-button › &.neo-button-ghost'
    }));

    await page.getByRole('button', {name: 'Component Hooks', exact: true}).click();

    const componentFilter = page.getByRole('combobox', {name: 'Component'});

    await componentFilter.click();
    await page.getByRole('option', {name: 'button/Base.css', exact: true}).click();

    const search = page.getByPlaceholder('Search theme variables...');

    await search.fill(targetHook.name);

    const row    = page.getByRole('row').filter({hasText: targetHook.name}).first(),
          cell   = row.locator('[data-field="name"]'),
          button = cell.locator('.theme-hook-name');

    await expect(row).toBeVisible();
    await expect(row.locator('[data-field="declaredIn"]')).toContainText(targetHook.readers[0].property);
    await expect(row.locator('[data-field="declaredIn"]')).toContainText(targetHook.readers[0].selector);
    await expect(button).toHaveText(targetHook.name);
    await expect(button).toHaveAttribute('aria-label', `Copy CSS variable var(${targetHook.name})`);
    await expect(button).toHaveAttribute('data-variable', targetHook.name);

    await button.click();
    await expect.poll(() => page.evaluate(() => window.__neoClipboard.value)).toBe(`var(${targetHook.name})`);
    await expect(page.getByRole('status')).toHaveText(`Copied var(${targetHook.name}) to clipboard.`);

    await search.fill('');
    await expect(page.locator('[data-field="name"] .theme-hook-name').first()).toHaveText(componentHooks[0].name);

    const
        gridView        = page.locator('.neo-grid-view').first(),
        pooledButtons   = await page.locator('[data-field="name"] .theme-hook-name').elementHandles(),
        pooledVariables = await Promise.all(pooledButtons.map(button => button.getAttribute('data-variable'))),
        rowHeight       = await page.locator('.neo-grid-row').first().evaluate(node => node.getBoundingClientRect().height),
        targetHookIndex = componentHooks.findIndex(item => item.name === targetHook.name);

    expect(pooledButtons.length).toBeGreaterThan(0);
    expect(targetHookIndex).toBeGreaterThanOrEqual(0);

    await gridView.evaluate((node, top) => {node.scrollTop = top}, Math.max(0, (targetHookIndex - 4) * rowHeight));

    let recycledButton,
        recycledButtonIndex = -1;

    await expect.poll(async () => {
        for (let [index, candidate] of pooledButtons.entries()) {
            let state = await candidate.evaluate(node => ({
                connected: node.isConnected,
                label    : node.textContent.trim(),
                variable : node.getAttribute('data-variable')
            }));

            if (state.connected && state.variable === targetHook.name && state.label === targetHook.name) {
                recycledButton      = candidate;
                recycledButtonIndex = index;
                return state
            }
        }

        return null
    }).toEqual({connected: true, label: targetHook.name, variable: targetHook.name});

    expect(recycledButtonIndex).toBeGreaterThanOrEqual(0);
    expect(pooledVariables[recycledButtonIndex]).not.toBe(targetHook.name);
    expect(await recycledButton.getAttribute('aria-label')).toBe(`Copy CSS variable var(${targetHook.name})`);
    await recycledButton.click();
    await expect.poll(() => page.evaluate(() => window.__neoClipboard.value)).toBe(`var(${targetHook.name})`);
    await expect(page.getByRole('status')).toHaveText(`Copied var(${targetHook.name}) to clipboard.`);
});
