import {expect, test} from '@playwright/test';

const APP   = '/examples/theme/kitchenSink/index.html',
      DARK  = 'neo-theme-neo-dark',
      LIGHT = 'neo-theme-neo-light';

/**
 * @summary Opens the kitchen sink on a theme and collects every console error and page error it raises.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<Object>}
 */
async function openKitchenSink(page, theme) {
    const errors = [];

    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(`${APP}?theme=${theme}`);

    const view = page.locator('.neo-kitchen-sink');

    await expect(view.locator('.neo-kitchen-sink-card')).toHaveCount(48, {timeout: 30000});

    return {errors, view}
}

/**
 * @summary Sets the viewport's theme inside the App worker, the one write the switcher makes, without moving focus.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function switchTheme(page, theme) {
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          id     = await page.locator('.neo-kitchen-sink').getAttribute('id');

    expect(worker, 'the example runs its own App worker').toBeDefined();
    await worker.evaluate(([viewportId, value]) => {Neo.getComponent(viewportId).theme = value}, [id, theme])
}

test.describe('Theme kitchen sink', () => {
    test('status badges have a compact default and keep trailing icons opt-in', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});

        const {errors, view} = await openKitchenSink(page, 'neo-theme-dark'),
              badges         = view.locator('.neo-status-badge'),
              selectors      = {
                  alert  : 'sideIconAlert',
                  error  : 'sideIconError',
                  info   : 'sideIconInfo',
                  neutral: 'sideIconNeutral',
                  success: 'sideIconSuccess'
              },
              worker         = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

        await expect(badges).toHaveCount(5);
        await expect(badges.locator('.neo-state-glyph')).toHaveCount(5);
        await expect(badges.locator('.fa-registered')).toHaveCount(0);

        const info   = view.locator('.neo-status-badge.neo-state-info'),
              row    = view.locator('.neo-kitchen-sink-row').filter({has: page.locator('.neo-status-badge')}),
              infoId = await info.getAttribute('id');

        await expect(info).toHaveCSS('gap', '4px');
        await expect(info).toHaveCSS('padding', '2px 8px');
        await expect(info.locator('.neo-state-text')).toHaveCSS('font-size', '12px');
        await expect.poll(() => row.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);

        const instances = await badges.evaluateAll(nodes => nodes.map(node => ({
            id: node.id, state: [...node.classList].find(cls => cls.startsWith('neo-state-')).slice(10)
        })));

        for (const {id, state} of instances) {
            await worker.evaluate(([id, config]) => {Neo.getComponent(id)[config] = 'fa fa-arrow-right'}, [id, selectors[state]])
        }

        await expect(badges.locator('.fa-arrow-right')).toHaveCount(5);

        const badge = view.locator(`[id="${infoId}"]`),
              set   = config => worker.evaluate(([id, values]) => Neo.getComponent(id).set(values), [infoId, config]);

        await set({state: 'neutral'});
        await expect(badge.locator('.neo-state-text')).toHaveText('Neutral');
        await expect(badge.locator('.neo-state-glyph')).toHaveCount(1);
        await set({state: 'info'});
        await expect(badge.locator('.fa-arrow-right')).toHaveCount(1);

        await set({deactivateSideIcons: true});
        await expect(badge.locator('.neo-state-glyph')).toHaveCount(1);
        await set({deactivateSideIcons: false});
        await expect(badge.locator('.fa-arrow-right')).toHaveCount(1);
        await set({sideIconInfo: ['fa', 'fa-arrow-left']});
        await expect(badge.locator('.fa-arrow-left')).toHaveCount(1);
        await expect(badge.locator('.fa-arrow-right')).toHaveCount(0);
        await set({sideIconInfo: null});
        await expect(badge.locator('.neo-state-glyph')).toHaveCount(1);
        await expect(badge.locator('.fa-info')).toHaveCount(1);
        expect(errors).toEqual([])
    });

    test('a switch repaints the cards and keeps a selection, an edit and an open picker', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, LIGHT),
              blair          = view.locator('.neo-list-item', {hasText: 'Blair'}),
              project        = view.getByLabel('Project', {exact: true}),
              status         = view.getByLabel('Status', {exact: true}),
              picker         = page.locator('.neo-picker-container'),
              ink            = () => project.evaluate(input => getComputedStyle(input).color);

        await expect(view).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));

        const lightInk = await ink();

        await blair.click();
        await expect(blair).toHaveClass(/\bneo-selected\b/);
        await project.fill('Atlas 2');
        await status.click();
        await status.press('ArrowDown');
        await expect(picker).toBeVisible();

        await switchTheme(page, DARK);

        await expect(view).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        await expect.poll(ink, {message: 'the field reads the dark text role'}).not.toBe(lightInk);
        await expect(blair).toHaveClass(/\bneo-selected\b/);
        await expect(project).toHaveValue('Atlas 2');
        await expect(picker).toBeVisible();
        await expect(picker).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        expect(errors).toEqual([])
    });

    test('a card of another theme resets a hook its parent theme sets, and a role-only scope keeps it', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, 'neo-theme-teal-alloy-light'),
              card           = view.locator('.neo-kitchen-sink-card', {has: page.locator('h2', {hasText: /^Button$/})}),
              corner         = selector => card.locator(selector).first().evaluate(node => getComputedStyle(node).borderRadius),
              ghost          = () => corner('.neo-button-ghost'),
              plain          = () => corner('.neo-button:not(.neo-button-ghost)'),
              worker         = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
              pill           = await ghost();

        expect(pill, 'Teal Alloy gives the ghost button a corner of its own').not.toBe(await plain());

        await card.evaluate(node => node.classList.add('neo-theme-scope'));
        expect(await ghost(), 'a role-only scope inside one theme keeps that theme\'s value').toBe(pill);
        await card.evaluate(node => node.classList.remove('neo-theme-scope'));

        await worker.evaluate(([id, theme]) => {Neo.getComponent(id).theme = theme}, [await card.getAttribute('id'), 'neo-theme-clio-light']);
        await expect(card).toHaveClass(/\bneo-theme-clio-light\b/);

        await expect.poll(async () => await ghost() === await plain(), {message: 'the nested theme\'s ghost button takes its own button corner'}).toBe(true);
        expect(errors).toEqual([])
    });

    test('theme Clio paints no elevation ring beside a card\'s border, in either scheme', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, 'neo-theme-clio-light'),
              card           = view.locator('.neo-kitchen-sink-card').first(),
              edge           = () => card.evaluate(node => {
                  const style = getComputedStyle(node),
                        ring  = style.boxShadow.split(/,(?![^(]*\))/).map(shadow => shadow.trim())
                            .find(shadow => shadow.endsWith(' 0px 0px 0px 1px'));

                  return {border: style.borderTopWidth, ring: ring?.replace(' 0px 0px 0px 1px', '') ?? null}
              });

        for (const theme of ['neo-theme-clio-light', 'neo-theme-clio-dark']) {
            await switchTheme(page, theme);
            await expect(view).toHaveClass(new RegExp(`\\b${theme}\\b`));
            await expect.poll(edge, {message: `${theme}: the border is the card's one edge`})
                .toEqual({border: '1px', ring: 'rgba(0, 0, 0, 0)'})
        }

        expect(errors).toEqual([])
    });

    test('the filter narrows the cards by family or purpose', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, DARK),
              filter         = view.getByPlaceholder('Filter by family or purpose'),
              visible        = view.locator('.neo-kitchen-sink-card:visible .neo-kitchen-sink-card-heading');

        await filter.fill('time');
        for (const title of ['Calendar', 'Gantt', 'Scheduler', 'Timeline', 'Clock & Timer', 'Date & Time']) {
            await expect(visible.filter({hasText: title})).toHaveCount(1)
        }

        await filter.fill('');
        await expect(visible).toHaveCount(48);
        expect(errors).toEqual([])
    });

    test('catalogs the focused fields and shipped widget families and filters them by category', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, DARK),
              categoryBar    = view.locator('.neo-segmented-button[aria-label="Filter by category"]'),
              visibleCards   = view.locator('.neo-kitchen-sink-card:visible');

        for (const title of [
            'Text & Email', 'Number & Password', 'Select & ComboBox', 'ChipField & SearchField', 'Date & Time',
            'File, Color & Country', 'CheckBox & Radio', 'Switch & Range', 'Fieldset & TextArea',
            'Chip', 'StatusBadge', 'Progress & Process', 'EmptyState', 'Markdown', 'Sparkline', 'Splitter', 'Toast',
            'FloatingAction', 'CommandPalette', 'Popover', 'DateSelector', 'MonthYearSelector', 'Toolbar',
            'Breadcrumb', 'Navigation', 'Paging', 'Clock & Timer', 'Nested Theme Scope'
        ]) {
            await expect.poll(() => view.locator('.neo-kitchen-sink-card-heading').evaluateAll((nodes, title) =>
                nodes.filter(node => node.textContent.trim() === title).length, title)).toBe(1)
        }

        await expect(view.locator('.neo-status-badge')).toHaveCount(5);
        await expect(view.locator('.neo-progress')).toHaveCount(1);

        await categoryBar.getByRole('button', {name: 'Inputs', exact: true}).click();
        await expect(visibleCards).toHaveCount(12);
        await expect(view.locator('.neo-kitchen-sink-card-heading').filter({hasText: 'Fieldset & TextArea'})).toBeVisible();
        await expect(view.locator('.neo-kitchen-sink-card-heading').filter({hasText: 'CommandPalette'})).toBeHidden();
        expect(errors).toEqual([])
    });

    test('renders elevated bento cards with category pills, API docs links, and workbench links', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, LIGHT),
              cards          = view.locator('.neo-kitchen-sink-cards');

        await expect(view.locator('.neo-kitchen-sink-card-span-2x2')).toHaveCount(6);
        await expect(view.locator('.neo-kitchen-sink-card-span-2x1')).toHaveCount(4);
        await expect(view.locator('.neo-kitchen-sink-card-span-1x2')).toHaveCount(3);
        await expect(view.locator('.neo-kitchen-sink-card-category')).toHaveCount(48);
        await expect(view.locator('.neo-kitchen-sink-card-docs-link')).toHaveCount(48);
        await expect(view.locator('.neo-kitchen-sink-card-workbench')).toHaveCount(45);

        const surface = await cards.evaluate(node => {
            const card  = node.querySelector('.neo-kitchen-sink-card'),
                  probe = document.createElement('div');

            probe.style.backgroundColor = 'var(--neo-color-background-surface-raised)';
            node.appendChild(probe);

            const allCards   = [...node.querySelectorAll('.neo-kitchen-sink-card')],
                  minBodyH   = Math.min(...allCards.map(el => el.querySelector('.neo-kitchen-sink-card-body').getBoundingClientRect().height)),
                  maxClipped = Math.max(...allCards.map(el => el.scrollHeight - el.clientHeight));

            const sink = node.closest('.neo-kitchen-sink');

            const result = {
                cardBg    : getComputedStyle(card).backgroundColor,
                cardShadow: getComputedStyle(card).boxShadow,
                chromeBg  : getComputedStyle(sink.querySelector('.neo-kitchen-sink-chrome')).backgroundColor,
                gridCols  : getComputedStyle(node).gridTemplateColumns.split(' ').length,
                maxClipped,
                minBodyH,
                overflowX : node.scrollWidth - node.clientWidth,
                pageBg    : getComputedStyle(sink).backgroundColor,
                raisedBg  : getComputedStyle(probe).backgroundColor,
                stageBg   : getComputedStyle(node).backgroundColor
            };

            probe.remove();
            return result
        });

        expect(surface.gridCols).toBe(3);
        expect(surface.overflowX).toBeLessThanOrEqual(0);
        expect(surface.minBodyH).toBeGreaterThanOrEqual(30);
        expect(surface.maxClipped).toBeLessThanOrEqual(2);
        expect(surface.cardBg).toBe(surface.raisedBg);
        expect(surface.cardShadow).not.toBe('none');
        // The header is part of the page and the stage shows it, so the cards are the only sheets
        expect(surface.chromeBg).toBe(surface.pageBg);
        expect(surface.stageBg).toBe('rgba(0, 0, 0, 0)');
        expect(errors).toEqual([])
    });

    test('filters via category segmented bar and card pills and recovers from zero matches with EmptyState', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, DARK),
              categoryBar    = view.locator('.neo-segmented-button[aria-label="Filter by category"]'),
              count          = view.locator('.neo-kitchen-sink-count'),
              emptyState     = view.locator('.neo-kitchen-sink-empty'),
              filter         = view.getByPlaceholder('Filter by family or purpose'),
              visibleCards   = view.locator('.neo-kitchen-sink-card:visible');

        await expect(count).toHaveText('48 of 48');
        await expect(emptyState).toBeHidden();
        await expect(categoryBar.getByRole('button', {name: 'All', exact: true})).toHaveAttribute('aria-pressed', 'true');

        await categoryBar.getByRole('button', {name: 'Scheduling', exact: true}).click();
        await expect(categoryBar.getByRole('button', {name: 'Scheduling', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(visibleCards).toHaveCount(4);
        await expect(count).toHaveText('4 of 48');

        await filter.fill('nonexistent-widget-xyz');
        await expect(visibleCards).toHaveCount(0);
        await expect(count).toHaveText('0 of 48');
        await expect(emptyState).toBeVisible();

        await emptyState.getByRole('button', {name: 'Clear filters'}).click();
        await expect(categoryBar.getByRole('button', {name: 'All', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(visibleCards).toHaveCount(48);
        await expect(count).toHaveText('48 of 48');
        await expect(emptyState).toBeHidden();

        await view.locator('.neo-kitchen-sink-card-category[data-category="Data"]').first().click();
        await expect(categoryBar.getByRole('button', {name: 'Data', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(visibleCards).toHaveCount(6);
        await expect(count).toHaveText('6 of 48');

        // Clicking the same active card pill resets back to All
        await view.locator('.neo-kitchen-sink-card-category[data-category="Data"]').first().click();
        await expect(categoryBar.getByRole('button', {name: 'All', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(visibleCards).toHaveCount(48);
        expect(errors).toEqual([])
    });

    test('defers below-the-fold heavy cards and hydrates them on scroll or filter without losing state across theme switches', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, LIGHT),
              filter         = view.getByPlaceholder('Filter by family or purpose'),
              treeGridCard   = view.locator('.neo-kitchen-sink-card', {has: page.locator('h2', {hasText: 'Tree Grid'})}),
              gridCard       = view.locator('.neo-kitchen-sink-card', {has: page.locator('h2', {hasText: /^Grid$/})}),
              calendarCard   = view.locator('.neo-kitchen-sink-card', {has: page.locator('h2', {hasText: 'Calendar'})});

        // Heavy far-below-the-fold cards start deferred with a reserved body height
        await expect(treeGridCard).toHaveAttribute('data-hydrated', 'false');
        await expect(gridCard).toHaveAttribute('data-hydrated', 'false');

        const reservedHeight = await treeGridCard.locator('.neo-kitchen-sink-card-body').evaluate(el => el.getBoundingClientRect().height);
        expect(reservedHeight).toBeGreaterThanOrEqual(350);

        // Filtering immediately hydrates matched lazy cards
        await filter.fill('Tree Grid');
        await expect(treeGridCard).toHaveAttribute('data-hydrated', 'true');
        await expect(treeGridCard.locator('.neo-grid-container')).toBeVisible();
        await expect(treeGridCard.getByRole('button', {name: 'Expand all'})).toBeVisible();

        // Clearing filter and scrolling hydrates Grid via IntersectionObserver and preserves added rows across theme switches
        await filter.fill('');
        await gridCard.scrollIntoViewIfNeeded();
        await expect(gridCard).toHaveAttribute('data-hydrated', 'true');
        await expect(gridCard.locator('.neo-grid-container')).toBeVisible();

        await gridCard.getByRole('button', {name: 'Add row'}).click();
        await expect(gridCard.locator('.neo-grid-row', {hasText: 'Initiative #109'})).toBeAttached();

        await switchTheme(page, DARK);
        await expect(view).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        await expect(gridCard).toHaveAttribute('data-hydrated', 'true');
        await expect(gridCard.locator('.neo-grid-row', {hasText: 'Initiative #109'})).toBeAttached();

        // Calendar opens on month view once hydrated
        await calendarCard.scrollIntoViewIfNeeded();
        await expect(calendarCard).toHaveAttribute('data-hydrated', 'true');
        await expect(calendarCard.locator('.neo-calendar-monthcomponent')).toBeVisible();
        expect(errors).toEqual([])
    });

    test('switches theme family and light/dark scheme in place and toggles RTL via settings popover', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, LIGHT),
              project        = view.getByLabel('Project', {exact: true}),
              familyButton   = view.locator('.neo-kitchen-sink-header .neo-themeswitcher').first(),
              schemeToggle   = view.locator('.neo-kitchen-sink-header .neo-themeswitcher').nth(1),
              settingsButton = view.locator('.neo-kitchen-sink-settings-button'),
              popover        = view.locator('.neo-kitchen-sink-settings-popover');

        await expect(familyButton).toContainText('Neo');
        await project.fill('Atlas 3');

        // 1-click Light -> Dark toggle preserves edits
        await schemeToggle.click();
        await expect(view).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        await expect(project).toHaveValue('Atlas 3');

        // Family menu preserves active dark scheme when switching to Material
        await familyButton.click();
        const menu = page.locator('.neo-themeswitcher-menu');
        await expect(menu).toBeVisible();
        await menu.getByRole('menuitemradio', {name: 'Material', exact: true}).click();
        await expect(view).toHaveClass(/\bneo-theme-material-dark\b/);
        await expect(familyButton).toContainText('Material');
        await expect(project).toHaveValue('Atlas 3');

        // Single-scheme family disables the scheme toggle
        await familyButton.click();
        await menu.getByRole('menuitemradio', {name: /Cyberpunk/}).click();
        await expect(view).toHaveClass(/\bneo-theme-cyberpunk\b/);
        await expect(schemeToggle).toHaveClass(/\bneo-disabled\b/);

        // Settings popover toggles dir="rtl" and closes on Escape
        await expect(popover).toBeHidden();
        await settingsButton.click();
        await expect(popover).toBeVisible();
        await expect(settingsButton).toHaveAttribute('aria-expanded', 'true');

        await popover.locator('.neo-switchfield label').click();
        await expect(view).toHaveAttribute('dir', 'rtl');

        await expect.poll(() => view.evaluate(root => {
            const chrome = root.querySelector('.neo-kitchen-sink-chrome').getBoundingClientRect(),
                  pop    = root.querySelector('.neo-kitchen-sink-settings-popover').getBoundingClientRect();

            return {chromeTop: chrome.top, popBelowChrome: pop.top >= chrome.bottom}
        })).toEqual({chromeTop: 0, popBelowChrome: true});

        await page.keyboard.press('Escape');
        await expect(popover).toBeHidden();
        await expect(settingsButton).toHaveAttribute('aria-expanded', 'false');
        expect(errors).toEqual([])
    });

    test('theme Mnemosyne lights its primary action and leaves a disabled one unlit', async ({page}) => {
        for (const theme of ['neo-theme-mnemosyne-dark', 'neo-theme-mnemosyne-light']) {
            const {errors, view} = await openKitchenSink(page, theme),
                  image          = selector => view.locator(selector).first().evaluate(node => getComputedStyle(node).backgroundImage);

            await expect(view.locator('.neo-button-primary.neo-disabled').first()).toBeVisible();
            await expect.poll(() => image('.neo-button-primary:not(.neo-disabled)'), `${theme}: a primary button`).toContain('linear-gradient');
            await expect.poll(() => image('.neo-button-primary.neo-disabled'), `${theme}: a disabled primary button`).toBe('none');
            expect(errors).toEqual([])
        }
    });

    test('FloatingAction stays staged inside its own card without overlapping Progress & Process', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, DARK),
              fab            = view.locator('.neo-floating-action-button'),
              fabCard        = view.locator('.neo-kitchen-sink-card', {hasText: 'FloatingAction'}).first(),
              progressCard   = view.locator('.neo-kitchen-sink-card', {hasText: 'Progress & Process'}).first();

        await expect(fab).toHaveCount(1);
        await fabCard.scrollIntoViewIfNeeded();
        await expect(fab).toBeVisible();

        const measure = async () => ({
            card    : await fabCard.boundingBox(),
            fab     : await fab.boundingBox(),
            progress: await progressCard.boundingBox()
        });

        const ltr = await measure();
        expect(ltr.fab.x).toBeGreaterThanOrEqual(ltr.card.x);
        expect(ltr.fab.x + ltr.fab.width).toBeLessThanOrEqual(ltr.card.x + ltr.card.width + 0.5);
        expect(ltr.fab.y).toBeGreaterThanOrEqual(ltr.card.y);
        expect(ltr.fab.y + ltr.fab.height).toBeLessThanOrEqual(ltr.card.y + ltr.card.height + 0.5);

        const overlapsProgress = !(
            ltr.fab.x + ltr.fab.width <= ltr.progress.x ||
            ltr.fab.x >= ltr.progress.x + ltr.progress.width ||
            ltr.fab.y + ltr.fab.height <= ltr.progress.y ||
            ltr.fab.y >= ltr.progress.y + ltr.progress.height
        );
        expect(overlapsProgress).toBe(false);

        // In RTL, position:'end' mirrors to the left half of the staged card while staying contained
        await view.evaluate(el => { el.setAttribute('dir', 'rtl') });
        const rtl = await measure();
        expect(rtl.fab.x).toBeGreaterThanOrEqual(rtl.card.x);
        expect(rtl.fab.x + rtl.fab.width).toBeLessThanOrEqual(rtl.card.x + rtl.card.width + 0.5);
        expect(rtl.fab.x - rtl.card.x).toBeLessThan(ltr.fab.x - ltr.card.x);
        expect(errors).toEqual([])
    });

    test('Paging card stays inside its own bounds without overflowing Clock & Timer and reflects local store totals honestly', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        const {errors, view} = await openKitchenSink(page, DARK),
              pagingCard     = view.locator('.neo-kitchen-sink-card', {hasText: 'Paging'}).first(),
              pagingBar      = pagingCard.locator('.neo-paging-toolbar');

        await pagingCard.scrollIntoViewIfNeeded();
        await expect(pagingBar).toBeVisible();
        await expect(pagingBar).toContainText('Page 1 / 1');
        await expect(pagingBar).toContainText('Total: 18 rows');
        await expect(pagingBar.locator('input[role="combobox"]')).toHaveValue('10');
        await expect(pagingBar.locator('.neo-button:has(.fa-angles-left)')).toHaveClass(/neo-disabled/);
        await expect(pagingBar.locator('.neo-button:has(.fa-angle-left)')).toHaveClass(/neo-disabled/);
        await expect(pagingBar.locator('.neo-button:has(.fa-angle-right)')).toHaveClass(/neo-disabled/);
        await expect(pagingBar.locator('.neo-button:has(.fa-angles-right)')).toHaveClass(/neo-disabled/);

        for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
            await page.setViewportSize(viewport);
            await pagingCard.scrollIntoViewIfNeeded();

            const bounds = await pagingCard.evaluate(card => {
                const cardBox  = card.getBoundingClientRect(),
                      bar      = card.querySelector('.neo-paging-toolbar'),
                      children = [...bar.children].map(el => el.getBoundingClientRect());

                return {
                    cardRight    : cardBox.right,
                    maxChildRight: Math.max(...children.map(r => r.right)),
                    scrollDiff   : bar.scrollWidth - bar.clientWidth
                }
            });

            expect(bounds.maxChildRight, `${viewport.width}px child right`).toBeLessThanOrEqual(bounds.cardRight + 0.5);
            expect(bounds.scrollDiff, `${viewport.width}px horizontal scroll`).toBeLessThanOrEqual(1)
        }

        await page.setViewportSize({width: 1440, height: 900});
        await switchTheme(page, 'neo-theme-cyberpunk');
        await pagingCard.scrollIntoViewIfNeeded();

        const rows = await pagingCard.evaluate(card => {
            const bar        = card.querySelector('.neo-paging-toolbar'),
                  cardBox    = card.getBoundingClientRect(),
                  first      = bar.querySelector('.neo-button:has(.fa-angles-left)').getBoundingClientRect(),
                  last       = bar.querySelector('.neo-button:has(.fa-angles-right)').getBoundingClientRect(),
                  rowLabel   = bar.querySelector('.neo-kitchen-sink-paging-label').getBoundingClientRect(),
                  totalLabel = [...bar.querySelectorAll('.neo-label')].find(el => el.textContent.includes('Total:')).getBoundingClientRect(),
                  row1Bottom = Math.max(...[...bar.children].filter(el => !el.matches('.neo-kitchen-sink-paging-break ~ *')).map(el => el.getBoundingClientRect().bottom)),
                  row2Top    = Math.min(...[...bar.querySelectorAll('.neo-kitchen-sink-paging-break ~ *')].map(el => el.getBoundingClientRect().top));

            return {
                cardRight    : cardBox.right,
                firstTop     : first.top,
                lastTop      : last.top,
                lastRight    : last.right,
                rowGap       : row2Top - row1Bottom,
                rowLabelTop  : rowLabel.top,
                totalLabelTop: totalLabel.top,
                totalRight   : totalLabel.right
            }
        });

        expect(Math.abs(rows.lastTop - rows.firstTop), 'Cyberpunk nav-button-last stays on row 1 with nav-button-first').toBeLessThanOrEqual(6);
        expect(rows.rowLabelTop, 'Cyberpunk Rows per page sits on row 2 below nav buttons').toBeGreaterThan(rows.lastTop + 12);
        expect(rows.rowGap, 'Cyberpunk row gap matches --neo-space-2 (8px) rather than doubling to 16px').toBeGreaterThanOrEqual(6);
        expect(rows.rowGap, 'Cyberpunk row gap matches --neo-space-2 (8px) rather than doubling to 16px').toBeLessThanOrEqual(10);
        expect(Math.abs(rows.totalLabelTop - rows.rowLabelTop), 'Cyberpunk Total label stays on row 2 with Rows per page').toBeLessThanOrEqual(8);
        expect(rows.lastRight, 'Cyberpunk last button inside card').toBeLessThanOrEqual(rows.cardRight + 0.5);
        expect(rows.totalRight, 'Cyberpunk Total label inside card').toBeLessThanOrEqual(rows.cardRight + 0.5);

        expect(errors).toEqual([])
    })
});
