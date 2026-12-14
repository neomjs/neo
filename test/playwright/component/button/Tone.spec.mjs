import {test, expect}    from '@playwright/test';
import {toRgb}           from '../../util/srgb.mjs';
import {themeSheetHrefs} from '../../util/themeSheets.mjs';

/**
 * @summary Verifies `Neo.button.Base#tone_` computed paint across appearances, override ladder, disabled
 * separation, `ntype`-subclass fill parity, and the 6-theme no-accent/brand computed-colour arm across rest,
 * hover, active, and pressed states.
 */

const DEVIATING_THEMES = [
          'neo-theme-ada-light',
          'neo-theme-ada-dark',
          'neo-theme-dark',
          'neo-theme-cyberpunk',
          'neo-theme-mnemosyne-dark',
          'neo-theme-overprint-light',
          'neo-theme-overprint-dark',
          'neo-theme-sophie-dark'
      ],
      CORE_THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-material-dark'],
      ALL_THEMES  = [...CORE_THEMES, ...DEVIATING_THEMES],
      UIS         = [null, 'primary', 'secondary', 'ghost', 'tertiary'],
      TONES       = ['danger', 'warning', 'success', 'info'];

let componentIds = [];

const loadThemeStylesheets = page => page.evaluate(async hrefs => {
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
}, themeSheetHrefs(ALL_THEMES, ['button.Base']));

const applyTheme = (page, theme) => page.evaluate(name => {
    for (const element of [document.body, document.documentElement]) {
        element.classList.forEach(cls => cls.startsWith('neo-theme-') && element.classList.remove(cls))
    }

    document.body.classList.add(name)
}, theme);

async function createInstance(page, config) {
    const result = await page.evaluate(cfg => Neo.worker.App.createNeoInstance(cfg), {
        importPath: '../button/Base.mjs',
        ntype     : 'button',
        parentId  : 'component-test-viewport',
        text      : 'Action',
        ...config
    });

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`)
    }

    componentIds.push(result.id);
    await expect(page.locator(`#${result.id}`)).toBeVisible();

    return result.id
}

const readRoleColors = (page, roleNames) => page.evaluate(names => {
    const probe = document.createElement('div');
    document.body.appendChild(probe);

    const out = {};

    for (const name of names) {
        probe.style.color = `var(${name})`;
        out[name] = getComputedStyle(probe).color
    }

    probe.remove();
    return out
}, roleNames).then(map => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, toRgb(v)])));

const readPaint = (page, id) => page.evaluate(buttonId => {
    const button = document.getElementById(buttonId),
          style  = getComputedStyle(button),
          textEl = button.querySelector('.neo-button-text'),
          iconEl = button.querySelector('.neo-button-glyph');

    return {
        backgroundColor    : style.backgroundColor,
        backgroundImage    : style.backgroundImage,
        borderBottomColor  : style.borderBottomColor,
        borderBottomWidth  : style.borderBottomWidth,
        borderLeftColor    : style.borderLeftColor,
        borderLeftWidth    : style.borderLeftWidth,
        borderRightColor   : style.borderRightColor,
        borderRightWidth   : style.borderRightWidth,
        borderTopColor     : style.borderTopColor,
        borderTopWidth     : style.borderTopWidth,
        glyphColor         : iconEl ? getComputedStyle(iconEl).color : null,
        opacity            : style.opacity,
        textColor          : textEl ? getComputedStyle(textEl).color : null,
        textDecorationColor: style.textDecorationColor,
        textDecorationLine : style.textDecorationLine
    }
}, id).then(paint => ({
    ...paint,
    backgroundColor    : toRgb(paint.backgroundColor),
    borderBottomColor  : toRgb(paint.borderBottomColor),
    borderLeftColor    : toRgb(paint.borderLeftColor),
    borderRightColor   : toRgb(paint.borderRightColor),
    borderTopColor     : toRgb(paint.borderTopColor),
    glyphColor         : paint.glyphColor ? toRgb(paint.glyphColor) : null,
    textColor          : paint.textColor ? toRgb(paint.textColor) : null,
    textDecorationColor: toRgb(paint.textDecorationColor)
}));

test.describe('Neo.button.Base#tone_ rendered contract', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await loadThemeStylesheets(page);
        await applyTheme(page, 'neo-theme-neo-light')
    });

    test.afterEach(async ({page}) => {
        await page.mouse.up().catch(() => {});
        await page.mouse.move(0, 0);

        for (const id of componentIds) {
            await page.evaluate(buttonId => Neo.worker.App.destroyNeoInstance(buttonId), id)
        }

        componentIds = [];

        await page.evaluate(() => document.getElementById('component-test-viewport')?.removeAttribute('style'))
    });

    test('ActionButton, ToggleOperatorsButton, and AddColumnButton preserve untoned paint, paint filled on toned primary, and restore on clear', async ({page}) => {
        const roles = await readRoleColors(page, [
            '--neo-color-background-accent',
            '--neo-color-background-danger',
            '--neo-color-border-danger',
            '--neo-color-text-danger',
            '--neo-color-text-on-danger'
        ]);

        // 1. Default Gantt AddColumnButton (ui: 'ghost', tone: null): untoned fallback keeps bordered button skin
        const defaultGanttId = await createInstance(page, {
                  importPath: '../gantt/AddColumnButton.mjs',
                  ntype     : 'gantt-add-column-button',
                  text      : 'Add column'
              }),
              defaultGanttBase  = await readPaint(page, defaultGanttId),
              defaultGanttClass = await page.locator(`#${defaultGanttId}`).getAttribute('class');

        expect(defaultGanttClass, 'untoned default AddColumnButton omits neo-button-ghost').not.toContain('neo-button-ghost');
        expect(defaultGanttBase.borderTopWidth, 'untoned default AddColumnButton keeps ordinary button border').not.toBe('0px');

        await page.evaluate(id => Neo.worker.App.setConfigs({id, tone: 'danger'}), defaultGanttId);
        await expect.poll(() => readPaint(page, defaultGanttId)).toMatchObject({
            borderTopWidth: '0px',
            textColor     : roles['--neo-color-text-danger']
        });

        await page.evaluate(id => Neo.worker.App.setConfigs({id, ui: 'primary'}), defaultGanttId);
        await expect.poll(() => readPaint(page, defaultGanttId)).toMatchObject({
            backgroundColor: roles['--neo-color-background-danger'],
            backgroundImage: 'none',
            textColor      : roles['--neo-color-text-on-danger']
        });

        await page.evaluate(id => Neo.worker.App.setConfigs({id, tone: null, ui: 'ghost'}), defaultGanttId);
        await expect.poll(() => readPaint(page, defaultGanttId)).toEqual(defaultGanttBase);
        expect(await page.locator(`#${defaultGanttId}`).getAttribute('class')).not.toContain('neo-button-ghost');

        // 2. Untoned ui: 'primary' on all three opted-in subclasses -> toned danger primary -> swap ui -> clear tone
        const specs = [
            {importPath: '../toolbar/ActionButton.mjs',         ntype: 'toolbar-action-button',        text: 'Delete', ui: 'primary'},
            {importPath: '../filter/ToggleOperatorsButton.mjs', ntype: 'filter-toggleoperatorsbutton',                 ui: 'primary'},
            {importPath: '../gantt/AddColumnButton.mjs',        ntype: 'gantt-add-column-button',      text: 'Remove', ui: 'primary'}
        ];

        for (const spec of specs) {
            const id          = await createInstance(page, spec),
                  untonedBase = await readPaint(page, id),
                  untonedCls  = await page.locator(`#${id}`).getAttribute('class');

            expect(untonedCls, `${spec.ntype} untoned primary omits neo-button-primary`).not.toContain('neo-button-primary');
            expect(untonedBase.backgroundColor, `${spec.ntype} untoned primary does not gain accent primary fill`).not.toBe(roles['--neo-color-background-accent']);

            await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, tone: 'danger'}), id);
            await expect.poll(() => readPaint(page, id)).toMatchObject({
                backgroundColor: roles['--neo-color-background-danger'],
                backgroundImage: 'none',
                textColor      : roles['--neo-color-text-on-danger']
            });

            await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, ui: 'secondary'}), id);
            await expect.poll(() => readPaint(page, id)).toMatchObject({
                borderTopColor: roles['--neo-color-border-danger'],
                textColor     : roles['--neo-color-text-danger']
            });

            await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, tone: null, ui: 'primary'}), id);
            await expect.poll(() => readPaint(page, id)).toEqual(untonedBase);
            expect(await page.locator(`#${id}`).getAttribute('class'), `${spec.ntype} cleared primary omits neo-button-primary`).not.toContain('neo-button-primary')
        }
    });

    test('honors the published override ladder: inline --neo-button-* > ancestor --neo-button-tone-<T>-* > ADR 0044 role', async ({page}) => {
        const roles = await readRoleColors(page, [
            '--neo-color-background-danger',
            '--neo-color-background-warning',
            '--neo-color-text-danger',
            '--neo-color-text-on-danger',
            '--neo-color-border-danger'
        ]);

        const dangerPrimary   = await createInstance(page, {text: 'Danger',  tone: 'danger',  ui: 'primary'}),
              dangerSecondary = await createInstance(page, {text: 'Outline', tone: 'danger',  ui: 'secondary'}),
              warningPrimary  = await createInstance(page, {text: 'Warn',    tone: 'warning', ui: 'primary'});

        // Tier 3: semantic status role default
        expect((await readPaint(page, dangerPrimary)).backgroundColor).toBe(roles['--neo-color-background-danger']);
        expect((await readPaint(page, dangerPrimary)).textColor).toBe(roles['--neo-color-text-on-danger']);
        expect((await readPaint(page, dangerSecondary)).textColor).toBe(roles['--neo-color-text-danger']);
        expect((await readPaint(page, dangerSecondary)).borderTopColor).toBe(roles['--neo-color-border-danger']);
        expect((await readPaint(page, warningPrimary)).backgroundColor).toBe(roles['--neo-color-background-warning']);

        // Tier 2: Ancestor --neo-button-tone-danger-* overrides danger only
        await page.evaluate(() => {
            const vp = document.getElementById('component-test-viewport');
            vp.style.setProperty('--neo-button-tone-danger-background-color', 'rgb(11, 22, 33)');
            vp.style.setProperty('--neo-button-tone-danger-color', 'rgb(44, 55, 66)')
        });

        expect((await readPaint(page, dangerPrimary)).backgroundColor).toBe('rgb(11, 22, 33)');
        expect((await readPaint(page, dangerSecondary)).textColor).toBe('rgb(44, 55, 66)');
        expect((await readPaint(page, warningPrimary)).backgroundColor, 'warning ignores danger hook').toBe(roles['--neo-color-background-warning']);

        // Tier 1: Inline generic --neo-button-* beats ancestor tone hook
        const inlineOverride = await createInstance(page, {
            style: {'--neo-button-background-color': 'rgb(77, 88, 99)', '--neo-button-color': 'rgb(100, 110, 120)'},
            text : 'Inline',
            tone : 'danger',
            ui   : 'primary'
        });

        await expect.poll(() => readPaint(page, inlineOverride)).toMatchObject({
            backgroundColor: 'rgb(77, 88, 99)',
            textColor      : 'rgb(100, 110, 120)'
        })
    });

    test('disabled toned buttons retain disabled surface/border/ink separation from active toned buttons', async ({page}) => {
        for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-material-dark', 'neo-theme-cyberpunk']) {
            await applyTheme(page, theme);

            for (const ui of UIS) {
                const activeId          = await createInstance(page, {iconCls: 'fa fa-trash', text: 'Delete', tone: 'danger', ui}),
                      disabledTonedId   = await createInstance(page, {disabled: true, iconCls: 'fa fa-trash', text: 'Delete', tone: 'danger', ui}),
                      disabledUntonedId = await createInstance(page, {disabled: true, iconCls: 'fa fa-trash', text: 'Delete', ui});

                const activePaint          = await readPaint(page, activeId),
                      disabledTonedPaint   = await readPaint(page, disabledTonedId),
                      disabledUntonedPaint = await readPaint(page, disabledUntonedId);

                expect(disabledTonedPaint.textColor, `${theme} ${ui} disabled toned matches disabled text`).toBe(disabledUntonedPaint.textColor);
                expect(disabledTonedPaint.glyphColor, `${theme} ${ui} disabled toned matches disabled glyph`).toBe(disabledUntonedPaint.glyphColor);
                expect(disabledTonedPaint.backgroundColor, `${theme} ${ui} disabled toned matches disabled bg`).toBe(disabledUntonedPaint.backgroundColor);
                expect(disabledTonedPaint.borderTopColor, `${theme} ${ui} disabled toned matches disabled border`).toBe(disabledUntonedPaint.borderTopColor);

                // Must remain visually distinct from active toned button
                const differs = disabledTonedPaint.backgroundColor !== activePaint.backgroundColor
                    || disabledTonedPaint.textColor !== activePaint.textColor
                    || disabledTonedPaint.borderTopColor !== activePaint.borderTopColor
                    || disabledTonedPaint.opacity !== activePaint.opacity;

                expect(differs, `${theme} ${ui} disabled toned must differ from active toned`).toBe(true)
            }

            for (const id of componentIds) {
                await page.evaluate(buttonId => Neo.worker.App.destroyNeoInstance(buttonId), id)
            }

            componentIds = []
        }
    });

    test('clearing tone back to null restores exact untoned appearance', async ({page}) => {
        for (const theme of ['neo-theme-neo-light', 'neo-theme-dark', 'neo-theme-cyberpunk']) {
            await applyTheme(page, theme);

            for (const ui of UIS) {
                const id       = await createInstance(page, {iconCls: 'fa fa-trash', text: 'Delete', ui}),
                      baseline = await readPaint(page, id);

                await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, tone: 'danger'}), id);
                await expect.poll(async () => {
                    const p = await readPaint(page, id);
                    return p.backgroundColor !== baseline.backgroundColor || p.textColor !== baseline.textColor || p.borderTopColor !== baseline.borderTopColor
                }).toBe(true);

                await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, tone: null}), id);
                await expect.poll(() => readPaint(page, id)).toEqual(baseline)
            }

            for (const id of componentIds) {
                await page.evaluate(buttonId => Neo.worker.App.destroyNeoInstance(buttonId), id)
            }

            componentIds = []
        }
    });

    for (const theme of DEVIATING_THEMES) {
        test(`${theme}: 6-theme no-accent/brand arm holds across all appearances and rest/hover/active/pressed states`, async ({page}) => {
            await applyTheme(page, theme);

            const roleNames = [
                '--neo-color-background-accent',
                '--neo-color-background-accent-hover',
                '--neo-color-background-accent-active',
                '--neo-color-background-accent-subtle',
                '--neo-color-background-brand',
                '--neo-color-background-brand-hover',
                '--neo-color-background-brand-active',
                '--neo-color-background-brand-subtle',
                '--neo-color-background-selected',
                '--neo-color-border-accent',
                '--neo-color-border-accent-hover',
                '--neo-color-text-accent',
                '--neo-color-text-brand',
                ...TONES.flatMap(t => [
                    `--neo-color-background-${t}`,
                    `--neo-color-background-${t}-hover`,
                    `--neo-color-background-${t}-active`,
                    `--neo-color-background-${t}-subtle`,
                    `--neo-color-border-${t}`,
                    `--neo-color-text-${t}`,
                    `--neo-color-text-on-${t}`
                ])
            ];

            const roles = await readRoleColors(page, roleNames);

            const accentBrandSet = new Set([
                roles['--neo-color-background-accent'],
                roles['--neo-color-background-accent-hover'],
                roles['--neo-color-background-accent-active'],
                roles['--neo-color-background-accent-subtle'],
                roles['--neo-color-background-brand'],
                roles['--neo-color-background-brand-hover'],
                roles['--neo-color-background-brand-active'],
                roles['--neo-color-background-brand-subtle'],
                roles['--neo-color-background-selected'],
                roles['--neo-color-border-accent'],
                roles['--neo-color-border-accent-hover'],
                roles['--neo-color-text-accent'],
                roles['--neo-color-text-brand']
            ]);

            const assertState = (paint, ui, tone, state) => {
                const ctx    = `${theme} ui=${ui || 'null'} tone=${tone} state=${state}`,
                      bg     = roles[`--neo-color-background-${tone}`],
                      bgHov  = roles[`--neo-color-background-${tone}-hover`],
                      bgAct  = roles[`--neo-color-background-${tone}-active`],
                      bgSub  = roles[`--neo-color-background-${tone}-subtle`],
                      border = roles[`--neo-color-border-${tone}`],
                      ink    = roles[`--neo-color-text-${tone}`],
                      onInk  = roles[`--neo-color-text-on-${tone}`];

                expect(paint.backgroundImage, `${ctx}: background-image must be none`).toBe('none');

                if (ui === 'primary') {
                    const expectedBg = state === 'rest' ? bg : state === 'hover' ? bgHov : bgAct;
                    expect(paint.backgroundColor, `${ctx}: bg`).toBe(expectedBg);
                    expect(paint.textColor, `${ctx}: text`).toBe(onInk);
                    expect(paint.glyphColor, `${ctx}: glyph`).toBe(onInk);
                    expect(paint.borderTopWidth, `${ctx}: borderless primary`).toBe('0px');
                    expect(paint.borderRightWidth, `${ctx}: borderless primary`).toBe('0px');
                    expect(paint.borderBottomWidth, `${ctx}: borderless primary`).toBe('0px');
                    expect(paint.borderLeftWidth, `${ctx}: borderless primary`).toBe('0px')
                } else if (ui === 'ghost') {
                    const expectedBg  = state === 'rest' ? 'rgba(0, 0, 0, 0)' : state === 'pressed' ? bg : bgSub,
                          expectedInk = state === 'pressed' ? onInk : ink;

                    expect(paint.backgroundColor, `${ctx}: bg`).toBe(expectedBg);
                    expect(paint.textColor, `${ctx}: text`).toBe(expectedInk);
                    expect(paint.glyphColor, `${ctx}: glyph`).toBe(expectedInk);
                    expect(paint.borderTopWidth, `${ctx}: borderless ghost`).toBe('0px');
                    expect(paint.borderRightWidth, `${ctx}: borderless ghost`).toBe('0px');
                    expect(paint.borderBottomWidth, `${ctx}: borderless ghost`).toBe('0px');
                    expect(paint.borderLeftWidth, `${ctx}: borderless ghost`).toBe('0px')
                } else if (ui === 'tertiary') {
                    const expectedBg  = state === 'pressed' ? bg : 'rgba(0, 0, 0, 0)',
                          expectedInk = state === 'pressed' ? onInk : ink;

                    expect(paint.backgroundColor, `${ctx}: bg`).toBe(expectedBg);
                    expect(paint.textColor, `${ctx}: text`).toBe(expectedInk);
                    expect(paint.glyphColor, `${ctx}: glyph`).toBe(expectedInk);
                    expect(paint.textDecorationColor, `${ctx}: underline color`).toBe(expectedInk);
                    expect(paint.borderTopWidth, `${ctx}: borderless tertiary`).toBe('0px');
                    expect(paint.borderRightWidth, `${ctx}: borderless tertiary`).toBe('0px');
                    expect(paint.borderBottomWidth, `${ctx}: borderless tertiary`).toBe('0px');
                    expect(paint.borderLeftWidth, `${ctx}: borderless tertiary`).toBe('0px')
                } else {
                    const expectedBg = state === 'rest' ? 'rgba(0, 0, 0, 0)' : bgSub;
                    expect(paint.backgroundColor, `${ctx}: bg`).toBe(expectedBg);
                    expect(paint.textColor, `${ctx}: text`).toBe(ink);
                    expect(paint.glyphColor, `${ctx}: glyph`).toBe(ink);
                    expect(paint.borderTopColor, `${ctx}: border-top`).toBe(border);
                    expect(paint.borderRightColor, `${ctx}: border-right`).toBe(border);
                    expect(paint.borderBottomColor, `${ctx}: border-bottom`).toBe(border);
                    expect(paint.borderLeftColor, `${ctx}: border-left`).toBe(border)
                }

                // Explicit no-accent/brand leak guard on danger & success (orthogonal hues in every theme)
                if (tone === 'danger' || tone === 'success') {
                    const painted = [
                        paint.backgroundColor,
                        paint.textColor,
                        paint.glyphColor,
                        ...(paint.borderTopWidth !== '0px' ? [paint.borderTopColor, paint.borderRightColor, paint.borderBottomColor, paint.borderLeftColor] : []),
                        ...(ui === 'tertiary' ? [paint.textDecorationColor] : [])
                    ].filter(c => c && c !== 'rgba(0, 0, 0, 0)');

                    for (const color of painted) {
                        // Exclude tone's own exact roles if a theme's neutral/brand overlaps only white/black;
                        // check non-white/non-black chromatic channels never equal an accent/brand role.
                        if (color !== onInk) {
                            expect(accentBrandSet.has(color), `${ctx}: color ${color} leaked accent/brand role`).toBe(false)
                        }
                    }
                }
            };

            // Verify all 4 tones x 5 uis in rest & pressed, plus interactive hover & active on danger + success
            for (const [uiIndex, ui] of UIS.entries()) {
                const id = await createInstance(page, {
                    iconCls: 'fa fa-circle-exclamation',
                    style  : {left: `${uiIndex * 140}px`, position: 'absolute', top: '20px'},
                    text   : ui || 'default',
                    tone   : 'danger',
                    ui
                });

                for (const tone of TONES) {
                    await page.evaluate(({buttonId, nextTone}) =>
                        Neo.worker.App.setConfigs({id: buttonId, pressed: false, tone: nextTone}),
                    {buttonId: id, nextTone: tone});

                    await expect.poll(async () => {
                        const cls = await page.locator(`#${id}`).getAttribute('class');
                        return cls?.includes(`neo-tone-${tone}`) && !cls?.includes('pressed')
                    }).toBe(true);

                    // 1. Rest
                    await page.mouse.move(0, 0);
                    assertState(await readPaint(page, id), ui, tone, 'rest');

                    // 2. Hover + 3. Active (real Chromium mouse hover & mousedown)
                    if (tone === 'danger' || tone === 'success') {
                        const box = await page.locator(`#${id}`).boundingBox();
                        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                        assertState(await readPaint(page, id), ui, tone, 'hover');

                        await page.mouse.down();
                        assertState(await readPaint(page, id), ui, tone, 'active');
                        await page.mouse.up();
                        await page.mouse.move(0, 0)
                    }

                    // 4. Pressed
                    await page.evaluate(buttonId => Neo.worker.App.setConfigs({id: buttonId, pressed: true}), id);
                    await expect.poll(async () => (await page.locator(`#${id}`).getAttribute('class'))?.includes('pressed')).toBe(true);
                    assertState(await readPaint(page, id), ui, tone, 'pressed')
                }
            }
        })
    }
});
