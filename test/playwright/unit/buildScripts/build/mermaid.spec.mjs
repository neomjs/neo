import {test, expect}            from '@playwright/test';
import {findUmdDefineReferences} from '../../../../../buildScripts/build/mermaid.mjs';

test.describe('buildScripts/build/mermaid — AST UMD define guard', () => {
    test('detects free UMD/AMD define probes and calls', () => {
        const umd = 'if (typeof define === "function" && define.amd) { define([], () => 1); }';
        expect(findUmdDefineReferences(umd).map(hit => hit.kind)).toEqual(['identifier', 'identifier', 'identifier']);

        const shorthand = 'export const exported = {define};';
        expect(findUmdDefineReferences(shorthand).map(hit => hit.kind)).toEqual(['identifier']);

        const defaultParam = 'export function f(a = define) { return a; }';
        expect(findUmdDefineReferences(defaultParam).map(hit => hit.kind)).toEqual(['identifier']);

        const computed = 'const obj = {[define]: 1}; export default obj;';
        expect(findUmdDefineReferences(computed).map(hit => hit.kind)).toEqual(['identifier'])
    });

    test('detects explicit global-object define accesses', () => {
        const globals = [
            'window.define && window.define(() => 1);',
            'globalThis["define"](() => 1);',
            'self.define.amd;',
            'global.define();'
        ].join('\n');

        expect(findUmdDefineReferences(globals).map(hit => hit.kind)).toEqual([
            'global-member', 'global-member', 'global-member', 'global-member', 'global-member'
        ])
    });

    test('ignores class methods, object methods, non-global member calls, literals, and comments', () => {
        const benign = `
            /* typeof define && define() */
            class Parser {
                define = 1;
                done(node) { this.define(node); }
                define(name) { return name; }
            }
            const styles = class {
                defs = new Map();
                define(names, list) { this.defs.set(names, list); }
            };
            const obj = {
                define(x) { return x; },
                note: "typeof define && define()"
            };
            export {styles as define};
            export default new Parser();
        `;

        expect(findUmdDefineReferences(benign)).toEqual([])
    });

    test('ignores locally shadowed define and global-object bindings', () => {
        const shadowed = `
            export function register(define, window) {
                if (typeof define === 'function') return define(window.define);
            }
            export function blockScoped() {
                const define = () => 42;
                return define();
            }
            export function destructured(input) {
                const {define: local} = input;
                const {define} = input;
                return [local, define];
            }
        `;

        expect(findUmdDefineReferences(shadowed)).toEqual([])
    })
});
