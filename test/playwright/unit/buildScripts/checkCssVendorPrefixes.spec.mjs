import {expect, test} from '@playwright/test';
import {
    checkCssVendorPrefixes,
    findVendorPrefixOffences
} from '../../../../buildScripts/util/check-css-vendor-prefixes.mjs';

test.describe('check-css-vendor-prefixes', () => {
    test('the live resources/css tree has zero vendor-prefix violations', () => {
        expect(findVendorPrefixOffences()).toEqual([])
    });

    test('rejects vendor-prefixed declarations placed after their unprefixed standard sibling', () => {
        const offences = checkCssVendorPrefixes(`
            .card::before {
                mask                  : linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
                -webkit-mask          : linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
                -webkit-mask-composite: xor;
            }
            .header {
                user-drag        : none;
                -webkit-user-drag: none;
            }
        `, 'fixture.css');

        expect(offences.some(o => o.kind === 'prefix-after-standard' && o.property === '-webkit-mask')).toBe(true);
        expect(offences.some(o => o.kind === 'redundant-prefix'      && o.property === '-webkit-mask')).toBe(true);
        expect(offences.some(o => o.kind === 'redundant-prefix'      && o.property === '-webkit-mask-composite')).toBe(true);
        expect(offences.some(o => o.kind === 'prefix-after-standard' && o.property === '-webkit-user-drag')).toBe(true)
    });

    test('rejects redundant autoprefixer-owned prefixes even without an unprefixed sibling', () => {
        const offences = checkCssVendorPrefixes(`
            .button {
                -webkit-appearance: button;
                -webkit-backdrop-filter: blur(12px);
                -webkit-user-select: none;
                -o-object-fit: cover;
            }
        `, 'fixture.css');

        expect(offences.map(o => o.property).sort()).toEqual([
            '-o-object-fit',
            '-webkit-appearance',
            '-webkit-backdrop-filter',
            '-webkit-user-select'
        ])
    });

    test('rejects all -o-*, -webkit-mask*, and -moz-column-* family members', () => {
        const offences = checkCssVendorPrefixes(`
            .legacy {
                -o-transform: rotate(0);
                -o-border-image: none;
                -webkit-mask-border-mode: alpha;
                -webkit-mask-position-x: 0;
                -moz-column-rule: 1px solid red;
            }
        `, 'fixture.css');

        expect(offences.map(o => o.property).sort()).toEqual([
            '-moz-column-rule',
            '-o-border-image',
            '-o-transform',
            '-webkit-mask-border-mode',
            '-webkit-mask-position-x'
        ]);
        expect(offences.every(o => o.kind === 'redundant-prefix')).toBe(true)
    });

    test('rejects -webkit-appearance on mixed selector lists and non-pseudo selectors', () => {
        const offences = checkCssVendorPrefixes(`
            .x, input::-webkit-slider-thumb {
                -webkit-appearance: none;
            }
            [data-probe="::-webkit-slider-thumb"] {
                -webkit-appearance: none;
            }
            input:not(::-webkit-slider-thumb) {
                -webkit-appearance: none;
            }
            input::-webkit-slider-thumb .child {
                -webkit-appearance: none;
            }
            input::-webkit- {
                -webkit-appearance: none;
            }
            input:-webkit-autofill {
                -webkit-appearance: none;
            }
        `, 'fixture.css');

        expect(offences).toHaveLength(6);
        expect(offences.every(o => o.kind === 'redundant-prefix' && o.property === '-webkit-appearance')).toBe(true)
    });

    test('allows genuinely non-standard vendor properties and genuine WebKit pseudo-elements', () => {
        const offences = checkCssVendorPrefixes(`
            .clamp {
                -webkit-box-orient: vertical;
                -webkit-line-clamp: 3;
                -webkit-box-reflect: below 0 linear-gradient(transparent, #000);
                -webkit-tap-highlight-color: transparent;
                -webkit-touch-callout: none;
                -webkit-font-smoothing: antialiased;
                -webkit-overflow-scrolling: touch;
                -ms-overflow-style: none;
                -webkit-user-drag: none;
                user-drag: none;
            }
            input[type=number] {
                -moz-appearance: textfield;
            }
            input::-webkit-inner-spin-button,
            input[type=range]::-webkit-slider-thumb,
            input[type=range]::-webkit-slider-thumb:hover {
                -webkit-appearance: none;
                &:active {
                    -webkit-appearance: none;
                }
            }
        `, 'fixture.css');

        expect(offences).toEqual([])
    })
});
