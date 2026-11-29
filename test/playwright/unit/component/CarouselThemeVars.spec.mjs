import {test, expect}          from '@playwright/test';
import fs                      from 'node:fs';
import path                    from 'node:path';
import postcss                 from 'postcss';
import {fileURLToPath}         from 'node:url';
import {readThemeDeclarations} from '../../../../buildScripts/util/check-theme-palette.mjs';
import {findSelectorBlocks}    from '../../../../buildScripts/util/check-theme-value-files.mjs';
import flattenCss              from '../../util/flattenCss.mjs';

const
    __dirname = path.dirname(fileURLToPath(import.meta.url)),
    repoRoot  = path.resolve(__dirname, '../../../..'),
    srcPath   = path.join(repoRoot, 'resources/css/src/component/Carousel.css'),
    themes    = [
        {name: 'Classic Light',   selector: ':root .neo-theme-light',        path: path.join(repoRoot, 'resources/css/theme-classic/component/Carousel.css')},
        {name: 'Classic Dark',    selector: ':root .neo-theme-dark',         path: path.join(repoRoot, 'resources/css/theme-classic/component/Carousel.css')},
        {name: 'theme-base',      selector: '[class*="neo-theme-"]',         path: path.join(repoRoot, 'resources/css/theme-base/component/Carousel.css')},
        {name: 'theme-cyberpunk', selector: ':root .neo-theme-cyberpunk',    path: path.join(repoRoot, 'resources/css/theme-cyberpunk/component/Carousel.css')}
    ],
    flat      = file => flattenCss(fs.readFileSync(path.join(repoRoot, 'resources/css', file), 'utf8'));

const extractConsumedTokens = source => new Set(
    [...source.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map(m => m[1])
);

test.describe('Neo.component.Carousel theme variable files', () => {
    test('src/component/Carousel.css consumes only --neo-carousel-* tokens and no foreign component tokens', () => {
        const
            src      = fs.readFileSync(srcPath, 'utf8'),
            consumed = [...extractConsumedTokens(src)].sort();

        expect(consumed).toEqual([
            '--neo-carousel-background-color',
            '--neo-carousel-duration',
            '--neo-carousel-inner-background-color',
            '--neo-carousel-inner-border-radius',
            '--neo-carousel-inner-color',
            '--neo-carousel-transition-timing',
            '--neo-carousel-translate-x',
            '--neo-carousel-translate-y'
        ]);

        expect(src).not.toContain('var(--' + 'carousel-');
        expect(src).not.toContain('--neo-container-');
        expect(src).not.toContain('--neo-button-');
    });

    test('every theme value sheet declares every consumed --carousel-* token with zero nested selectors', () => {
        const
            src      = fs.readFileSync(srcPath, 'utf8'),
            consumed = [...extractConsumedTokens(src)].sort();

        for (const theme of themes) {
            expect(fs.existsSync(theme.path), `${theme.name} Carousel sheet exists`).toBe(true);

            const
                content = postcss.parse(fs.readFileSync(theme.path, 'utf8')),
                rule    = content.nodes.find(node => node.type === 'rule' && node.selector === theme.selector);

            expect(rule, `${theme.name} uses ${theme.selector}`).toBeDefined();
            const defined = rule.nodes.filter(node => node.type === 'decl' && node.prop.startsWith('--neo-carousel-'))
                .map(node => node.prop).sort();

            expect(defined, `${theme.name} defines all consumed --neo-carousel-* tokens`).toEqual(consumed);
            expect(findSelectorBlocks(theme.path), `${theme.name} declares variables only`).toEqual([]);
        }
    });

    test('flattened Cyberpunk and Light theme sheets resolve offscreen slide transform, duration, and inner color intent', () => {
        const
            cyberGlobal = flat('theme-cyberpunk/Global.css'),
            cyberTheme  = flat('theme-cyberpunk/component/Carousel.css'),
            lightTheme  = flat('theme-classic/component/Carousel.css'),
            structural  = flat('src/component/Carousel.css');

        const parseDeclarations = css => {
            const map = new Map();

            for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
                const
                    selector = match[1].trim().replace(/\s+/g, ' '),
                    decls    = new Map();

                for (const raw of match[2].split(';')) {
                    const colon = raw.indexOf(':');
                    if (colon > 0) {
                        decls.set(raw.slice(0, colon).trim(), raw.slice(colon + 1).trim())
                    }
                }

                map.set(selector, {...(map.get(selector) || {}), ...Object.fromEntries(decls)})
            }

            return map
        };

        const resolveTheme = (themeCss, selector, globals = []) => {
            const
                vars        = {...Object.fromEntries(globals), ...parseDeclarations(themeCss).get(selector)},
                structRules = parseDeclarations(structural),
                innerRule   = structRules.get('.neo-carousel .neo-carousel-inner') || {},
                itemRule    = structRules.get('.neo-carousel .neo-carousel-inner .neo-carousel-item') || {},
                offscreen   = structRules.get('.neo-carousel-translate-x-full') || {},
                scopeVars   = {...vars, ...offscreen};

            const resolveExpr = expr => {
                let current = expr;

                for (let depth = 0; depth < 5 && /var\(/.test(current); depth++) {
                    current = current.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/g, (_, name) => {
                        return Object.hasOwn(scopeVars, name) ? scopeVars[name] : `__UNRESOLVED_${name}__`
                    })
                }

                return current
            };

            return {
                duration : resolveExpr(itemRule['transition-duration']),
                innerBg  : resolveExpr(innerRule['background-color']),
                transform: resolveExpr(offscreen.transform || itemRule.transform)
            }
        };

        const cyberpunkRoles = readThemeDeclarations(cyberGlobal).get('neo-theme-cyberpunk');

        expect(resolveTheme(cyberTheme, ':root .neo-theme-cyberpunk', cyberpunkRoles)).toEqual({
            duration : '.7s',
            innerBg  : '#00d2ff',
            transform: 'translate(100%, 0)'
        });
        expect(resolveTheme(lightTheme, ':root .neo-theme-light')).toEqual({
            duration : '.7s',
            innerBg  : '#1c60a0',
            transform: 'translate(100%, 0)'
        });
    });
});
