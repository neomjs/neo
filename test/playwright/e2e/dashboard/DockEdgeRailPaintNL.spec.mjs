import {test, expect} from '../../fixtures.mjs';

/**
 * Whitebox-e2e: the dock edge rail's paint is engine capability, skinned by token.
 *
 * The rail's whole visual identity used to exist once, as four declarations inside
 * `apps/workstation/Workspace.css`. A second consumer could reach that look only by copying CSS
 * out of another application — there was no layer that answered "what does a dock rail look like".
 *
 * The promotion is deliberately NOT a redesign: the engine's defaults are empty identity slots
 * (`transparent` / `0` / `0` / `none`), the same class of token as `--neo-dock-splitter-ring`, so every
 * shipped consumer renders byte-identically. That makes the naive control useless — removing the
 * engine defaults cannot change a bare consumer, because those defaults ARE the CSS initial values.
 *
 * So the two arms observe the two halves of what actually changed:
 *
 *   1. PRESERVATION — the workstation's rail is byte-identical to its pre-promotion reading. Its
 *      values now travel token → engine rule instead of being declared in the app; a token that
 *      resolved differently, or an app declaration that survived and shadowed the engine, fails here.
 *   2. CAPABILITY — mutating only the rail tokens on a live consumer changes every painted
 *      property. Without the engine rule reading them, those writes do not move the strip.
 *
 * The capability arm mutates in-page rather than asserting a shipped value, for the reason the
 * rail-size coupling control records: one reading cannot tell "the engine reads this token" from
 * "these two happen to agree today".
 *
 * Run: npm run test-e2e -- e2e/dashboard/DockEdgeRailPaintNL --workers=1
 */

// The workstation's pre-promotion reading, captured on `dev` before the engine rule existed.
// Pinned as literals on purpose: a value re-derived from the same tokens the change introduced
// would agree with itself no matter what the promotion did to it.
// The background is Blue Slate's: its rail mix reads the canvas (`neutral-950`), ΔE_ok 0.016 from the shipped colour on
// `neutral-900`, which no role reads.
const WORKSTATION_BASELINE = {
    background: 'color(srgb 0.101725 0.210196 0.210745)',
    border    : '1px solid color(srgb 0.263216 0.565647 0.547137)',
    radius    : '7px',
    shadow    : 'color(srgb 0.368627 0.917647 0.831373 / 0.12) 0px 0px 22px 0px',
    overflow  : 'hidden'
};

const readRail = () => {
    const rail = document.querySelector('.neo-dashboard-dock-edge-rail');

    if (!rail) return null;

    const s = getComputedStyle(rail);

    return {
        background: s.backgroundColor,
        border    : `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
        radius    : s.borderTopLeftRadius,
        shadow    : s.boxShadow,
        overflow  : s.overflow
    }
};

test.describe('Neo.dashboard.Container — the edge rail paints from engine tokens', () => {
    test.setTimeout(120000);

    test('preservation: the workstation rail is unchanged by the promotion', async ({page}) => {
        await page.goto('/apps/workstation/index.html');
        await expect(page.locator('.neo-dashboard-dock-splitter').first(), 'the workstation must boot')
            .toBeVisible({timeout: 60000});

        const rail = await page.evaluate(readRail);

        expect(rail, 'the workstation must render an edge rail, or this arm proves nothing').toBeTruthy();
        expect(rail).toEqual(WORKSTATION_BASELINE)
    });

    test('capability: a live consumer reskins the strip by token alone', async ({page}) => {
        await page.goto('/apps/workstation/index.html');
        await expect(page.locator('.neo-dashboard-dock-splitter').first(), 'the workstation must boot')
            .toBeVisible({timeout: 60000});

        const before = await page.evaluate(readRail);

        expect(before, 'the workstation must render an edge rail').toBeTruthy();

        const after = await page.evaluate(() => {
            const rail = document.querySelector('.neo-dashboard-dock-edge-rail');

            rail.style.setProperty('--neo-dock-edge-rail-background', 'rgb(10, 20, 30)');
            rail.style.setProperty('--neo-dock-edge-rail-border',     '2px solid rgb(40, 50, 60)');
            rail.style.setProperty('--neo-dock-edge-rail-border-radius',      '5px');
            rail.style.setProperty('--neo-dock-edge-rail-box-shadow',      'rgb(70, 80, 90) 0px 0px 11px 0px');
            rail.style.setProperty('--neo-dock-edge-rail-overflow',    'hidden');

            const s = getComputedStyle(rail);

            return {
                background: s.backgroundColor,
                border    : `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
                radius    : s.borderTopLeftRadius,
                shadow    : s.boxShadow,
                overflow  : s.overflow
            }
        });

        // Each property is asserted separately: a single object compare would let one unread token
        // hide behind four that resolved, and "which one did not travel" is the useful failure.
        expect(after, 'the token mutation must visibly move the live rail').not.toEqual(before);
        expect(after.background, 'background must resolve from the token').toBe('rgb(10, 20, 30)');
        expect(after.border,     'border must resolve from the token').toBe('2px solid rgb(40, 50, 60)');
        expect(after.radius,     'radius must resolve from the token').toBe('5px');
        expect(after.shadow,     'shadow must resolve from the token').toBe('rgb(70, 80, 90) 0px 0px 11px 0px');
        expect(after.overflow,   'overflow must resolve from the token').toBe('hidden')
    })
});
