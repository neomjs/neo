import {test, expect}  from '@playwright/test';
import {spawnSync}     from 'node:child_process';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __filename = fileURLToPath(import.meta.url),
    __dirname  = path.dirname(__filename),
    scriptPath = path.resolve(__dirname, '../../../../../buildScripts/util/check-undeclared-names.mjs');

/**
 * The samples below are source strings: one which declares a name and passes, and one which uses the
 * same kind of name without declaring it. A form the check misses turns the first red, a form it
 * over-reads turns the second red.
 */
test.describe('check-undeclared-names — every name a module uses is declared', () => {
    let findUndeclaredNames;

    test.beforeAll(async () => {
        ({findUndeclaredNames} = await import('../../../../../buildScripts/util/check-undeclared-names.mjs'));
    });

    const namesIn = source => findUndeclaredNames(source).map(({name}) => name);

    // [form, passes, is reported, reported names]
    const forms = [
        ['default import',
            "import a from './a.mjs'; a()",
            "import './a.mjs'; a()", ['a']],
        ['named import',
            "import {a} from './a.mjs'; a()",
            "import {b} from './a.mjs'; a(b)", ['a']],
        ['renamed import, only the local name exists',
            "import {a as b} from './a.mjs'; b()",
            "import {a as b} from './a.mjs'; a(b)", ['a']],
        ['namespace import',
            "import * as a from './a.mjs'; a.b()",
            'a.b()', ['a']],
        ['var is hoisted to its function, not beyond',
            'function f() { a = 1; if (f) { var a } }',
            'function f() { if (f) { var a } } a = 1', ['a']],
        ['let and const end with their block',
            '{ const a = 1; let b = a; b }',
            '{ const a = 1; let b = a } a + b', ['a', 'b']],
        ['class declaration names its block',
            'class A {} new A()',
            '{ class A {} } new A()', ['A']],
        ['function declaration is hoisted in its block',
            '{ f(); function f() {} }',
            '{ function f() {} } f()', ['f']],
        ['parameters',
            'function f(a, b) { return a + b }',
            'function f(a) { return a + b }', ['b']],
        ['destructured and rest parameters',
            'function f({a, b: {c}}, [d, , e], ...g) { return [a, c, d, e, g] }',
            'function f({a: c}, [d]) { return [a, c, d] }', ['a']],
        ['defaults are reads and see earlier parameters',
            'function f(a, b = a, {c = b} = {}) { return c }',
            'function f(b = a, {c = d} = {}) { return [b, c] }', ['a', 'd']],
        ['destructured declarations',
            'const o = {}, {a, ...b} = o, [c = a] = []; b(c)',
            'const o = {}, {a: b} = o; a(b)', ['a']],
        ['computed pattern keys are reads',
            "const k = 'x', {[k]: v} = {}; v",
            'const {[k]: v} = {}; v', ['k']],
        ['defaults cannot see what the body declares',
            'var b; function f(a = b) { return a }',
            'function f(a = b) { var b; return a }', ['b']],
        ['arrow parameters',
            '(a => a)',
            '(a => b)', ['b']],
        ['arguments exists in functions, arrows have none of their own',
            'function f() { return () => arguments }',
            '(() => arguments)', ['arguments']],
        ['catch parameter',
            'try {} catch (e) { e }',
            'try {} catch (e) {} e', ['e']],
        ['destructured and omitted catch parameter',
            'try {} catch ({message}) { message }',
            'try {} catch { message }', ['message']],
        ['var in a loop head outlives the loop, let does not',
            'for (var i = 0; i < 1; i++) {} i',
            'for (let i = 0; i < 1; i++) {} i', ['i']],
        ['for-of and for-in heads',
            'for (const a of []) a; for (const b in {}) b',
            'for (a of []) {} for (b in {}) {}', ['a', 'b']],
        ['switch cases share one scope',
            'switch (1) { case 1: let a; break; default: a }',
            'switch (1) { case 1: let a } a', ['a']],
        ['what a switch compares is read outside of its cases',
            'const a = 0; switch (a) { case 0: let a; break }',
            'switch (a) { case 0: let a; break }', ['a']],
        ['labels are no variables',
            'a: for (;;) { if (1) continue a; break a }',
            'a: for (;;) { a }', ['a']],
        ['object shorthand reads the name',
            'const a = 1; ({a})',
            '({a})', ['a']],
        ['computed object keys are reads, plain keys are not',
            "const a = 'b'; ({[a]: 1, b: 2, c() {}})",
            '({[a]: 1, b: 2, c() {}})', ['a']],
        ['member access reads the object and computed properties',
            'const a = {}, b = 0; a.c.d; a[b]',
            'a.c.d; window[b]', ['a', 'b']],
        ['named function expression is visible inside itself only',
            '(function a() { return a })',
            '(function a() {}); a()', ['a']],
        ['named class expression is visible inside itself only',
            '(class A { static b() { return A } })',
            '(class A {}); new A()', ['A']],
        ['class members and fields',
            'class A { b = 1; static c = this.b; #d; e() { return this.#d } f = () => this.b }',
            'class A { b = c; [d] = 1; static e = A; f() { return g } }', ['c', 'd', 'g']],
        ['var in a static block stays in it',
            'class A { static { var a = 1; a } }',
            'class A { static { var a } } a', ['a']],
        ['a typeof test guards the branch in which the name exists',
            "typeof a !== 'undefined' && a.b(); typeof b === 'undefined' || b(); typeof c === 'string' ? c : 0",
            "typeof a === 'undefined' && a.b(); typeof b !== 'undefined' || b(); typeof c === 'string' ? 0 : c", ['a', 'b', 'c']],
        ['a typeof test in an if statement does the same',
            "if (typeof a === 'function') { () => a() } if ('undefined' == typeof b) {} else b()",
            "if (typeof a === 'function') {} else { () => a() } if ('undefined' == typeof b) b()", ['a', 'b']],
        ['typeof tests add up as their operators do',
            "typeof a !== 'undefined' && typeof b !== 'undefined' && a(b); if (!(typeof c === 'undefined' || !typeof c)) c()",
            "(typeof a !== 'undefined' || typeof b !== 'undefined') && a(b); if (!(typeof c === 'undefined' && c)) c()", ['a', 'b', 'c']],
        ['a typeof test guards nothing behind it',
            "typeof a; [typeof b, 1]",
            "typeof a !== 'undefined' && a.b(); a()", ['a']],
        ['a typeof test guards no other function',
            "function f() { return typeof a === 'function' && a() }",
            "function f() { return typeof a === 'function' } function g() { a() }", ['a']],
        ['typeof on a member is a read',
            "const a = {}; typeof a.b === 'string'",
            "typeof a.b === 'string'", ['a']],
        ['typeof on a declared local guards nothing',
            'function f(a) { return typeof a }',
            'function f(a) { return typeof a } a()', ['a']],
        ['global comment',
            '/* global A, B */ new A(B)',
            'new A(B)', ['A', 'B']],
        ['global comment with settings and a description',
            '/* global A:readonly, B : writable -- loaded by an addon */ new A(B)',
            '// global A\n/** global A */ new A()', ['A']],
        ['exports name local bindings only',
            "const a = 1; export {a as b}; export * as c from './c.mjs'; export {d as e} from './d.mjs'",
            'export default a', ['a']],
        ['import.meta and new.target are no names',
            'import.meta.url; function f() { return new.target }',
            'meta.url; target', ['meta', 'target']],
        ['what exists at run time is known, what a library adds is not',
            'window.document; process.env; new Map(); Neo.create(Object)',
            'Cesium.Ion', ['Cesium']],
        ['writes count like reads',
            'let a = 0; a = 1; a++; [a] = [a]',
            'a = 1; b++; [c] = [d]; e += 1', ['a', 'b', 'c', 'd', 'e']]
    ];

    for (const [form, passing, failing, names] of forms) {
        test(`${form}`, () => {
            expect(namesIn(passing)).toEqual([]);
            expect(namesIn(failing)).toEqual(names)
        });
    }

    test('reports each name once per line, at its line', () => {
        expect(findUndeclaredNames('a(a);\n\nb')).toEqual([{line: 1, name: 'a'}, {line: 3, name: 'b'}]);
    });

    test('reads a module with a hashbang and leaves a file which does not parse to its caller', () => {
        expect(namesIn('#!/usr/bin/env node\nconst a = 1; a')).toEqual([]);
        expect(() => findUndeclaredNames('const {x = ;')).toThrow(SyntaxError)
    });
});

test.describe('check-undeclared-names — command line', () => {
    let tempDir;

    test.beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-check-undeclared-'));
    });

    test.afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true});
    });

    const write = (file, source) => {
        const target = path.join(tempDir, file);

        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, source);

        return target
    };

    const run = (...args) => {
        const {status, stdout, stderr} = spawnSync(process.execPath, [scriptPath, '--repo-root', tempDir, ...args], {encoding: 'utf8'});

        return {status, output: stderr + stdout}
    };

    test('exits 1 and prints path, line and name; build output and dependencies are not walked', () => {
        write('src/ok.mjs', 'export default 1;\n');
        write('test/bad.mjs', '\nmissing();\n');

        ['src/dist/a.mjs', 'src/node_modules/b/c.mjs', 'docs/output/d.mjs', 'test/test-results/e.mjs', 'elsewhere/f.mjs']
            .forEach(file => write(file, 'skipped();\n'));

        const {status, output} = run();

        expect(status).toBe(1);
        expect(output).toContain('test/bad.mjs:2  missing');
        expect(output).toContain('2 file(s), 1 undeclared name(s)')
    });

    test('walks the entry points at the top, the hooks, the docs and what lies below resources', () => {
        const files = ['ServiceWorker.mjs', '.claude/hooks/a.mjs', 'docs/app.mjs', 'examples/a/resources/b.mjs'];

        files.forEach(file => write(file, 'missing();\n'));

        const {status, output} = run();

        expect(status).toBe(1);
        files.forEach(file => expect(output).toContain(`${file}:1  missing`))
    });

    test('--roots replaces the default roots and skips the missing ones', () => {
        write('src/bad.mjs', 'missing();\n');
        write('docs/app/bad.mjs', 'inDocs();\n');
        write('docs/output/bad.mjs', 'generated();\n');

        const {status, output} = run('--roots', 'docs,nowhere');

        expect(status).toBe(1);
        expect(output).toContain('docs/app/bad.mjs:1  inDocs');
        expect(output).toContain('1 file(s), 1 undeclared name(s)')
    });

    test('exits 0 on a clean tree', () => {
        write('src/ok.mjs', 'export default 1;\n');

        const {status, output} = run();

        expect(status).toBe(0);
        expect(output).toContain('1 file(s), 0 undeclared name(s)')
    });

    test('checks only the given .mjs files, as relative or absolute paths', () => {
        write('src/ok.mjs', 'export default 1;\n');

        const bad = write('src/bad.mjs', 'missing();\n');

        write('src/other.js', 'missing();\n');

        expect(run('src/ok.mjs', 'src/other.js').status).toBe(0);

        const {status, output} = run(bad);

        expect(status).toBe(1);
        expect(output).toContain('src/bad.mjs:1  missing')
    });

    test('skips a file which does not parse with one note', () => {
        write('src/broken.mjs', 'const {x = ;\n');

        const {status, output} = run();

        expect(status).toBe(0);
        expect(output).toContain('src/broken.mjs  skipped')
    });

    test('fails on a repo root or a scan root it cannot use, and on a walk without a module', () => {
        write('src/ok.mjs', 'export default 1;\n');

        expect(run('--repo-root', path.join(tempDir, 'nowhere')).status).not.toBe(0);
        expect(run('--roots', '../up').status).not.toBe(0);

        const {status, output} = run('--roots', 'scr,tset');

        expect(status).not.toBe(0);
        expect(output).toContain('matches scr/**/*.mjs, tset/**/*.mjs')
    });
});
