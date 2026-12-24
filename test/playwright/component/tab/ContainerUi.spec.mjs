import {test, expect}    from '@playwright/test';
import {themeSheetHrefs} from '../../util/themeSheets.mjs';

const THEMES = [
    'neo-theme-light',
    'neo-theme-dark',
    'neo-theme-neo-light',
    'neo-theme-neo-dark'
];

// Title typography is measured per variant: `null` and `standalone` keep the button family's size
// and weight (the weight token exists so a title can OPT OUT, never to change what inherits by
// default), while `inline` — the dock header, where a five-action rail leaves a 180px title 36px —
// drops to regular weight, one size step down in the neo themes, and 8px horizontal padding.
const EXPECTED = {
    'neo-theme-light': {
        actionSize      : '24px',
        band            : 'surface',
        inline          : {fontSize: '12px', fontWeight: '400', height: '32px', padding: '4px 8px 3px',  radius: '0px'},
        null            : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '4px'},
        standalone      : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '4px'},
        pressedTextColor: 'rgb(0, 0, 0)'
    },
    'neo-theme-dark': {
        actionSize      : '24px',
        band            : 'surface',
        inline          : {fontSize: '12px', fontWeight: '400', height: '32px', padding: '4px 8px 3px',  radius: '0px'},
        null            : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '4px'},
        standalone      : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '4px'},
        pressedTextColor: 'rgb(255, 255, 255)'
    },
    'neo-theme-neo-light': {
        actionSize      : '24px',
        band            : 'surface',
        inline          : {fontSize: '12px', fontWeight: '400', height: '32px', padding: '4px 8px 3px',  radius: '0px'},
        null            : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '8px'},
        standalone      : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '8px'},
        pressedTextColor: 'rgb(0, 0, 0)'
    },
    'neo-theme-neo-dark': {
        actionSize      : '24px',
        band            : 'surface',
        inline          : {fontSize: '12px', fontWeight: '400', height: '32px', padding: '4px 8px 3px',  radius: '0px'},
        null            : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '8px'},
        standalone      : {fontSize: '16px', fontWeight: '600', height: '48px', padding: '7px 16px 6px', radius: '8px'},
        pressedTextColor: 'rgb(255, 255, 255)'
    }
};

let componentIds = [];

/** Links the four themes' tab value layers into the persistent component-test document. */
async function loadThemeStylesheets(page) {
    const hrefs = themeSheetHrefs(THEMES, ['button.Base', 'tab.Container', 'tab.Strip', 'tab.header.Button', 'toolbar.Base']);

    await page.evaluate(async hrefs => {
        for (const href of hrefs) {
            const link = document.createElement('link');

            link.rel  = 'stylesheet';
            link.href = href;

            await new Promise((resolve, reject) => {
                link.onload  = resolve;
                link.onerror = () => reject(new Error(`stylesheet did not load: ${href}`));
                document.head.appendChild(link)
            })
        }
    }, hrefs)
}

/** Creates the three contract variants as side-by-side real browser components. */
async function createVariants(page) {
    componentIds = await page.evaluate(async () => {
        const variants = [
            {id: 'tab-ui-default',       label: 'Theme default', left: 0},
            {id: 'tab-ui-null',          label: 'Theme default', left: 290, setUi: true, ui: null},
            {id: 'tab-ui-inline',        label: 'Inline',        left: 580, setUi: true, ui: 'inline'},
            {id: 'tab-ui-standalone',    label: 'Standalone',    left: 870, setUi: true, ui: 'standalone'}
        ];

        const ids = [];

        for (const variant of variants) {
            const bodyItem = variant.ui === 'inline' ? {
                activeIndex: 0,
                header     : {text: variant.label},
                id         : 'tab-ui-nested-null',
                items      : [{
                    header: {text: 'Nested theme default'},
                    ntype : 'component',
                    text  : 'Nested theme default body'
                }],
                ntype: 'tab-container'
            } : {
                header: {text: variant.label},
                ntype : 'component',
                text  : `${variant.label} body`
            };

            const config = {
                activeIndex: 0,
                height     : 170,
                id         : variant.id,
                importPath : '../tab/Container.mjs',
                items      : [bodyItem],
                ntype      : 'tab-container',
                parentId   : 'component-test-viewport',
                style      : {
                    left    : `${variant.left}px`,
                    position: 'absolute',
                    top     : '0px'
                },
                width: 280
            };

            variant.setUi && (config.ui = variant.ui);

            if (variant.ui === 'inline') {
                config.headerActions = [{
                    action : 'pin',
                    iconCls: 'fa fa-thumbtack'
                }, {
                    action     : 'close',
                    iconCls    : 'fa fa-times',
                    showOnFocus: false
                }]
            }

            const result = await Neo.worker.App.createNeoInstance(config);

            if (!result.success) {
                throw new Error(`TabContainer creation failed: ${result.error.message}`)
            }

            ids.push(result.id)
        }

        // CSS-scope negative control. This is deliberately page-realm DOM: the property under test
        // is whether the tab-header ancestor selector leaks onto an otherwise ordinary action root,
        // not another Toolbar construction path.
        const ordinaryToolbar = document.createElement('div');

        ordinaryToolbar.id        = 'tab-ui-ordinary-toolbar';
        ordinaryToolbar.className = 'neo-toolbar';
        ordinaryToolbar.innerHTML = '<button aria-label="ordinary action" ' +
            'class="neo-button neo-toolbar-action"><span class="fa fa-star neo-button-glyph"></span></button>';
        document.body.appendChild(ordinaryToolbar);

        return ids
    });

    await Promise.all(componentIds.map(id => page.waitForSelector(`#${id}`, {state: 'attached'})))
}

/** Replaces the active document theme without retaining a competing theme ancestor. */
const applyTheme = (page, theme) => page.evaluate(name => {
    for (const element of [document.body, document.documentElement]) {
        element.classList.forEach(cls => cls.startsWith('neo-theme-') && element.classList.remove(cls))
    }

    document.body.classList.add(name);

    return document.body.className
}, theme);

/** Reads the concrete header paint rather than accepting a loaded stylesheet as evidence. */
const readVariant = (page, id) => page.evaluate(componentId => {
    const root    = document.getElementById(componentId),
          button  = root.querySelector('.neo-tab-header-button'),
          toolbar = root.querySelector('.neo-tab-header-toolbar'),
          style   = getComputedStyle(button),
          text    = getComputedStyle(button.querySelector('.neo-button-text'));

    return {
        backgroundColor: getComputedStyle(toolbar).backgroundColor,
        backgroundImage: getComputedStyle(toolbar).backgroundImage,
        boxShadow      : getComputedStyle(toolbar).boxShadow,
        cls            : [...root.classList],
        fontSize       : text.fontSize,
        fontWeight     : text.fontWeight,
        height         : style.height,
        padding        : style.padding,
        pressed  : button.classList.contains('pressed'),
        radius   : style.borderRadius,
        textColor: text.color
    }
}, id);

/** @summary Reads concrete action paint and geometry rather than treating selector presence as evidence. */
const readActionChrome = action => action.evaluate(node => {
    const
        glyph = node.querySelector('.neo-button-glyph'),
        style = getComputedStyle(node);

    return {
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        border         : style.border,
        glyphColor     : getComputedStyle(glyph).color,
        height         : style.height,
        padding        : style.padding,
        radius         : style.borderRadius,
        visibility     : style.visibility,
        width          : style.width
    }
});

/** A generated-id-independent DOM signature for the omitted-vs-explicit-null regression control. */
const readDomSignature = (page, id) => page.evaluate(componentId => {
    const visit = element => ({
        children: [...element.children].map(visit),
        cls     : [...element.classList].filter(cls => !cls.startsWith('neo-theme-')).sort(),
        tag     : element.tagName
    });

    return visit(document.getElementById(componentId))
}, id);

test.describe('Neo.tab.Container — ui variants', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await loadThemeStylesheets(page);
        await createVariants(page)
    });

    test.afterEach(async ({page}) => {
        await page.evaluate(async ids => {
            for (const id of ids) {
                await Neo.worker.App.destroyNeoInstance(id)
            }

            document.getElementById('tab-ui-ordinary-toolbar')?.remove()
        }, componentIds);

        componentIds = []
    });

    for (const theme of THEMES) {
        test(`${theme}: null stays current while inline and standalone are intentional`, async ({page}, testInfo) => {
            await applyTheme(page, theme);
            expect(await page.evaluate(name => document.body.classList.contains(name), theme)).toBe(true);

            const
                inlineToolbar = page.locator('#tab-ui-inline > .neo-tab-header-toolbar'),
                // Role locators deliberately exclude the aria-hidden gated action. The concrete
                // action root is the geometry carrier this assertion needs to observe while quiet.
                gatedAction   = inlineToolbar.locator('.neo-toolbar-action[aria-label="pin"]'),
                closeAction   = inlineToolbar.locator('.neo-toolbar-action[aria-label="close"]'),
                ordinary     = page.locator('#tab-ui-ordinary-toolbar .neo-toolbar-action');

            // A gated action is collapsed OUT of the DOM while quiet, so there is no node and no
            // box. The superseded contract preserved the box and left a hole in the rail between
            // the actions actually on offer; revealing an action now grows the cluster instead of
            // filling a slot that was already paid for.
            await expect(gatedAction, 'a gated action occupies no space: it has no node').toHaveCount(0);

            await inlineToolbar.locator('.neo-tab-header-button').first().focus();
            await expect(gatedAction).not.toHaveClass(/neo-toolbar-action-context-inactive/);
            await expect(gatedAction).toBeVisible();
            await expect(closeAction).toBeVisible();

            const exposedBox = await gatedAction.boundingBox();

            expect(exposedBox, 'revealing it gives it a box').not.toBeNull();

            const measured = {
                default   : await readVariant(page, 'tab-ui-default'),
                inline    : await readVariant(page, 'tab-ui-inline'),
                null      : await readVariant(page, 'tab-ui-null'),
                standalone: await readVariant(page, 'tab-ui-standalone')
            };

            const expectedDefaultClasses = [
                'neo-flex-align-stretch',
                'neo-flex-container',
                'neo-flex-direction-column',
                'neo-flex-pack-start',
                'neo-flex-wrap-nowrap',
                'neo-tab-container',
                'neo-tab-container-plain',
                'neo-top'
            ];

            expect(measured.default.cls.filter(cls => !cls.startsWith('neo-theme-')).sort())
                .toEqual(expectedDefaultClasses);
            expect(measured.null.cls.filter(cls => !cls.startsWith('neo-theme-')).sort())
                .toEqual(expectedDefaultClasses);
            expect(measured.null.cls).not.toContain('neo-tab-container-inline');
            expect(measured.null.cls).not.toContain('neo-tab-container-standalone');
            expect(measured.inline.cls).toContain('neo-tab-container-inline');
            expect(measured.standalone.cls).toContain('neo-tab-container-standalone');

            for (const variant of ['default', 'inline', 'null', 'standalone']) {
                expect(measured[variant].pressed, `${variant}'s first tab button is the active one`).toBe(true)
            }

            for (const variant of ['inline', 'null', 'standalone']) {
                expect(measured[variant]).toMatchObject({
                    ...EXPECTED[theme][variant],
                    textColor: EXPECTED[theme].pressedTextColor
                })
            }

            expect(measured.default).toMatchObject({
                ...EXPECTED[theme].null,
                textColor: EXPECTED[theme].pressedTextColor
            });
            expect(await readDomSignature(page, 'tab-ui-null'))
                .toEqual(await readDomSignature(page, 'tab-ui-default'));

            expect(measured.inline.height).not.toBe(measured.standalone.height);
            expect(measured.inline.radius).not.toBe(measured.standalone.radius);

            const
                restChrome     = await readActionChrome(closeAction),
                ordinaryChrome = await readActionChrome(ordinary);

            expect(restChrome).toMatchObject({
                backgroundColor: 'rgba(0, 0, 0, 0)',
                backgroundImage: 'none',
                height         : EXPECTED[theme].actionSize,
                padding        : '0px',
                width          : EXPECTED[theme].actionSize
            });
            expect(ordinaryChrome.padding, 'ordinary toolbar actions keep stock button chrome')
                .not.toBe('0px');

            // The inline header's band. The neo themes paint a flat semantic surface with an inset
            // hairline; the classic families paint their own header grey and carry no hairline, so
            // separation there stays the content border. Neither paints a gradient any more.
            //
            // The classic branch used to assert `transparent`, which was the VALUE those families
            // happened to state rather than the property this arm exists for. `flat` is the property
            // — a ground, no hairline — and it is what still distinguishes the two families.
            expect(measured.inline.backgroundImage, 'no theme paints the inline header as a gradient').toBe('none');

            if (EXPECTED[theme].band === 'surface') {
                expect(measured.inline.backgroundColor, 'the inline header is a theme surface').not.toBe('rgba(0, 0, 0, 0)');
                expect(measured.inline.boxShadow, 'with a hairline under it').toContain('inset')
            } else {
                expect(measured.inline.backgroundColor, 'a classic family gives the header its own ground').not.toBe('rgba(0, 0, 0, 0)');
                expect(measured.inline.boxShadow, 'and no hairline — the content border carries the separation').toBe('none')
            }

            expect(measured.null.boxShadow, 'the hairline belongs to the inline variant alone').toBe('none');

            await closeAction.hover();
            expect((await readActionChrome(closeAction)).backgroundColor)
                .not.toBe('rgba(0, 0, 0, 0)');

            await testInfo.attach(`${theme}-tab-ui-comparison.json`, {
                body       : Buffer.from(JSON.stringify({measured, ordinaryChrome, restChrome}, null, 2)),
                contentType: 'application/json'
            });
            await testInfo.attach(`${theme}-tab-ui-comparison.png`, {
                body       : await page.screenshot({clip: {height: 260, width: 1180, x: 0, y: 0}}),
                contentType: 'image/png'
            })
        })
    }

    /**
     * A fifth engine theme builds with no `tab/` directory at all: `theme-cyberpunk` declares none of
     * the `--tab-button-*` tokens. The tab title's weight rule outranks the button rule by
     * specificity, so an undefined weight token would make that declaration invalid and hand the
     * title the document's inherited weight — a regression no four-theme matrix can see. The
     * consumption-site fallback is what keeps such a theme at the button family's weight, for every
     * variant, exactly as before the token existed.
     */
    test('a theme without tab tokens keeps the button family\'s title weight through the fallback', async ({page}) => {
        await page.evaluate(async hrefs => {
            for (const href of hrefs) {
                const link = document.createElement('link');

                link.rel  = 'stylesheet';
                link.href = href;

                await new Promise((resolve, reject) => {
                    link.onload  = resolve;
                    link.onerror = () => reject(new Error(`stylesheet did not load: ${href}`));
                    document.head.appendChild(link)
                })
            }
        }, [
            '/dist/development/css/theme-cyberpunk/button/Base.css',
            '/dist/development/css/theme-cyberpunk/toolbar/Base.css'
        ]);

        await applyTheme(page, 'neo-theme-cyberpunk');

        const tokens = await page.evaluate(() => {
            const text  = document.querySelector('#tab-ui-null .neo-tab-header-button .neo-button-text'),
                  style = getComputedStyle(text);

            return {
                buttonWeight: style.getPropertyValue('--neo-button-text-font-weight').trim(),
                tabWeight   : style.getPropertyValue('--neo-tab-button-text-font-weight').trim()
            }
        });

        // The precondition that makes this arm mean anything: the theme really declares no tab
        // weight token, while it does declare the button family's.
        expect(tokens.tabWeight, 'cyberpunk declares no tab title weight token').toBe('');
        expect(tokens.buttonWeight, 'and does declare the button weight').toBe('600');

        for (const variant of ['null', 'inline', 'standalone']) {
            const measured = await readVariant(page, `tab-ui-${variant}`);

            expect(measured.fontWeight, `${variant}: the title keeps the button family's weight`).toBe('600')
        }
    });

    test('the inline header hooks are theme-valued, the image hook overridable, and none of it leaks to ui:null', async ({page}) => {
        await applyTheme(page, 'neo-theme-neo-light');

        const before = {
            default: await readVariant(page, 'tab-ui-default'),
            inline : await readVariant(page, 'tab-ui-inline'),
            nested : await readVariant(page, 'tab-ui-nested-null'),
            null   : await readVariant(page, 'tab-ui-null')
        };

        // Theme-valued: the inline header is a flat surface with a hairline and no gradient …
        expect(before.default.backgroundImage).toBe('none');
        expect(before.inline.backgroundImage, 'the theme values the image hook none').toBe('none');
        expect(before.inline.backgroundColor, 'the theme values the surface hook').not.toBe('rgba(0, 0, 0, 0)');
        expect(before.inline.boxShadow, 'the theme values the hairline hook').toContain('inset');
        // … and a nested ui:null header inside the inline container inherits the tokens as CSS
        // variables but not the paint: the direct-child variant selector is the only consumer.
        expect(before.nested).toMatchObject({
            backgroundImage: 'none',
            boxShadow      : 'none',
            height         : '48px',
            radius         : '8px'
        });
        expect(before.null.backgroundImage).toBe('none');
        expect(before.null.boxShadow).toBe('none');

        const after = await page.evaluate(() => {
            const gradient = 'linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))';

            // A consumer root is the broadest supported owner. The direct-child selector must paint
            // the inline header but neither a sibling nor a nested ui:null header.
            document.body.style.setProperty('--neo-tab-header-inline-background-image', gradient);

            return {
                default: getComputedStyle(document.querySelector('#tab-ui-default > .neo-tab-header-toolbar')).backgroundImage,
                inline : getComputedStyle(document.querySelector('#tab-ui-inline > .neo-tab-header-toolbar')).backgroundImage,
                nested : getComputedStyle(document.querySelector('#tab-ui-nested-null > .neo-tab-header-toolbar')).backgroundImage,
                null   : getComputedStyle(document.querySelector('#tab-ui-null > .neo-tab-header-toolbar')).backgroundImage
            }
        });

        expect(after.default).toBe('none');
        expect(after.inline).toContain('linear-gradient');
        expect(after.nested).toBe('none');
        expect(after.null).toBe('none')
    });

    for (const position of ['top-end', 'top-start', 'bottom-end', 'bottom-start']) {
        test(`a tab badge at ${position} stands beside its label inside the tab`, async ({page}) => {
            await applyTheme(page, 'neo-theme-light');

            await page.evaluate(async position => {
                const id = document.querySelector('#tab-ui-null .neo-tab-header-button').id;

                await Neo.worker.App.setConfigs({id, badgePosition: position, badgeText: '3'})
            }, position);

            await page.waitForSelector('#tab-ui-null .neo-tab-header-button .neo-button-badge');

            const box = await page.evaluate(() => {
                const rect  = selector => document.querySelector(`#tab-ui-null .neo-tab-header-button ${selector}`).getBoundingClientRect(),
                      tab   = document.querySelector('#tab-ui-null .neo-tab-header-button').getBoundingClientRect(),
                      badge = rect('.neo-button-badge'),
                      label = rect('.neo-button-text');

                return {
                    badge: {bottom: badge.bottom, left: badge.left, right: badge.right, top: badge.top},
                    label: {left: label.left, right: label.right},
                    tab  : {bottom: tab.bottom, left: tab.left, right: tab.right, top: tab.top}
                }
            });

            const gap = position.endsWith('start') ? box.label.left - box.badge.right : box.badge.left - box.label.right;

            expect(box.badge.top,    'inside the tab, top').toBeGreaterThanOrEqual(box.tab.top);
            expect(box.badge.bottom, 'inside the tab, bottom').toBeLessThanOrEqual(box.tab.bottom);
            expect(box.badge.left,   'inside the tab, left').toBeGreaterThanOrEqual(box.tab.left);
            expect(box.badge.right,  'inside the tab, right').toBeLessThanOrEqual(box.tab.right);
            expect(gap, 'no overlap with the label').toBeGreaterThanOrEqual(0);
            expect(gap, 'at most 8px beside the label').toBeLessThanOrEqual(8)
        })
    }

    for (const iconPosition of ['end', 'top', 'bottom']) {
        for (const position of ['top-end', 'top-start', 'bottom-end', 'bottom-start']) {
            test(`a tab badge at ${position} with iconPosition=${iconPosition} sits inside the tab without overlapping`, async ({page}) => {
                await applyTheme(page, 'neo-theme-light');

                await page.evaluate(async ({iconPosition, position}) => {
                    const id = document.querySelector('#tab-ui-null .neo-tab-header-button').id;

                    await Neo.worker.App.setConfigs({
                        id,
                        badgePosition: position,
                        badgeText    : '3',
                        iconCls      : 'fa fa-home',
                        iconPosition
                    })
                }, {iconPosition, position});

                await page.waitForSelector('#tab-ui-null .neo-tab-header-button .neo-button-badge');

                const box = await page.evaluate(() => {
                    const rect  = selector => document.querySelector(`#tab-ui-null .neo-tab-header-button ${selector}`).getBoundingClientRect(),
                          tab   = document.querySelector('#tab-ui-null .neo-tab-header-button').getBoundingClientRect(),
                          badge = rect('.neo-button-badge'),
                          label = rect('.neo-button-text'),
                          icon  = rect('.neo-button-glyph');

                    return {
                        badge: {bottom: badge.bottom, left: badge.left, right: badge.right, top: badge.top},
                        icon : {bottom: icon.bottom, left: icon.left, right: icon.right, top: icon.top},
                        label: {bottom: label.bottom, left: label.left, right: label.right, top: label.top},
                        tab  : {bottom: tab.bottom, left: tab.left, right: tab.right, top: tab.top}
                    }
                });

                const overlaps = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);

                expect(box.badge.top,    'inside the tab, top').toBeGreaterThanOrEqual(box.tab.top);
                expect(box.badge.bottom, 'inside the tab, bottom').toBeLessThanOrEqual(box.tab.bottom);
                expect(box.badge.left,   'inside the tab, left').toBeGreaterThanOrEqual(box.tab.left);
                expect(box.badge.right,  'inside the tab, right').toBeLessThanOrEqual(box.tab.right);
                expect(overlaps(box.badge, box.label), 'no overlap with label').toBe(false);
                expect(overlaps(box.badge, box.icon),  'no overlap with icon').toBe(false);

                const tabCenterX   = (box.tab.left + box.tab.right) / 2;
                const badgeCenterX = (box.badge.left + box.badge.right) / 2;

                if (position.endsWith('start')) {
                    expect(badgeCenterX, 'badge on start side').toBeLessThan(tabCenterX)
                } else {
                    expect(badgeCenterX, 'badge on end side').toBeGreaterThan(tabCenterX)
                }
            })
        }
    }

    for (const iconPosition of ['top', 'bottom']) {
        for (const position of ['top-end', 'top-start', 'bottom-end', 'bottom-start']) {
            for (const dir of ['ltr', 'rtl']) {
                test(`short-label tab badge at ${position} with iconPosition=${iconPosition} (${dir}) stays inside the tab`, async ({page}) => {
                    await applyTheme(page, 'neo-theme-light');

                    await page.evaluate(async ({dir, iconPosition, position}) => {
                        document.documentElement.dir = dir;
                        const id = document.querySelector('#tab-ui-null .neo-tab-header-button').id;

                        await Neo.worker.App.setConfigs({
                            id,
                            badgePosition: position,
                            badgeText    : 'New',
                            iconCls      : 'fa fa-user',
                            iconPosition,
                            text         : 'Tab'
                        })
                    }, {dir, iconPosition, position});

                    await page.waitForSelector('#tab-ui-null .neo-tab-header-button .neo-button-badge');

                    const box = await page.evaluate(() => {
                        const rect  = selector => document.querySelector(`#tab-ui-null .neo-tab-header-button ${selector}`).getBoundingClientRect(),
                              tab   = document.querySelector('#tab-ui-null .neo-tab-header-button').getBoundingClientRect(),
                              badge = rect('.neo-button-badge'),
                              label = rect('.neo-button-text'),
                              icon  = rect('.neo-button-glyph');

                        return {
                            badge: {bottom: badge.bottom, left: badge.left, right: badge.right, top: badge.top},
                            icon : {bottom: icon.bottom, left: icon.left, right: icon.right, top: icon.top},
                            label: {bottom: label.bottom, left: label.left, right: label.right, top: label.top},
                            tab  : {bottom: tab.bottom, left: tab.left, right: tab.right, top: tab.top}
                        }
                    });

                    const overlaps = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);

                    expect(box.badge.top,    'inside the tab, top').toBeGreaterThanOrEqual(box.tab.top);
                    expect(box.badge.bottom, 'inside the tab, bottom').toBeLessThanOrEqual(box.tab.bottom);
                    expect(box.badge.left,   'inside the tab, left').toBeGreaterThanOrEqual(box.tab.left);
                    expect(box.badge.right,  'inside the tab, right').toBeLessThanOrEqual(box.tab.right);
                    expect(overlaps(box.badge, box.label), 'no overlap with label').toBe(false);
                    expect(overlaps(box.badge, box.icon),  'no overlap with icon').toBe(false)
                })
            }
        }
    }

    test('a runtime ui change replaces the previous modifier class', async ({page}) => {
        const root = page.locator('#tab-ui-inline');

        await expect(root).toHaveClass(/neo-tab-container-inline/);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, ui: 'standalone'}), 'tab-ui-inline');

        await expect(root).toHaveClass(/neo-tab-container-standalone/);
        await expect(root).not.toHaveClass(/neo-tab-container-inline/);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, ui: null}), 'tab-ui-inline');

        await expect(root).not.toHaveClass(/neo-tab-container-inline|neo-tab-container-standalone/)
    })
});
