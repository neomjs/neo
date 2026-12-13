import {test, expect}                     from '@playwright/test';
import {collectTypeReferences, parseType} from '../../../../../../buildScripts/docs/parser/typeParser.mjs';

test.describe('buildScripts/docs/parser/typeParser', () => {
    test('parses JSDoc and modern TypeScript type expressions cleanly', () => {
        const valid = [
            'String',
            'Neo.core.Base',
            'module:Neo.config',
            'String|Number|null',
            'String[]',
            'Array<Neo.component.Base>',
            'Array.<String>',
            'Object.<String, {context: String, default: String}>',
            'WeakMap.<Neo.component.Abstract, {dir: String|null, lang: String|null}>',
            '{a:Object|null, b:String[]}',
            '{name?: String, readonly id: Number, [key: String]: Object|null}',
            '{}',
            'Promise<{document:Object,errors:String[]}|null>',
            '{errors:String[],pane:?Neo.component.Base}|null',
            'function(*=, *=): Promise<any>',
            'function(Object):void',
            'function(this: Neo.core.Base, ...args): Boolean',
            '(value: String, index?: Number) => Boolean',
            '() => Promise<void>',
            '(...args: Object[]) => void',
            'keyof Neo.core.Base',
            'typeof Neo.core.Base',
            'readonly String[]',
            '[String, Number]',
            '[String, ...Number[]]',
            'Neo.core.Base & Neo.core.Observable',
            "'dark'|'light'|null",
            'Boolean|"x"|"y"',
            '0|1|-1',
            '*',
            '?',
            '...Object',
            'Object=',
            '!Neo.component.Base'
        ];

        for (const expr of valid) {
            expect(() => parseType(expr), expr).not.toThrow()
        }
    });

    test('collectTypeReferences extracts exact Name AST spans and skips string literals and record keys', () => {
        const expr = 'Promise<{owner: Neo.state.Provider|null, mode: \'Neo.core.Base\', items: Array.<Neo.component.Base>}>';
        const refs = collectTypeReferences(expr);

        expect(refs.map(r => r.name)).toEqual([
            'Promise',
            'Neo.state.Provider',
            'null',
            'Array',
            'Neo.component.Base'
        ]);

        for (const ref of refs) {
            expect(expr.slice(ref.start, ref.end)).toBe(ref.name)
        }
    });

    test('rejects malformed type expressions loudly with SyntaxError', () => {
        const invalid = [
            '',
            '   ',
            'String[',
            'Array<String',
            'Array<>',
            'Object|',
            '|Object',
            'Object||null',
            'Neo.core.Base &',
            '{layout:}',
            '{:String}',
            '{a: String',
            '{String Number}',
            'String Number',
            '(a: String)',
            '(a: String) =>',
            'function(Object):',
            "'unterminated",
            'String @ Number',
            '[String, Number'
        ];

        for (const expr of invalid) {
            expect(() => parseType(expr), expr).toThrow(SyntaxError)
        }
    })
});
