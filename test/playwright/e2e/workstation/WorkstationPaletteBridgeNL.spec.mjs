import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Whitebox E2E witness that the theme Workstation wears paints its widgets in Workstation's colours.
 *
 * Workstation's palette bridge mapped generic grid and tab variables onto the app's own palette. Theme Blue Slate
 * replaced it: the theme's roles hold Workstation's colours, and its per-widget sheets give the grid and the tabs the
 * values the bridge used to. The defect this spec exists for is unchanged by that move: the engine stamps a
 * skin class onto many elements, and for an inherited custom property the NEAREST declaring ancestor wins, so a value
 * declared in the wrong place renders theme-base's neutral ramp while every stylesheet, class and token is present.
 *
 * The assertions therefore read each variable on a CONSUMING element and compare what it PAINTS with what the role
 * expression it must equal paints, in the same element — never with a literal colour. A palette retune stays green;
 * a variable that falls back to theme-base goes red. A custom property computes to its `light-dark()` text, so a probe
 * element paints both sides.
 *
 * Run: NEO_E2E_PORT=8161 npx playwright test workstation/WorkstationPaletteBridgeNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 */

const
    ACCENT  = 'var(--neo-color-background-accent)',
    DEFAULT = 'var(--neo-color-text-default)',
    LINE    = 'var(--neo-color-border-default)',
    MUTED   = 'var(--neo-color-text-muted)',
    RAISED  = 'var(--neo-color-background-surface-raised)',
    SURFACE = 'var(--neo-color-background-surface)',
    wash    = (percent, ground) => `color-mix(in srgb, ${ACCENT} ${percent}%, ${ground})`;

/**
 * EVERY variable the bridge used to declare, paired with the role expression it must paint on a real CONSUMER.
 *
 * Reading on the consumer rather than the viewport is the whole point: a viewport-only probe passed while the tab
 * header resolved theme-base values, because a nearer skin-carrying ancestor shadowed the declaration.
 * `theme: true` marks a variable that theme Blue Slate's per-widget sheets declare; the others reach Workstation's
 * colour through theme-base's own binding, so deleting the theme's sheets cannot move them.
 * @type {Object[]}
 */
const bridgedTokens = [
    // Single roles.
    {token: '--neo-grid-container-border-color',               consumer: '.neo-grid-cell',          expect: LINE},
    {token: '--neo-grid-container-cell-background-color',      consumer: '.neo-grid-cell',          expect: SURFACE},
    {token: '--neo-grid-container-cell-background-color-even', consumer: '.neo-grid-cell',          expect: RAISED, theme: true},
    {token: '--neo-grid-container-color',                      consumer: '.neo-grid-cell',          expect: MUTED,  theme: true},
    {token: '--neo-grid-cell-progress-value-background-color', consumer: '.neo-grid-cell',          expect: ACCENT},
    {token: '--neo-grid-cell-progress-track-background-color', consumer: '.neo-grid-cell',          expect: LINE,   theme: true},
    {token: '--neo-tab-button-glyph-color',                    consumer: '.neo-tab-header-button',  expect: MUTED},
    {token: '--neo-tab-button-color',                          consumer: '.neo-tab-header-button',  expect: MUTED},
    {token: '--neo-tab-indicator-background-color-active',     consumer: '.neo-tab-header-button',  expect: ACCENT, theme: true},
    {token: '--neo-tab-strip-background-color',                consumer: '.neo-tab-header-button',  expect: RAISED, theme: true},
    {token: '--neo-tab-header-action-glyph-color',             consumer: '.neo-toolbar-action',     expect: MUTED},
    {token: '--neo-tab-header-action-glyph-color-active',      consumer: '.neo-toolbar-action',     expect: 'var(--neo-color-text-accent)', theme: true},
    {token: '--neo-tab-header-action-glyph-color-hover',       consumer: '.neo-toolbar-action',     expect: 'var(--neo-color-text-accent)', theme: true},
    {token: '--neo-tab-button-background-color',               consumer: '.neo-tab-header-button',  expect: 'transparent'},

    // Composed values. A `color-mix()` or a gradient is still a bridged value, and omitting them is how a census
    // silently shrinks to the variables that were easy to assert.
    {token: '--neo-grid-cell-background-color-hover',          consumer: '.neo-grid-cell',          expect: wash(10, SURFACE),          theme: true},
    {token: '--neo-tab-button-background-color-active',        consumer: '.neo-tab-header-button',  expect: wash(12, 'transparent'),    theme: true},
    {token: '--neo-tab-button-background-color-hover',         consumer: '.neo-tab-header-button',  expect: wash(8,  'transparent'),    theme: true},
    {token: '--neo-tab-header-action-background-color-active', consumer: '.neo-toolbar-action',     expect: wash(12, 'transparent'),    theme: true},
    {token: '--neo-tab-header-action-background-color-hover',  consumer: '.neo-toolbar-action',     expect: wash(8,  'transparent'),    theme: true},
    {token: '--neo-tab-header-inline-background-image',        consumer: '.neo-tab-header-toolbar', expect: `linear-gradient(180deg, ${RAISED}, ${SURFACE})`, image: true, theme: true},

    // Selection, for every selection model: accent washes above the hover's, default ink.
    {token: '--neo-grid-cellmodel-cell-background-color-selected',        consumer: '.neo-grid-cell', expect: wash(30, SURFACE), theme: true},
    {token: '--neo-grid-cellmodel-cell-color-selected',                   consumer: '.neo-grid-cell', expect: DEFAULT},
    {token: '--neo-grid-cellmodel-column-cell-background-color-selected', consumer: '.neo-grid-cell', expect: wash(16, SURFACE), theme: true},
    {token: '--neo-grid-cellmodel-column-cell-color-selected',            consumer: '.neo-grid-cell', expect: DEFAULT},
    {token: '--neo-grid-cellrowmodel-cell-background-color-selected',     consumer: '.neo-grid-cell', expect: wash(30, SURFACE), theme: true},
    {token: '--neo-grid-cellrowmodel-cell-color-selected',                consumer: '.neo-grid-cell', expect: DEFAULT},
    {token: '--neo-grid-cellrowmodel-row-cell-background-color-selected', consumer: '.neo-grid-cell', expect: wash(16, SURFACE), theme: true},
    {token: '--neo-grid-cellrowmodel-row-cell-color-selected',            consumer: '.neo-grid-cell', expect: DEFAULT},
    {token: '--neo-grid-rowmodel-cell-background-color-selected',         consumer: '.neo-grid-cell', expect: wash(22, SURFACE), theme: true},
    {token: '--neo-grid-rowmodel-cell-color-selected',                    consumer: '.neo-grid-cell', expect: DEFAULT}
];

/**
 * Boots the workstation workspace and waits for a grid, a tab header and a projected action to exist, since those
 * are the three consumer families the theme has to reach.
 * @param {Object} page Playwright page
 * @returns {Promise<void>}
 */
async function bootWorkstation(page) {
    await page.goto('/apps/workstation/index.html');
    await page.waitForSelector('.workstation-workspace',   {timeout: 60000});
    await page.waitForSelector('.neo-grid-cell',           {timeout: 60000});
    // Scoped past the dock reveals, because `waitForSelector` waits on the FIRST match in document
    // order and a collapsed reveal comes first. Its title carries `neo-tab-header-button` while
    // measuring zero width, so it can never become visible and the six painted headers behind it
    // are never consulted — three arms here expired at 60s each on exactly that.
    await page.waitForSelector('.neo-tab-header-toolbar:not(.neo-dashboard-dock-reveal-header) .neo-tab-header-button', {timeout: 60000});
    // `attached`, not the default `visible`: the engine set is focus-gated, so `pin` and `maximize`
    // rest at `visibility: hidden` with their geometry preserved. They still consume the theme's
    // variables, and a colour that resolves to theme-base is just as wrong while the action is quiet.
    await page.waitForSelector('.neo-toolbar-action', {state: 'attached', timeout: 60000})
}

/**
 * Paints each variable and its role expression through one probe inside the consumer, so both sides resolve in the
 * same scope and scheme. `consumer: null` reads on the viewport.
 * @param {Object}   page Playwright page
 * @param {Object[]} rows bridgedTokens, or a subset
 * @returns {Promise<Object[]>}
 */
function readBridge(page, rows) {
    return page.evaluate(rows => rows.map(row => {
        const consumer = document.querySelector(row.consumer || '.workstation-viewport');

        if (!consumer) return {found: false, token: row.token};

        const probe    = consumer.appendChild(document.createElement('div')),
              property = row.image ? 'backgroundImage' : 'color',
              paint    = value => {
                  probe.style[property] = value;
                  return getComputedStyle(probe)[property]
              },
              result   = {found: true, token: row.token, actual: paint(`var(${row.token})`), expected: paint(row.expect)};

        probe.remove();

        return result
    }), rows);
}

/**
 * Every variable paints what its role expression paints, never a theme-base fallback.
 * @param {Object[]} readings
 * @param {String}   label
 */
function assertThemeHolds(readings, label) {
    for (const reading of readings) {
        expect(reading.found, `${label}: a consumer for ${reading.token} must exist`).toBe(true);
        expect(reading.actual, `${label}: ${reading.token} must paint Workstation's role, not theme-base's`)
            .toBe(reading.expected)
    }
}

test.describe('Workstation — the theme paints its widgets in Workstation\'s colours', () => {
    test('every bridged variable resolves to Workstation\'s role in both schemes', async ({page}) => {
        await bootWorkstation(page);

        assertThemeHolds(await readBridge(page, bridgedTokens), 'boot scheme');

        // A RUNTIME scheme switch is the case a boot-only probe misses: the engine stamps the new theme
        // class onto `.workstation-workspace`, which then sits NEARER every tab consumer than the
        // viewport does. For an inherited custom property the nearest declaring ancestor wins outright.
        const themeToggle = page.locator('.workstation-theme-button');

        await expect(themeToggle).toHaveCount(1);
        await themeToggle.click();
        await page.waitForFunction(
            () => document.querySelector('.workstation-viewport')?.classList.contains('neo-theme-blue-slate-light'),
            {timeout: 30000}
        );

        const switchedTheme = await page.evaluate(() =>
            [...document.querySelector('.workstation-viewport').classList].find(value => value.startsWith('neo-theme-')));

        expect(switchedTheme, 'the toggle really changed the live scheme').toBe('neo-theme-blue-slate-light');

        assertThemeHolds(await readBridge(page, bridgedTokens), 'switched scheme')
    });

    test('the theme\'s per-widget sheets, not theme-base, are what hold those values', async ({page}) => {
        await bootWorkstation(page);

        const before = await readBridge(page, bridgedTokens);

        assertThemeHolds(before, 'pre-mutation');

        // Mutation control. Empty theme Blue Slate's per-widget sheets in the live document: if the readings
        // above survive that, they were observing theme-base and this spec proves nothing. Its Global.css stays,
        // so the roles still resolve.
        const removed = await page.evaluate(() => {
            let count = 0;

            // Every built sheet is one cascade layer block, and a widget binding also emits `@scope` blocks
            const prune = parent => {
                for (let i = parent.cssRules.length - 1; i > -1; i--) {
                    parent.deleteRule(i);
                    count++
                }
            };

            for (const sheet of document.styleSheets) {
                if (!sheet.href?.includes('/theme-blue-slate/') || sheet.href.endsWith('/Global.css')) continue;

                try {sheet.cssRules} catch (error) {continue}

                prune(sheet)
            }

            return count
        });

        expect(removed, 'the theme\'s per-widget rules must be findable and removable').toBeGreaterThan(0);

        const after          = await readBridge(page, bridgedTokens),
              movedTokens    = after.filter((reading, index) => reading.actual !== before[index].actual).map(reading => reading.token),
              expectedToMove = bridgedTokens.filter(row => row.theme).map(row => row.token);

        // Exactly the theme's declarations move — asserted as a SET, not a count. A count tolerates one variable
        // going quiet while another unexpectedly moves; naming them means the failure says which one changed.
        expect(movedTokens.sort(), 'exactly the theme\'s declarations move when its per-widget sheets are emptied')
            .toEqual(expectedToMove.sort())
    });

    test('the pop-out vessel wears the theme and paints its ground without a workspace', async ({page}) => {
        // The vessel is a viewport WITHOUT a workspace. It hosts no grid or tab until a pane lands, and a widget's
        // values arrive with the widget's own sheets, so the census has no consumer here: a landed pane is
        // `WorkstationProductPaletteNL`'s witness. What the vessel owns is the theme class and its ground.
        await page.goto('/apps/workstation/index.html?popout=probe');
        await page.waitForSelector('.workstation-popout-host', {timeout: 60000});

        const shape = await page.evaluate(() => {
            const viewport = document.querySelector('.workstation-viewport'),
                  probe    = viewport.appendChild(document.createElement('div'));

            probe.style.backgroundColor = 'var(--neo-color-background-canvas)';

            const result = {
                ground      : getComputedStyle(viewport).backgroundColor,
                canvas      : getComputedStyle(probe).backgroundColor,
                hasWorkspace: !!document.querySelector('.workstation-workspace'),
                isHost      : !!document.querySelector('.workstation-popout-host'),
                theme       : [...viewport.classList].find(value => value.startsWith('neo-theme-'))
            };

            probe.remove();

            return result
        });

        expect(shape.isHost,       'the probe really booted the vessel').toBe(true);
        expect(shape.hasWorkspace, 'the vessel carries no workspace').toBe(false);
        expect(shape.theme,        'the vessel wears the theme').toBe('neo-theme-blue-slate-dark');
        expect(shape.canvas,       'non-vacuity: the canvas role resolves to a painted colour').not.toBe('rgba(0, 0, 0, 0)');
        expect(shape.ground,       'the vessel paints the canvas').toBe(shape.canvas)
    });

    test('the grid header button takes the theme\'s values on the element that consumes them', async ({page}) => {
        // The header button's values used to be declared on the consuming element itself. The theme declares them on
        // the grid's theme class now, so this pins that they still arrive, alignment included.
        await bootWorkstation(page);
        await page.waitForSelector('.neo-grid-header-button', {timeout: 60000});

        const reading = await page.evaluate(() => {
            const button = document.querySelector('.neo-grid-header-button'),
                  probe  = button.appendChild(document.createElement('div')),
                  paint  = value => {
                      probe.style.color = value;
                      return getComputedStyle(probe).color
                  },
                  // The browser's own serialization of `flex-end`: Chromium 159 reports `flow-end`
                  align   = document.body.appendChild(Object.assign(document.createElement('div'), {style: 'justify-content: flex-end'})),
                  result  = {
                      background: paint('var(--neo-grid-header-button-background-color)'),
                      raised    : paint('var(--neo-color-background-surface-raised)'),
                      glyph     : paint('var(--neo-grid-header-button-glyph-color)'),
                      muted     : paint('var(--neo-color-text-muted)'),
                      // Sort glyphs sit after the label under row-reverse, so `flex-end` is the physical start
                      justifyContent: getComputedStyle(button).justifyContent,
                      flexEnd       : getComputedStyle(align).justifyContent
                  };

            probe.remove();
            align.remove();

            return result
        });

        expect(reading.background, 'header button background is the raised surface').toBe(reading.raised);
        expect(reading.glyph, 'header button glyph is muted ink').toBe(reading.muted);
        expect(reading.justifyContent, 'header button keeps its label/glyph group alignment').toBe(reading.flexEnd)
    })
});
