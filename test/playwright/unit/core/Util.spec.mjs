import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'CoreUtilTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Util           from '../../../../src/core/Util.mjs';

test.describe('Neo.core.Util style helpers', () => {
    test('createStyleObject parses several declarations and ignores a trailing semicolon', () => {
        expect(Util.createStyleObject('width: 10px; opacity: 0.5; background-color: red;')).toEqual({
            width          : '10px',
            opacity        : 0.5,
            backgroundColor: 'red'
        })
    });

    test('createStyleObject keeps a semicolon inside url() parentheses', () => {
        expect(Util.createStyleObject("background-image: url('data:image/png;base64,AAA='); color: red")).toEqual({
            backgroundImage: "url('data:image/png;base64,AAA=')",
            color          : 'red'
        })
    });

    test('createStyleObject splits a declaration at its first colon only', () => {
        expect(Util.createStyleObject("background-image: url('http://example.com/a.png')")).toEqual({
            backgroundImage: "url('http://example.com/a.png')"
        })
    });

    test('createStyleObject camel-cases properties and turns purely numeric values into numbers', () => {
        const style = Util.createStyleObject('z-index: 5; flex: 1; width: 10px');

        expect(style).toEqual({zIndex: 5, flex: 1, width: '10px'});
        expect(style.zIndex).toBe(5);
        expect(style.width).toBe('10px')
    });

    test('createStyles kebab-cases keys and skips null and undefined values', () => {
        expect(Util.createStyles({backgroundColor: 'red', opacity: 0.5, width: null, height: undefined}))
            .toBe('background-color:red;opacity:0.5;')
    });

    test('createStyleObject reverses createStyles', () => {
        const style = {width: '10px', opacity: 0.5, backgroundColor: 'red'};

        expect(Util.createStyleObject(Util.createStyles(style))).toEqual(style)
    });

    test('createStyleObject keeps custom property names as written', () => {
        const style = Util.createStyleObject('--neo-color-focus-ring: red; background-color: blue');

        expect(style).toEqual({'--neo-color-focus-ring': 'red', backgroundColor: 'blue'});
        expect(Util.createStyles(style)).toBe('--neo-color-focus-ring:red;background-color:blue;')
    });

    test('createStyles keeps distinct custom property names apart', () => {
        const style = Util.createStyleObject('--brandTint: red; --brand-tint: blue; background-color: white');

        expect(style).toEqual({'--brandTint': 'red', '--brand-tint': 'blue', backgroundColor: 'white'});
        expect(Util.createStyles(style)).toBe('--brandTint:red;--brand-tint:blue;background-color:white;')
    });

    test('createStyleObject keeps vendor-prefixed property names as written', () => {
        const style = Util.createStyleObject('display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical');

        expect(style).toEqual({display: '-webkit-box', '-webkit-line-clamp': 2, '-webkit-box-orient': 'vertical'});
        expect(Util.createStyles(style)).toBe('display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;')
    });

    test('createStyleObject patterns are static members', () => {
        expect("a: url('x;y'); b: 1".split(Util.styleDeclarationRegEx)).toEqual(["a: url('x;y')", ' b: 1']);
        expect('a: http://x'.split(Util.stylePropertyRegEx)).toEqual(['a', ' http://x', '']);
        expect('z-index'.replace(Util.camelRegEx, (str, letter) => letter.toUpperCase())).toBe('zIndex')
    });

    test('createStyles handles camel-cased vendor-prefixed keys', () => {
        expect(Neo.createStyles({WebkitLineClamp: 2, webkitBoxOrient: 'vertical', MozAppearance: 'none'}))
            .toBe('-webkit-line-clamp:2;-webkit-box-orient:vertical;-moz-appearance:none;')
    });

    test('createStyles preserves dashed and custom properties', () => {
        expect(Neo.createStyles({lineHeight: 1.2, '--my-var': 1, '-webkit-line-clamp': 2, backgroundColor: 'red'}))
            .toBe('line-height:1.2;--my-var:1;-webkit-line-clamp:2;background-color:red;')
    });

    test('decamel and regular style keys retain their fallback behavior', () => {
        expect(Neo.decamel('FooBar')).toBe('foo-bar');
        expect(Neo.createStyles({Color: 'red'})).toBe('color:red;')
    });

    test('styleKeyToCssProperty handles vendor prefixes and fallback keys', () => {
        expect(Neo.styleKeyToCssProperty('WebkitLineClamp')).toBe('-webkit-line-clamp');
        expect(Neo.styleKeyToCssProperty('webkitBoxOrient')).toBe('-webkit-box-orient');
        expect(Neo.styleKeyToCssProperty('MozAppearance')).toBe('-moz-appearance');
        expect(Neo.styleKeyToCssProperty('MsUserSelect')).toBe('-ms-user-select');
        expect(Neo.styleKeyToCssProperty('OObjectFit')).toBe('-o-object-fit');
        expect(Neo.styleKeyToCssProperty('--my-var')).toBe('--my-var');
        expect(Neo.styleKeyToCssProperty('-webkit-line-clamp')).toBe('-webkit-line-clamp');
        expect(Neo.styleKeyToCssProperty('backgroundColor')).toBe('background-color');
        expect(Neo.styleKeyToCssProperty('FooBar')).toBe('foo-bar')
    });
});
