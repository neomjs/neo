import esbuild                   from 'esbuild';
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
            'globalThis[`define`](() => 1);',
            'self.define.amd;',
            'global.define();'
        ].join('\n');

        expect(findUmdDefineReferences(globals).map(hit => hit.kind)).toEqual([
            'global-member', 'global-member', 'global-member', 'global-member', 'global-member', 'global-member'
        ])
    });

    test('detects direct destructured define reads from unshadowed global objects', async () => {
        const destructuredGlobals = [
            'var {define: e} = globalThis;',
            'const {define} = window;',
            'let {"define": reg} = self;',
            'const {["define"]: fn} = global;',
            'const {[`define`]: tpl} = globalThis;',
            'const {window: {define: nested}} = globalThis;',
            'const {define: guarded} = typeof globalThis !== "undefined" ? globalThis : window;',
            'let target; ({define: target} = globalThis);',
            'let assigned; ({["define"]: assigned} = window);',
            'export function defaulted({define: fn} = globalThis) { return fn; }'
        ].join('\n');

        expect(findUmdDefineReferences(destructuredGlobals).map(hit => hit.kind)).toEqual([
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure',
            'global-destructure'
        ]);

        const bundled = await esbuild.build({
            banner: {js: 'const __neoMermaidNoAmd={amd:false};'},
            bundle: true,
            define: {define: '__neoMermaidNoAmd'},
            format: 'esm',
            minify: true,
            stdin : {
                contents  : 'const {define: register} = globalThis; if (typeof register === "function" && register.amd) register([], () => 1);',
                loader    : 'js',
                resolveDir: process.cwd()
            },
            write      : false
        });

        expect(findUmdDefineReferences(bundled.outputFiles[0].text).map(hit => hit.kind)).toEqual(['global-destructure'])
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
            export function destructured(input, globalThis, window) {
                const {define: local} = input;
                const {define} = input;
                const {define: shadowedDecl} = globalThis;
                let assigned, shadowedAssign;
                ({define: assigned} = input);
                ({define: shadowedAssign} = window);
                return [local, define, shadowedDecl, assigned, shadowedAssign];
            }
            export function gated(input) {
                const {define: gatedInput} = window && input;
                return gatedInput;
            }
            export function shadowedDefault(globalThis, {define: fn} = globalThis) {
                return fn;
            }
        `;

        expect(findUmdDefineReferences(shadowed)).toEqual([])
    })
});
