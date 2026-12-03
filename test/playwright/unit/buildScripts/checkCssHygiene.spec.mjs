import {expect, test} from '@playwright/test';
import {
    applyHygieneBaseline,
    checkCssHygiene,
    findHygieneOffences,
    HYGIENE_BASELINE,
    OFFENCE_KINDS,
    SCAN_SURFACE
} from '../../../../buildScripts/util/check-css-hygiene.mjs';

const kinds = offences => offences.map(o => o.kind);

test.describe('check-css-hygiene', () => {
    test('exports the scan surface and every offence kind', () => {
        expect(SCAN_SURFACE).toEqual(['resources/css/**/*.css']);
        expect([...OFFENCE_KINDS].sort()).toEqual([
            'deprecated-clip',
            'double-semicolon',
            'important-custom-property',
            'obsolete-webkit-syntax',
            'sass-percentage-rgb'
        ])
    });

    test('the live resources/css tree has no offence outside the baseline and no stale baseline entry', () => {
        expect(applyHygieneBaseline(findHygieneOffences())).toEqual({offences: [], stale: []})
    });

    test('rejects obsolete WebKit syntax with file:line', () => {
        const offences = checkCssHygiene(`
.a {
    background: -webkit-gradient(linear, left top, left bottom, from(#fff), to(#000));
}
.b {
    height: -webkit-fill-available;
}
.c {
    -webkit-overflow-scrolling: touch;
}
`, 'fixture.css');

        expect(offences.map(o => [o.kind, o.file, o.line])).toEqual([
            ['obsolete-webkit-syntax', 'fixture.css', 3],
            ['obsolete-webkit-syntax', 'fixture.css', 6],
            ['obsolete-webkit-syntax', 'fixture.css', 9]
        ])
    });

    test('accepts modern gradients and -webkit-box-reflect with linear-gradient', () => {
        expect(checkCssHygiene(`
.a {
    -webkit-box-reflect: below 0 linear-gradient(transparent, rgba(0, 0, 0, .3));
    background         : linear-gradient(#fff, #000);
    height             : stretch;
}
`)).toEqual([])
    });

    test('rejects clip: rect(...) and accepts clip-path and clip: auto', () => {
        const offences = checkCssHygiene(`
.a {clip: rect(0 0 0 0);}
.b {clip: RECT(1px, 1px, 1px, 1px);}
.c {clip-path: inset(50%);}
.d {clip: auto;}
`);

        expect(kinds(offences)).toEqual(['deprecated-clip', 'deprecated-clip']);
        expect(offences.map(o => o.line)).toEqual([2, 3])
    });

    test('rejects double semicolons after a declaration and at the start of a block', () => {
        const offences = checkCssHygiene(`
.a {
    padding: .2em .4em;;
    margin : 0;
}
.b {
    ;color: red;
}
.c {
    color: red;
}
.d {
    color: red;;
}
.e {};
`);

        expect(kinds(offences)).toEqual(['double-semicolon', 'double-semicolon', 'double-semicolon', 'double-semicolon']);
        expect(offences.map(o => o.line)).toEqual([3, 7, 13, 15])
    });

    test('rejects !important on --neo-* custom properties only inside theme folders', () => {
        const css = `
:root .neo-theme-light {
    --neo-hljs-line: #cee8fc !important;
    --other-prop   : #cee8fc !important;
    --neo-fine     : #cee8fc;
}
`;

        expect(kinds(checkCssHygiene(css, 'resources/css/theme-classic/util/Fixture.css'))).toEqual(['important-custom-property']);
        expect(checkCssHygiene(css, 'resources/css/src/Fixture.css')).toEqual([]);
        expect(checkCssHygiene('.a {color: red !important}', 'resources/css/theme-classic/Fixture.css')).toEqual([])
    });

    test('rejects high-precision Sass percentage rgb() literals and accepts the rest', () => {
        const offences = checkCssHygiene(`
.a {color: rgb(91.2429971989%, 91.2429971989%, 91.2429971989%);}
.b {color: rgba(10.123%, 0%, 0%, .5);}
.c {color: rgb(50%, 50.5%, 0%);}
.d {color: rgb(12, 34, 56);}
.e {color: #fff;}
`);

        expect(kinds(offences)).toEqual(['sass-percentage-rgb', 'sass-percentage-rgb']);
        expect(offences.map(o => o.line)).toEqual([2, 3])
    });

    test('ignores bad patterns inside comments, strings and url() data', () => {
        expect(checkCssHygiene(`
/* clip: rect(0 0 0 0); -webkit-gradient(linear); padding: 0;; */
.a {
    content   : "clip: rect(0 0 0 0);; -webkit-fill-available rgb(91.2429971989%, 0%, 0%)";
    background: url("data:image/svg+xml;utf8,<svg fill='rgb(91.2429971989%, 0%, 0%)'/>;;");
    color     : red /* ;; */;
}
`, 'resources/css/theme-classic/Fixture.css')).toEqual([])
    });

    test('baseline suppresses a covered file and kind and reports stale entries', () => {
        const
            offences = checkCssHygiene('.a {clip: rect(0 0 0 0);}\n.b {padding: 0;;}', 'fixture.css'),
            baseline = {
                'fixture.css|deprecated-clip'   : 'covered',
                'gone.css|obsolete-webkit-syntax': 'stale',
                'fixture.css|sass-percentage-rgb': 'stale'
            },
            result   = applyHygieneBaseline(offences, baseline);

        expect(kinds(result.offences)).toEqual(['double-semicolon']);
        expect(result.stale).toEqual(['gone.css|obsolete-webkit-syntax', 'fixture.css|sass-percentage-rgb']);
        expect(Object.keys(HYGIENE_BASELINE).every(key => OFFENCE_KINDS.includes(key.split('|')[1]))).toBe(true)
    });
});
