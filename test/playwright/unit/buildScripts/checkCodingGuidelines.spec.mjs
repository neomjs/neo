import {test, expect}            from '@playwright/test';
import {execFileSync, spawnSync} from 'node:child_process';
import fs                        from 'node:fs';
import {tmpdir}                  from 'node:os';
import path                      from 'node:path';
import {fileURLToPath}           from 'node:url';
import {findViolations}          from '../../../../buildScripts/util/check-coding-guidelines.mjs';

const guardPath  = fileURLToPath(new URL('../../../../buildScripts/util/check-coding-guidelines.mjs', import.meta.url)),
      probeFile  = 'src/test/Probe.mjs',
      baseImport = "import Base from '../core/Base.mjs';",
      // The doc-less fixtures of the older tests would trip these style rules; the tests that end this file pin them.
      styleRules = new Set(['class-summary-first', 'method-jsdoc', 'method-order', 'no-function-keyword', 'no-method-const', 'returns-tag']);

function classSource(members) {
    return `${baseImport}
class Probe extends Base {
${members}
}
export default Neo.setupClass(Probe);`
}

function configSource(config) {
    return classSource(`static config = {
/** @member {String} className='Test.Probe' */
className: 'Test.Probe',
${config}
}`)
}

function nonStyleFindings(source, file = probeFile) {
    return findViolations(source, file).filter(finding => !styleRules.has(finding.rule))
}

function rules(source, file = probeFile) {
    return nonStyleFindings(source, file).map(finding => finding.rule)
}

function ruleFindings(rule, source, file = probeFile) {
    return findViolations(source, file).filter(finding => finding.rule === rule)
}

/** @summary Starts the real CLI in a checkout with one pre-existing violation and a recorded baseline. */
function withRecordedDebt(check) {
    const cwd      = fs.mkdtempSync(path.join(tmpdir(), 'neo guideline test ')),
          oldFile  = 'src/Probe.mjs',
          baseline = 'buildScripts/util/check-coding-guidelines-baseline/src.json',
          original = classSource('#redraw() {}'),
          git      = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {cwd}),
          commit   = message => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org',
              '-c', 'commit.gpgsign=false', 'commit', '-qm', message),
          run      = (...args) => spawnSync(process.execPath, [guardPath, ...args], {
              cwd, encoding: 'utf8', env: {...process.env, BASE_SHA: ''}
          });

    try {
        git('init', '-q');
        fs.mkdirSync(path.join(cwd, 'src'));
        fs.mkdirSync(path.join(cwd, 'buildScripts/util'), {recursive: true});
        fs.writeFileSync(path.join(cwd, oldFile), original);
        git('add', oldFile);
        commit('Existing source');
        expect(run('--write-baseline').status).toBe(0);
        git('add', baseline);
        const bootstrap = run('--staged');
        expect(bootstrap.status, bootstrap.stderr).toBe(0);
        commit('Record existing debt');
        expect(run().status).toBe(0);
        check({cwd, oldFile, original, baseline, git, commit, run})
    } finally {
        fs.rmSync(cwd, {force: true, recursive: true})
    }
}

test.describe('coding guidelines for Neo classes', () => {
    test('requires setup for internal declarations and class expressions', () => {
        const source = `class Translation {}
export const create = () => class Swipe extends Base {};
const Press = class extends Base {};
class Registered extends Neo.core.Base {}
Neo.setupClass(Registered);`;

        expect(nonStyleFindings(source, probeFile)).toEqual([
            {file: probeFile, rule: 'neo-class-setup', name: 'Translation', line: 1},
            {file: probeFile, rule: 'neo-class-setup', name: 'Swipe', line: 2},
            {file: probeFile, rule: 'neo-class-setup', name: 'Press', line: 3}
        ])
    });

    test('requires a Neo superclass even when setup is present', () => {
        for (const inheritance of ['', ' extends Error', " extends globalThis['HTMLElement']", ' extends null']) {
            expect(rules(`class Probe${inheritance} {}\nNeo.setupClass(Probe);`)).toEqual(['neo-class-base'])
        }
        expect(rules(`class Local {}
class Probe extends Local {}
Neo.setupClass(Local);
Neo.setupClass(Probe);`)).toEqual(['neo-class-base', 'neo-class-base'])
    });

    test('rejects unbound globals and typos as registered superclasses', () => {
        for (const superclass of [
            'HTMLDivElement', 'AbortController', 'TransformStream', 'window.HTMLElement', 'self.Error', 'Basse'
        ]) {
            expect(rules(`class Probe extends ${superclass} {}\nexport default Neo.setupClass(Probe);`), superclass)
                .toEqual(['neo-class-base'])
        }
    });

    test('accepts subclasses registered in the visible scope and the exact bootstrap root', () => {
        expect(rules(classSource(''))).toEqual([]);
        expect(rules('export default Neo.setupClass(class extends Neo.core.Base {});')).toEqual([]);
        expect(rules(`${baseImport}
        export function make() {
            const Local = class extends Base {};
            return Neo.setupClass(Local)
        }`)).toEqual([]);
        expect(rules(`import {Parent as Error} from './Parent.mjs';
            export default Neo.setupClass(class extends Error {});`)).toEqual([]);
        expect(rules(`${baseImport}
            import Neo from '../Neo.mjs';
            export default Neo.setupClass(class extends Base {});`)).toEqual([]);
        expect(rules(`import window from './namespace.mjs';
            export default Neo.setupClass(class extends window.HTMLElement {});`)).toEqual([]);

        const bootstrap = 'class Base {}\nexport default Neo.setupClass(Base);';
        expect(rules(bootstrap, 'src/core/Base.mjs')).toEqual([]);
        expect(rules(bootstrap)).toEqual(['neo-class-base']);
        expect(rules('export default class Base {}', 'src/core/Base.mjs')).toEqual(['neo-class-setup'])
    });

    test('accepts gatekept plain classes and platform subclasses', () => {
        expect(rules(`class Probe {}
            export default Neo.gatekeep(Probe, 'Test.Probe');`)).toEqual([]);
        expect(rules(`export default Neo.gatekeep(class Probe {}, 'Test.Probe');`)).toEqual([]);
        expect(rules('class Probe extends Error {}')).toEqual([]);
        expect(rules('class Probe extends DOMRect {}')).toEqual([]);
        expect(rules(`customElements.define('probe-element', class extends HTMLElement {});`)).toEqual([]);
        expect(rules(`class Error {}
            class Probe extends Error {}`)).toEqual(['neo-class-setup', 'neo-class-setup']);
        expect(rules('export default class MarkdownParser {}', 'src/component/markdown/Parser.mjs')).toEqual([]);
        expect(rules('export class HtmlTemplate {}', 'src/functional/util/HtmlTemplate.mjs')).toEqual([]);
        expect(rules('export default class Probe {}')).toEqual(['neo-class-setup']);
        expect(rules('export default class Probe {}', 'src/component/markdown/Parser.mjs')).toEqual(['neo-class-setup'])
    });

    test('ignores lookalike setup calls and preserves class binding identity', () => {
        expect(rules(`class Probe extends Base {}
            function register(Neo) {return Neo.setupClass(Probe)}`)).toEqual(['neo-class-setup']);
        expect(rules(`import Neo from './fake.mjs';
            export default Neo.setupClass(class extends Base {});`)).toEqual(['neo-class-setup']);
        expect(rules(`class Probe extends Base {}
            function register(Probe) {return Neo.setupClass(Probe)}`)).toEqual(['neo-class-setup'])
    });

    test('credits setup only in the class execution context and outside dormant literal branches', () => {
        for (const statement of [
            'function unused() { Neo.setupClass(Probe); }',
            'if (false) Neo.setupClass(Probe);',
            'if (true) {} else Neo.setupClass(Probe);',
            'false && Neo.setupClass(Probe);',
            'true || Neo.setupClass(Probe);',
            'null === null && (false ? Neo.setupClass(Probe) : null);',
            'while (false) Neo.setupClass(Probe);',
            'for (; false; Neo.setupClass(Probe)) Neo.setupClass(Probe);'
        ]) {
            expect(rules(`export default class Probe extends Base {}
${statement}`), statement).toEqual(['neo-class-setup'])
        }

        expect(rules(`${baseImport}
class Probe extends Base {}
if (true) { Neo.setupClass(Probe); }
export default Probe;`)).toEqual([]);
        expect(rules(`${baseImport}
        export function make() {
            class Local extends Base {}
            return Neo.setupClass(Local)
        }`)).toEqual([])
    });

    test('resolves loop and switch bindings before treating Neo as the class-system namespace', () => {
        const cases = [
            'for (const Neo of bindings) { Neo.setupClass(Probe); }',
            'for (let Neo = fake; enabled;) { Neo.setupClass(Probe); }',
            'for (let Neo in bindings) { Neo.setupClass(Probe); }',
            'switch (mode) { case 1: const Neo = fake; Neo.setupClass(Probe); break; }',
            'for (var Neo of bindings) {} Neo.setupClass(Probe);'
        ];

        for (const statement of cases) {
            expect(rules(`export default class Probe extends Base {}
${statement}`), statement).toEqual(['neo-class-setup'])
        }

        expect(rules(`${baseImport}
        switch (mode) {
            case 1: class Local extends Base {} Neo.setupClass(Local); break;
        }`)).toEqual([]);
        expect(rules(`${baseImport}
        for (const Neo of bindings) {}
            export default Neo.setupClass(class extends Base {});`)).toEqual([])
    });

    test('flags a second JSDoc tag sharing a line with another tag or prose', () => {
        const invalid = [
            '/** @member {Number} option=1 @protected */',
            '/** @member {Number} option=1 @private */',
            '/**\n * @member {Number} option=1 Description @reactive\n */',
            '/**\n * Description @member {String} option\n */'
        ];

        for (const doc of invalid) {
            expect(rules(configSource(`${doc}\noption: null`)), doc).toContain('compact-jsdoc-loss')
        }
    });

    test('accepts compact and multiline inline/separate defaults under the native parser', () => {
        const valid = [
            "/** @member {String} option='neo' */",
            '/** @member {Object|null} option=null */',
            '/** @member {Number} option=3 The size */',
            '/** @member {Number} option=3 Shared by @emmy and the team */',
            "/** @member {String[]} option=['a', 'b'] */",
            '/** @member {Object} option={width: 3} */',
            '/** @member {Object} option=defaultOptions */',
            '/** @member {Map} option=new Map() */',
            "/** @member {Function} option=() => import('./view.mjs') */",
            "/** @member {String} option='hello world' */",
            '/**\n * @member {Object} option={width: 3}\n */',
            "/**\n * @member {String[]} option=['one two']\n */",
            '/**\n * @member {Object} option\n * @default {width: 3}\n */',
            "/**\n * @member {String[]} option\n * @default ['a', 'b']\n */",
            "/**\n * @member {String} option\n * @default 'hello world'\n */",
            '/**\n * See {@link Neo.core.Base} for the owner.\n * @member {{width: Number}} option\n */'
        ];

        for (const doc of valid) {
            expect(rules(configSource(`${doc}\noption: null`)), doc).toEqual([])
        }
    });

    test('requires an attached config doc and a real reactive tag for a locally underscored declaration', () => {
        const source = configSource(`
            /** @member {String} color='red' */
            color: 'red',
            // Text in a line comment does not document this config.
            count: 0,
            /**
             * @member {Number} size_=2 Lost inline. @reactive
             */
            size_: 2
        `);
        const findings = findViolations(source, probeFile);

        expect(findings.map(({rule}) => rule)).toEqual(expect.arrayContaining([
            'compact-jsdoc-loss', 'local-reactive-tag', 'missing-config-jsdoc'
        ]));
        const missing = findings.filter(({rule}) => rule === 'missing-config-jsdoc');
        expect(missing).toHaveLength(1);
        expect(missing[0]).toMatchObject({
            file: probeFile,
            line: source.split('\n').findIndex(line => line.includes('count: 0')) + 1
        })
    });

    test('accepts inherited reactive tags, locally reactive arrays, ordinary subclass overrides and private fields', () => {
        const source = classSource(`
            static config = {
                /** @member {String} className='Test.Probe' */
                className: 'Test.Probe',
                /** @member {String} ntype='probe' */
                ntype: 'probe',
                /** @member {Object} commonConfig */
                commonConfig: {text: 'Subclass override'},
                /**
                 * @member {Object} layout
                 * @reactive
                 */
                layout: {ntype: 'hbox'},
                /**
                 * @member {Object[]} taskColumns_
                 * @reactive
                 */
                taskColumns_: [{type: 'tree', width: 260}],
                /** @member {Object} _vdom */
                _vdom: {cn: [{tag: 'span'}]}
            }
            #rippleTimeoutId = null
        `);

        expect(rules(source)).toEqual([])
    });

    test('the content container inherits reactive layout from its parent', () => {
        const file   = 'src/app/content/Container.mjs',
              source = fs.readFileSync(new URL('../../../../' + file, import.meta.url), 'utf8'),
              line   = source.split('\n').findIndex(value => /^\s*layout:/.test(value)) + 1;

        expect(source).toMatch(/@reactive\s*\n\s*\*\/\s*layout:/);
        expect(line).toBeGreaterThan(0);
        expect(findViolations(source, file)).not.toContainEqual(expect.objectContaining({line, rule: 'local-reactive-tag'}))
    });

    test('catches misplaced className, ntype, alphabetical keys and a non-terminal vdom', () => {
        for (const keys of [
            ['z', 'className'], ['className', 'foo', 'ntype'],
            ['className', 'b', 'a'], ['className', '_vdom', 'a']
        ]) {
            const declarations = keys.map(key => `/** @member {Object} ${key} */\n${key}: {}`).join(',\n');

            expect(rules(classSource(`static config = {\n${declarations}\n}`)), keys.join(','))
                .toContain('static-config-order')
        }
    });

    test('finds explicit divs in VDOM nodes while leaving records with a tag property alone', () => {
        for (const entry of [
            "_vdom: {cn: [{tag: 'div'}]}",
            "vdom: {tag: 'div'}",
            "itemTpl_: {cn: [{tag: 'div'}]}",
            "itemTpl: data => [{tag: 'div', text: data.label}]"
        ]) {
            expect(rules(configSource(`/** @member {Object} ${entry.split(':')[0]} */\n${entry}`)), entry)
                .toContain('redundant-vdom-div')
        }
        expect(rules(configSource("/** @member {Object[]} data */\ndata: [{tag: 'div'}]"))).toEqual([])
    });

    test('checks VDOM in an application entry module while leaving application data unchanged', () => {
        const source = `const data = [{tag: 'div'}];
Neo.app({mainView: {ntype: 'container', data, items: [
    {ntype: 'component', vdom: {cn: [{tag: 'div'}]}}
]}});`;
        const findings = findViolations(source, 'apps/example/app.mjs');
        expect(findings.map(({rule, line}) => [rule, line])).toEqual([['redundant-vdom-div', 3]])
    });

    test('keeps behavior overridable and checks only calls to the instance merger inside construct', () => {
        const methods = `
            #redraw() {}
            mergeConfig(config) {return super.mergeConfig(config)}
            construct(config) {
                const me = this;
                me.mergeConfig(config);
                this.mergeConfig(config)
            }
        `;
        const findings = rules(classSource(methods));

        expect(findings.filter(rule => rule === 'no-private-methods')).toHaveLength(1);
        expect(findings.filter(rule => rule === 'leaf-merge-config')).toHaveLength(3);
        expect(rules(classSource('#preDestroyHook() {}'))).toEqual(['no-private-methods']);
        expect(rules(classSource(`
            construct(config) {return Neo.mergeConfig({}, config)}
            hydrate(source) {return source.mergeConfig({})}
        `))).toEqual([]);
        expect(rules(classSource(`
            construct(other) {
                const me = other;
                me.mergeConfig();
                return function() { return this.mergeConfig() }.call(other)
            }
        `))).toEqual([]);
        expect(rules(classSource(`
            construct(other) {
                const me = this;
                { const me = other; me.mergeConfig() }
                return () => me.mergeConfig()
            }
        `))).toEqual(['leaf-merge-config']);
        expect(rules(classSource(`
            construct(other) {
                let me = this;
                me = other;
                me.mergeConfig()
            }
        `))).toEqual([]);
        expect(rules('class Ordinary { #local() {} }')).toEqual(['neo-class-setup']);
        expect(rules('class Incomplete {')).toEqual([])
    });

    test('keeps the existing class-system invariant and the four owners of instance config merging', () => {
        const root = new URL('../../../../', import.meta.url);
        for (const file of ['src/core/Base.mjs', 'src/component/Base.mjs', 'src/container/Base.mjs', 'src/form/field/Text.mjs']) {
            const source = fs.readFileSync(new URL(file, root), 'utf8');

            expect(source, file).toMatch(/^    mergeConfig\(/m);
            expect(rules(source, file), file).not.toContain('leaf-merge-config');
            if (file === 'src/core/Base.mjs') {
                const invariantLine = source.split('\n').findIndex(line => line.startsWith('    #preDestroyHook()')) + 1;
                expect(invariantLine).toBeGreaterThan(0);
                expect(findViolations(source, file)).not.toContainEqual(expect.objectContaining({
                    line: invariantLine, rule: 'no-private-methods'
                }))
            }
        }
    });

    test('checks the Git index on commit, finds new and stale entries, and accounts for renames and deletions', () => {
        withRecordedDebt(({cwd, oldFile, original, baseline, git, run}) => {
            const newFile = 'src/Renamed.mjs';
            fs.writeFileSync(path.join(cwd, oldFile), classSource('#secondAction() {}'));
            git('add', oldFile);
            fs.writeFileSync(path.join(cwd, oldFile), original);

            const staged = run('--staged');
            expect(staged.status, staged.stderr).toBe(1);
            expect(staged.stderr).toContain(oldFile);
            expect(staged.stderr).toContain('§8');
            expect(run().status).toBe(0);

            fs.renameSync(path.join(cwd, oldFile), path.join(cwd, newFile));
            git('add', '-A');
            const rename = run('--staged');
            expect(rename.status, rename.stderr).toBe(1);
            expect(rename.stderr).toContain(oldFile);
            expect(rename.stderr).toContain(newFile);

            fs.rmSync(path.join(cwd, newFile));
            git('add', '-A');
            const removed = run('--staged');
            expect(removed.status, removed.stderr).toBe(1);
            expect(removed.stderr).toContain(oldFile);
            expect(run('--write-baseline').status).toBe(0);
            git('add', baseline);
            expect(run('--staged').status).toBe(0);

            const docsFile = 'docs/app/Probe.mjs';
            fs.mkdirSync(path.join(cwd, 'docs/app'), {recursive: true});
            fs.writeFileSync(path.join(cwd, docsFile), classSource(`
                static config = {
                    z_: false,
                    /** @member {Object} a={} @protected */
                    a: {},
                    /** @member {Object} _vdom */
                    _vdom: {tag: 'div'}
                }
                #redraw() {}
                mergeConfig() {}
                manyThis() { return this.a + this.b + this.c }
                manyParams(a, b, c) {}
                batchMe() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
                patchOther(zone) { zone.onDragCancel = () => {} }
                unpackRest(...args) { let [a, b] = args; return a + b }
                /** @return {Number} */
                useLegacy() { const total = 1; return function() { return total } }
            `));
            git('add', docsFile);
            const report = run(docsFile).stderr.split('\n');
            for (const [rule, section] of [
                ['compact-jsdoc-loss', '§12'], ['local-reactive-tag', '§5'], ['missing-config-jsdoc', '§4'],
                ['static-config-order', '§5'], ['redundant-vdom-div', '§6'],
                ['no-private-methods', '§8'], ['leaf-merge-config', '§8'],
                ['no-instance-method-patch', '§8'], ['no-positional-rest-dodge', '§8'],
                ['prefer-batch-set', '§8'], ['prefer-me-alias', '§8'], ['max-positional-params', '§8'],
                ['class-summary-first', '§4'], ['method-order', '§4'], ['method-jsdoc', '§8'],
                ['no-method-const', '§8'], ['no-function-keyword', '§10'], ['returns-tag', '§8']
            ]) {
                const diagnostic = report.find(line => line.includes(`[${rule}]`));
                expect(diagnostic, rule).toContain(docsFile);
                expect(diagnostic, rule).toContain('.github/CODING_GUIDELINES.md');
                expect(diagnostic, rule).toContain(section)
            }
        })
    });

    test('defers unparseable source to check-parse and refuses to regenerate an incomplete baseline', () => {
        withRecordedDebt(({cwd, oldFile, baseline, git, run}) => {
            const baselinePath = path.join(cwd, baseline),
                  before       = fs.readFileSync(baselinePath);
            fs.writeFileSync(path.join(cwd, oldFile), 'class Probe { #redraw(');
            git('add', oldFile);

            for (const result of [run(), run('--staged')]) {
                expect(result.status, result.stderr).toBe(0);
                expect(result.stderr).not.toContain('retired')
            }
            const regenerate = run('--write-baseline');
            expect(regenerate.status, regenerate.stderr).toBe(1);
            expect(regenerate.stderr).toContain(oldFile);
            expect(fs.readFileSync(baselinePath)).toEqual(before)
        })
    });

    test('a regenerated baseline cannot admit a private method introduced in the same commit', () => {
        withRecordedDebt(({cwd, oldFile, baseline, git, run}) => {
            fs.writeFileSync(path.join(cwd, oldFile), classSource('#redraw() {}\n#newDebt() {}'));
            git('add', oldFile);
            expect(run('--write-baseline').status).toBe(0);
            git('add', baseline);

            const result = run('--staged');
            expect(result.status, result.stderr).toBe(1);
            expect(result.stderr).toContain(oldFile);
            expect(result.stderr).toContain('newDebt')
        })
    });

    test('a regenerated baseline cannot admit an unregistered helper introduced in the same commit', () => {
        withRecordedDebt(({cwd, oldFile, original, baseline, git, run}) => {
            fs.writeFileSync(path.join(cwd, oldFile), original + '\nclass Translation {}');
            git('add', oldFile);
            expect(run('--write-baseline').status).toBe(0);
            git('add', baseline);

            const result = run('--staged');
            expect(result.status, result.stderr).toBe(1);
            expect(result.stderr).toContain('[neo-class-setup] Translation');
            expect(result.stderr).toContain('absent from the base revision')
        })
    });

    test('an unparseable prior source cannot certify a new baseline exception', () => {
        withRecordedDebt(({cwd, oldFile, baseline, git, commit, run}) => {
            fs.writeFileSync(path.join(cwd, oldFile), 'class Probe {');
            fs.writeFileSync(path.join(cwd, baseline), '{}');
            git('add', oldFile, baseline);
            commit('Malformed prior source');
            fs.writeFileSync(path.join(cwd, oldFile), classSource('#newDebt() {}'));
            git('add', oldFile);
            expect(run('--write-baseline').status).toBe(0);
            git('add', baseline);
            const result = run('--staged');
            expect(result.status, result.stderr).toBe(1);
            expect(result.stderr).toContain('newDebt')
        })
    });

    test('enforces let me = this when a method uses this more than twice', () => {
        expect(rules(classSource(`
            twoUses() {
                return this.a + this.b
            }
            usesMe() {
                let me = this;
                return me.a + me.b + me.c + [1].map(() => me.d)
            }
            nestedOwnThis() {
                const fn = function() { return this.x + this.y + this.z };
                return this.a + this.b + fn()
            }
        `))).toEqual([]);

        expect(nonStyleFindings(classSource(`
            threeUses() {
                return this.a + this.b + this.c
            }
            arrowLeak() {
                return this.a + [1].map(() => this.b + this.c).length
            }
            paramAndBody(id=this.id) {
                return this.a + this.b + id
            }
        `), probeFile)).toEqual([
            {file: probeFile, rule: 'prefer-me-alias', name: 'Probe.threeUses', line: 4},
            {file: probeFile, rule: 'prefer-me-alias', name: 'Probe.arrowLeak', line: 7},
            {file: probeFile, rule: 'prefer-me-alias', name: 'Probe.paramAndBody', line: 10}
        ])
    });

    test('enforces options object for 3+ parameter methods while exempting route handlers and onDataPropertyChange', () => {
        expect(rules(classSource(`
            static config = {
                /** @member {String} className='Test.Probe' */
                className: 'Test.Probe',
                /** @member {String} defaultRoute='onFallbackRoute' */
                defaultRoute: 'onFallbackRoute',
                /** @member {Object} routes */
                routes: {
                    '/home': 'onHomeRoute',
                    '/item': {handler: 'onItemRoute', preHandler: 'beforeItemRoute'}
                }
            }
            focus(data={}) {}
            afterSetValue(value, oldValue) {}
            onHomeRoute(params, value, oldValue) {}
            onItemRoute(params, value, oldValue) {}
            beforeItemRoute(params, value, oldValue) {}
            onFallbackRoute(params, value, oldValue) {}
            onDataPropertyChange(key, value, oldValue) {}
        `))).toEqual([]);

        expect(nonStyleFindings(classSource(`
            focus(id, children, preventScroll, modality, restoreFrom) {}
            compute(a, b, c) {}
        `), probeFile)).toEqual([
            {file: probeFile, rule: 'max-positional-params', name: 'Probe.focus', line: 4},
            {file: probeFile, rule: 'max-positional-params', name: 'Probe.compute', line: 5}
        ])
    });

    test('uses let inside methods, while a loop head and a nested scope may declare a const', () => {
        expect(ruleFindings('no-method-const', classSource(`
            allowed(items) {
                for (const item of items) {}
                for (const key in items) {}
                let fn = function() { const inside = 1 };
                function declared() { const inside = 2 }
                return [fn, declared, class { run() { const inside = 3 } }]
            }
        `))).toEqual([]);

        expect(ruleFindings('no-method-const', classSource(`
            plain() {
                const a = 1, b = 2;
                const c = 3
            }
            inArrow() { return [1].map(x => { const y = x; return y }) }
            inBlock(flag) { if (flag) { const z = 1 } }
            get size() { const s = 1; return s }
            #hidden() { const h = 1 }
            static make() { const m = 1 }
        `))).toEqual([
            {file: probeFile, rule: 'no-method-const', name: 'Probe.plain', line: 4},
            {file: probeFile, rule: 'no-method-const', name: 'Probe.inArrow', line: 8},
            {file: probeFile, rule: 'no-method-const', name: 'Probe.inBlock', line: 9},
            {file: probeFile, rule: 'no-method-const', name: 'Probe.get size', line: 10},
            {file: probeFile, rule: 'no-method-const', name: 'Probe.#hidden', line: 11},
            {file: probeFile, rule: 'no-method-const', name: 'Probe.make', line: 12}
        ])
    });

    test('avoids the function keyword inside methods, while object-literal method shorthand stays allowed', () => {
        expect(ruleFindings('no-function-keyword', classSource(`
            allowed() {
                let shorthand = {a() {}, async b() {}, get c() {return 1}, set c(value) {}},
                    arrow     = () => shorthand,
                    nested    = class { run() { return function() {} } };
                return [shorthand, arrow, nested]
            }
        `))).toEqual([]);

        expect(ruleFindings('no-function-keyword', classSource(`
            expression() { return {a: function() {}} }
            declaration() { function helper() {} return helper }
            asyncExpression() { return async function() {} }
            insideShorthand() { return {a() { return function() {} }} }
            twice() { return [function() {}, function() {}] }
        `))).toEqual([
            {file: probeFile, rule: 'no-function-keyword', name: 'Probe.expression', line: 4},
            {file: probeFile, rule: 'no-function-keyword', name: 'Probe.declaration', line: 5},
            {file: probeFile, rule: 'no-function-keyword', name: 'Probe.asyncExpression', line: 6},
            {file: probeFile, rule: 'no-function-keyword', name: 'Probe.insideShorthand', line: 7},
            {file: probeFile, rule: 'no-function-keyword', name: 'Probe.twice', line: 8}
        ])
    });

    test('orders methods after construct by their bare name, leaving accessors and static methods out', () => {
        expect(ruleFindings('method-order', classSource(`
            alpha() {}
            static zulu() {}
            get yankee() {return 1}
            set yankee(value) {}
            #bravo() {}
            delta() {}
            construct() {}
        `))).toEqual([]);

        expect(ruleFindings('method-order', classSource(`
            charlie() {}
            alpha() {}
            bravo() {}
            echo() {}
            #delta() {}
            foxtrot() {}
        `))).toEqual([
            {file: probeFile, rule: 'method-order', name: 'Probe.alpha', line: 5},
            {file: probeFile, rule: 'method-order', name: 'Probe.#delta', line: 8}
        ])
    });

    test('starts the class JSDoc with @summary', () => {
        const classWith = doc => `${baseImport}\n${doc}\nclass Probe extends Base {}\nexport default Neo.setupClass(Probe);`;

        for (const doc of ['/** @summary Probe. */', '/**\n * @summary Probe.\n *\n * Details.\n */']) {
            expect(ruleFindings('class-summary-first', classWith(doc)), doc).toEqual([])
        }
        expect(ruleFindings('class-summary-first', 'class Local extends Base {}')).toEqual([]);
        expect(ruleFindings('class-summary-first',
            `${baseImport}\n/** @summary Probe. */\nexport default class Probe extends Base {}\nNeo.setupClass(Probe);`)).toEqual([]);

        for (const [doc, line] of [
            ['', 3], ['/** Probe. */', 3], ['// @summary Probe.', 3],
            ['/**\n * @class Neo.test.Probe\n * @summary Probe.\n */', 6]
        ]) {
            expect(ruleFindings('class-summary-first', classWith(doc)), doc).toEqual([
                {file: probeFile, rule: 'class-summary-first', name: 'Probe', line}
            ])
        }
    });

    test('documents each method with a multiline JSDoc block and an @param per parameter', () => {
        expect(ruleFindings('method-jsdoc', classSource(`
            /**
             * Does nothing.
             */
            quiet() {}
            /**
             * Adds two numbers.
             * @param {Number} a The first
             * @param {Number} b The second
             * @returns {Number}
             */
            add(a, b) {}
        `))).toEqual([]);

        expect(ruleFindings('method-jsdoc', classSource(`
            undocumented() {}
            /** One line. */
            oneLine() {}
            /** @param {Number} a The value */
            oneLineParam(a) {}
            /**
             * Described, but its parameter is not.
             */
            untagged(value) {}
            get size() {return 1}
        `))).toEqual([
            {file: probeFile, rule: 'method-jsdoc', name: 'Probe.undocumented', line: 4},
            {file: probeFile, rule: 'method-jsdoc', name: 'Probe.oneLine', line: 6},
            {file: probeFile, rule: 'method-jsdoc', name: 'Probe.oneLineParam', line: 8},
            {file: probeFile, rule: 'method-jsdoc', name: 'Probe.untagged', line: 12},
            {file: probeFile, rule: 'method-jsdoc', name: 'Probe.get size', line: 13}
        ])
    });

    test('uses @returns instead of @return', () => {
        expect(ruleFindings('returns-tag', classSource(`
            /**
             * Reads the value.
             * @returns {Boolean}
             */
            read() {}
        `))).toEqual([]);

        expect(ruleFindings('returns-tag', classSource(`
            /**
             * Reads the value.
             * @return {Boolean}
             */
            read() {}
            /**
             * Reads it again.
             * @return
             * @return {String}
             */
            readAgain() {}
        `))).toEqual([
            {file: probeFile, rule: 'returns-tag', name: 'Probe.read', line: 4},
            {file: probeFile, rule: 'returns-tag', name: 'Probe.readAgain', line: 9}
        ])
    });

    test('writes one baseline shard per area and deletes the shard of an area left without findings', () => {
        withRecordedDebt(({cwd, original, baseline, git, commit, run}) => {
            const gridFile  = 'src/grid/Probe.mjs',
                  gridShard = 'buildScripts/util/check-coding-guidelines-baseline/src/grid.json',
                  before    = fs.readFileSync(path.join(cwd, baseline));

            fs.mkdirSync(path.join(cwd, 'src/grid'));
            fs.writeFileSync(path.join(cwd, gridFile), original);
            git('add', gridFile);
            commit('Grid source');
            expect(run('--write-baseline').status).toBe(0);
            expect(JSON.parse(fs.readFileSync(path.join(cwd, gridShard), 'utf8'))).toHaveProperty([gridFile]);
            // A change in one area leaves every other area's shard byte-identical.
            expect(fs.readFileSync(path.join(cwd, baseline))).toEqual(before);
            git('add', gridShard);
            commit('Record grid debt');
            expect(run().status).toBe(0);

            git('rm', '-q', gridFile);
            expect(run('--write-baseline').status).toBe(0);
            expect(fs.existsSync(path.join(cwd, gridShard))).toBe(false);
            expect(fs.readFileSync(path.join(cwd, baseline))).toEqual(before);
            git('add', '-A', 'buildScripts');
            const staged = run('--staged');
            expect(staged.status, staged.stderr).toBe(0)
        })
    });

    test('batches 3+ consecutive independent instance assignments while honoring documented exemptions', () => {
        expect(ruleFindings('prefer-batch-set', classSource(`
            twoWrites() {
                let me = this;
                me.a = 1;
                me.b = 2
            }
            privateBreaksRun() {
                let me = this;
                me.a = 1;
                me.#hidden = 2;
                me.b = 3;
                me.c = 4
            }
            backingFields() {
                this._vdom = null;
                this._needsVdomUpdate = true;
                this._updateDepth = -1
            }
            readAfterWrite() {
                let me = this;
                me.a = 1;
                me.b = me.a + 1;
                me.c = me.b + 1
            }
            readEarlierPair() {
                let me = this;
                me.a = 1;
                me.b = 2;
                me.c = me.a + me.b
            }
            duplicateKey() {
                let me = this;
                me.a = 1;
                me.a = 2;
                me.b = 3
            }
            construct(config) {
                this.a = 1;
                this.b = 2;
                this.c = 3;
                super.construct(config)
            }
            destroy() {
                super.destroy();
                this.onFocusLeave = null;
                this.unmount = null;
                this.alive = false
            }
            static onClass() {
                this.a = 1;
                this.b = 2;
                this.c = 3
            }
            nonSimpleAndShadowed(other, k1, k2, k3) {
                let me = other;
                me.a = 1;
                me.b = 2;
                me.c = 3;
                this.style.a = 1;
                this.style.b = 2;
                this.style.c = 3;
                this.a += 1;
                this.b += 2;
                this.c += 3;
                this[k1] = 1;
                this[k2] = 2;
                this[k3] = 3
            }
            reassignedMe(other) {
                let me = this;
                me = other;
                me.a = 1;
                me.b = 2;
                me.c = 3
            }
            arrowShadowsMe() {
                let me = this;
                return [1].map(me => {
                    me.a = 1;
                    me.b = 2;
                    me.c = 3
                })
            }
        `))).toEqual([]);

        // Non-Neo superclass (e.g. extends DOMRect) is exempt.
        expect(ruleFindings('prefer-batch-set', `
            class Box extends DOMRect {
                reset() {
                    let me = this;
                    me.x = 0;
                    me.y = 0;
                    me.width = 0
                }
            }
            export default Neo.setupClass(Box);
        `)).toEqual([]);

        // Core Base and Abstract setter/bootstrap internals are exempt.
        expect(ruleFindings('prefer-batch-set', `
            class Base {
                set() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
                setFields() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
                initConfig() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
                construct() { super.construct(); let me = this; me.a = 1; me.b = 2; me.c = 3 }
            }
            export default Neo.setupClass(Base);
        `, 'src/core/Base.mjs')).toEqual([]);
        expect(ruleFindings('prefer-batch-set', `
            ${baseImport}
            class Abstract extends Base {
                set() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
                setSilent() { let me = this; me.a = 1; me.b = 2; me.c = 3 }
            }
            export default Neo.setupClass(Abstract);
        `, 'src/component/Abstract.mjs')).toEqual([]);

        // Positive cases: me.*, this.*, nested block, post-super.construct(), and trailing run after a dependency break.
        expect(ruleFindings('prefer-batch-set', classSource(`
            withMe() {
                let me = this;
                me.a = 1;
                me.b = 2;
                me.c = 3
            }
            withThis() {
                this.a = 1;
                this.b = 2;
                this.c = 3
            }
            inBranch(flag) {
                let me = this;
                if (flag) {
                    me.a = 1;
                    me.b = 2;
                    me.c = 3
                }
            }
            construct(config) {
                super.construct(config);
                let me = this;
                me.a = 1;
                me.b = 2;
                me.c = 3
            }
            afterDependency() {
                let me = this;
                me.a = 1;
                me.b = me.a + 1;
                me.c = 2;
                me.d = 3
            }
        `))).toEqual([
            {file: probeFile, rule: 'prefer-batch-set', name: 'Probe.withMe', line: 4},
            {file: probeFile, rule: 'prefer-batch-set', name: 'Probe.withThis', line: 10},
            {file: probeFile, rule: 'prefer-batch-set', name: 'Probe.inBranch', line: 15},
            {file: probeFile, rule: 'prefer-batch-set', name: 'Probe.construct', line: 23},
            {file: probeFile, rule: 'prefer-batch-set', name: 'Probe.afterDependency', line: 30}
        ])
    });

    test('flags runtime instance method patching while allowing bound methods, self fields, local plain configs, registries, and browser IDL handlers', () => {
        expect(ruleFindings('no-instance-method-patch', classSource(`
            allowed(owner, port, registry, id, items) {
                let me  = this,
                    cfg = {text: 'Run'},
                    row;

                owner.onStoreLoad = me.onStoreLoad.bind(me);
                owner.onStoreSort = me.boundHandler;
                me.cleanup = () => {};
                me.#cancel = () => {};
                this.probe = () => {};
                cfg.handler = () => me.onRun();
                row = {text: 'Row'};
                row.handler = record => me.onRow(record);
                registry[id] = data => me.onData(data);
                port.onmessage = event => me.onMessage(event);
                port.onerror = () => me.onError();
                globalThis.onerror = () => {};
                return {
                    items: items.map(item => item.id),
                    btn  : {ntype: 'button', handler: () => me.count++}
                }
            }
        `))).toEqual([]);

        expect(ruleFindings('no-instance-method-patch', classSource(`
            patchArrow(zone) {
                zone.onDragCancel = () => {}
            }
            patchFunction(container) {
                container.getVdomItemsRoot = function() { return this.vdom }
            }
            patchQuoted(zone) {
                zone['onDragCancel'] = () => {}
            }
            patchNullish(lib) {
                lib.declaredPerspectives ??= () => []
            }
            patchChildMember() {
                let me = this;
                me.zone.onDragCancel = () => {}
            }
            patchCallResult() {
                let me = this;
                me.getReference('btn').handler = () => me.onClick()
            }
            patchChained(owner) {
                let me = this;
                owner.getVdomUpdateMeta = me.motionMetaHandler = () => ({})
            }
            patchShadowedMe(items) {
                let me = this;
                items.forEach(me => { me.onDragCancel = () => {} })
            }
            patchReassignedLocal(zones) {
                let cfg = {};
                for (cfg of zones) {
                    cfg.onDragCancel = () => {}
                }
            }
            patchNestedPlainChild(zone) {
                let cfg = {zone};
                cfg.zone.onDragCancel = () => {}
            }
            patchNestedFunctionReassign(zone) {
                let cfg = {};
                let reset = function() { cfg = zone };
                reset();
                cfg.onDragCancel = () => {}
            }
        `))).toEqual([
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchArrow', line: 4},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchFunction', line: 7},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchQuoted', line: 10},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchNullish', line: 13},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchChildMember', line: 16},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchCallResult', line: 20},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchChained', line: 24},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchShadowedMe', line: 28},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchReassignedLocal', line: 32},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchNestedPlainChild', line: 38},
            {file: probeFile, rule: 'no-instance-method-patch', name: 'Probe.patchNestedFunctionReassign', line: 42}
        ])
    });

    test('flags positional rest-parameter unpacking while allowing genuine pass-through forwarding and shadowed locals', () => {
        expect(ruleFindings('no-positional-rest-dodge', classSource(`
            destroy(...args) {
                super.destroy(...args)
            }
            forward(first, ...args) {
                let {length} = args;
                return length ? this.delegate(first, ...args) : args.map(item => item.id)
            }
            tailArg(...args) {
                return args.at(-1)
            }
            loopDynamic(...args) {
                let total = 0;
                for (let i = 0; i < args.length; i++) total += args[i];
                return total
            }
            shadowed(...args) {
                let nested = [1, 2];
                {
                    let args = nested;
                    if (args[0]) return args[1]
                }
                return [nested].map(args => args[0])
            }
        `))).toEqual([]);

        expect(ruleFindings('no-positional-rest-dodge', classSource(`
            declDestructure(...args) {
                let [a, b, c] = args;
                return a + b + c
            }
            assignDestructure(...args) {
                let a, b;
                [a, b] = args;
                return a + b
            }
            spreadCopyDestructure(...args) {
                let [a, b] = [...args];
                return a + b
            }
            paramDestructure(...[a, b, c]) {
                return a + b + c
            }
            objectIndexDestructure(...args) {
                let {0: a, 1: b} = args;
                return a + b
            }
            numericIndex(...args) {
                return args[0] + args[1]
            }
            stringNumericIndex(first, ...rest) {
                return first + rest['0']
            }
            nestedArrowIndex(...args) {
                return [1].map(() => args[0])
            }
        `))).toEqual([
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.declDestructure', line: 4},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.assignDestructure', line: 8},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.spreadCopyDestructure', line: 13},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.paramDestructure', line: 17},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.objectIndexDestructure', line: 20},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.numericIndex', line: 24},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.stringNumericIndex', line: 27},
            {file: probeFile, rule: 'no-positional-rest-dodge', name: 'Probe.nestedArrowIndex', line: 30}
        ])
    });

    test('flags SCREAMING_SNAKE_CASE Neo-owned identifiers while allowing lowerCamelCase, quoted wire keys, and external reads', () => {
        const cleanSource = `${baseImport}
import {LEGACY_CONST} from './legacy.mjs';
import {LEGACY_OTHER as legacyOther} from './legacy.mjs';
const labelShaders = {vertex: ''},
      wireMap      = {'RUN_STARTED': 'onRunStarted', 'CHANGES_REQUESTED': 'C'};

export {labelShaders};

class Probe extends Base {
    static defaultDoneStatuses = ['done']
    previewSchema = {}

    readBoundary(gl, externalObj) {
        let {FOO_BAR: fooBar, NESTED: [innerValue]} = externalObj,
            buffer                                  = gl.ARRAY_BUFFER,
            envMode                                 = globalThis.process?.env?.NODE_ENV,
            me                                      = externalObj;
        this.normalField = LEGACY_CONST;
        me.EXTERNAL_PROP = 1;
        return [fooBar, innerValue, buffer, envMode, legacyOther, wireMap['RUN_STARTED']]
    }

    reassignedMe(externalObj) {
        let me = this;
        me = externalObj;
        me.EXTERNAL_PROP = 2
    }

    shadowedMe(externalObj) {
        let me = this;
        {
            let me = externalObj;
            me.EXTERNAL_PROP = 3
        }
        return [1].map(me => {
            me.EXTERNAL_PROP = 4;
            return me
        })
    }
}
export default Neo.setupClass(Probe);`;

        expect(ruleFindings('no-screaming-snake-case', cleanSource)).toEqual([]);

        const badSource = `${baseImport}
import MAX_ROWS from './maxRows.mjs';
import * as NS_ROWS from './maxRows.mjs';
import {maxRows as ALIAS_ROWS, LEGACY_REEXPORT} from './maxRows.mjs';
export * as ALL_ROWS from './maxRows.mjs';
export {MAX_PIXELS} from './PosterPlan.mjs';
export {LEGACY_REEXPORT};
const DESK_ROLES = {},
      A_B        = 1,
      _LEAD_FLAG = true,
      validLocal = 2;
export {validLocal as BAD_EXPORT};

class Probe extends Base {
    static DAY_MS = 86400000
    PREVIEW_SCHEMA = {}
    #PRIVATE_FLAG = false

    GET_DATA(MAX_RETRY, externalObj) {
        let me             = this,
            {BAD_DESTRUCT} = externalObj,
            [ARR_ITEM]     = [1],
            wire           = {RUN_STARTED: 'onRunStarted'},
            fn             = (ARROW_ARG) => {
                me.ME_ARROW_CONST = ARROW_ARG;
                return ARROW_ARG
            };
        this.ASSIGNED_CONST = 5;
        me.ME_ASSIGNED_CONST = 6;
        try {
            return [MAX_ROWS, NS_ROWS, ALIAS_ROWS, DESK_ROLES, A_B, _LEAD_FLAG, BAD_DESTRUCT, ARR_ITEM, wire, fn(MAX_RETRY)]
        } catch (ERR_CODE) {
            return ERR_CODE
        }
    }

    #RUN_STEP() {}
}
export default Neo.setupClass(Probe);`;

        expect(ruleFindings('no-screaming-snake-case', badSource)).toEqual([
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'MAX_ROWS', line: 2},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'NS_ROWS', line: 3},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'ALIAS_ROWS', line: 4},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'ALL_ROWS', line: 5},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'MAX_PIXELS', line: 6},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'LEGACY_REEXPORT', line: 7},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'DESK_ROLES', line: 8},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'A_B', line: 9},
            {file: probeFile, rule: 'no-screaming-snake-case', name: '_LEAD_FLAG', line: 10},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'BAD_EXPORT', line: 12},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.DAY_MS', line: 15},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.PREVIEW_SCHEMA', line: 16},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.#PRIVATE_FLAG', line: 17},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.GET_DATA', line: 19},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'MAX_RETRY', line: 19},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'BAD_DESTRUCT', line: 21},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'ARR_ITEM', line: 22},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'RUN_STARTED', line: 23},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'ARROW_ARG', line: 24},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.ME_ARROW_CONST', line: 25},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.ASSIGNED_CONST', line: 28},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.ME_ASSIGNED_CONST', line: 29},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'ERR_CODE', line: 32},
            {file: probeFile, rule: 'no-screaming-snake-case', name: 'Probe.#RUN_STEP', line: 37}
        ]);

        // Pattern defaults (variable, catch, loop, nested declarations), counted once each.
        expect(ruleFindings('no-screaming-snake-case', 'const {x = {BAD_KEY: 1}} = opts;').map(({name}) => name))
            .toEqual(['BAD_KEY']);
        expect(ruleFindings('no-screaming-snake-case', 'const {BAD_VAR = {BAD_KEY: 1}} = opts;').map(({name}) => name))
            .toEqual(['BAD_VAR', 'BAD_KEY']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { try {} catch ({x = {BAD_KEY: 1}}) {} } }').map(({name}) => name))
            .toEqual(['BAD_KEY']);
        expect(ruleFindings('no-screaming-snake-case', 'for (let {x = {BAD_LOOP: 1}} of list) {}').map(({name}) => name))
            .toEqual(['BAD_LOOP']);
        expect(ruleFindings('no-screaming-snake-case', 'const {x = (() => { const BAD_INNER = 1; return BAD_INNER })()} = opts;').map(({name}) => name))
            .toEqual(['BAD_INNER']);
        expect(ruleFindings('no-screaming-snake-case', 'for (let {x = {BAD_FOR: 1}} = item; x; x = null) {}').map(({name}) => name))
            .toEqual(['BAD_FOR']);

        // Lexical `me` binding resolution: inner reassignment/shadowing, loop target rebinding, unmodified `for` alias.
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; { let me = other; me = next; me.BAD_KEY = 1; } me.GOOD_TEST = 2; } }').map(({name}) => name))
            .toEqual(['C.GOOD_TEST']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; { let me = other; me.BAD_KEY = 1; } me.GOOD_TEST = 2; } }').map(({name}) => name))
            .toEqual(['C.GOOD_TEST']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(others) { let me = this; for (me of others) me.AA_BB = 1; } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(obj) { let me = this; for (me in obj) me.AA_BB = 1; } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { for (let me = this, i = 0; i < 2; ++i) me.AA_BB = i; } }').map(({name}) => name))
            .toEqual(['C.AA_BB']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(other) { for (let me = this, i = 0; i < 2; me = other, ++i) me.AA_BB = i; } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(other) { for (let me = this, i = 0; i < 2; ++i) { me = other; me.AA_BB = i; } } }').map(({name}) => name))
            .toEqual([]);
        // Lexical block/switch/function/loop-header shadowing owns the entire scope, including closures before the inner declaration.
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; { const run = () => me.AA_BB = 1; let me = other; run() } } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { const run = () => me.AA_BB = 1; let me = this; run() } }').map(({name}) => name))
            .toEqual(['C.AA_BB']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; { const run = () => me.AA_BB = 1; let me = this; me = other; run() } me.GOOD_TEST = 2; } }').map(({name}) => name))
            .toEqual(['C.GOOD_TEST']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; { const run = () => me.AA_BB = 1; function me() {} run() } me.GOOD_TEST = 2; } }').map(({name}) => name))
            .toEqual(['C.GOOD_TEST']);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(x) { let me = this; switch (x) { case 1: { const run = () => me.AA_BB = 1; run() } break; case 2: let me = other; break; } } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f(ok) { let me = this; const a = () => { const run = () => me.AA_BB = 1; if (ok) { var me = other } run() }; a() } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; for (let run = () => me.AA_BB = 1, me = other, i = 0; i < 1; ++i) run() } }').map(({name}) => name))
            .toEqual([]);
        expect(ruleFindings('no-screaming-snake-case', 'class C { f() { let me = this; const K = class me { m() { me.AA_BB = 1 } }; me.GOOD_TEST = 2; return K } }').map(({name}) => name))
            .toEqual(['C.GOOD_TEST']);

        // Order-independent indirect imported re-export, retaining the single-report local declaration control.
        expect(ruleFindings('no-screaming-snake-case', "export {A_BB}; import {A_BB} from './x.mjs';").map(({name}) => name))
            .toEqual(['A_BB']);
        expect(ruleFindings('no-screaming-snake-case', "import {A_BB} from './x.mjs'; export {A_BB};").map(({name}) => name))
            .toEqual(['A_BB']);
        expect(ruleFindings('no-screaming-snake-case', 'const A_BB = 1; export {A_BB};').map(({name}) => name))
            .toEqual(['A_BB'])
    });

    test('--since lists the findings added after a ref, without reading or writing the baseline', () => {
        withRecordedDebt(({cwd, oldFile, baseline, git, commit, run}) => {
            const addedFile    = 'src/Added.mjs',
                  baselinePath = path.join(cwd, baseline),
                  unchanged    = run('--since', 'HEAD');

            expect(unchanged.status, unchanged.stderr).toBe(0);
            expect(unchanged.stdout).toContain('OK');

            fs.writeFileSync(path.join(cwd, oldFile), classSource('#redraw() {}\n#another() {}\nrun() {}'));
            fs.writeFileSync(path.join(cwd, addedFile), classSource('#added() {}'));
            git('add', oldFile, addedFile);
            commit('Add debt');
            fs.writeFileSync(baselinePath, 'not a baseline');

            const added = run('--since', 'HEAD~1');
            expect(added.status, added.stderr).toBe(1);
            expect(added.stdout).toBe([
                addedFile,
                '  class-summary-first (1): Probe',
                '  method-jsdoc (1): Probe.#added',
                '  no-private-methods (1): Probe.#added',
                oldFile,
                '  method-jsdoc (2): Probe.#another, Probe.run',
                '  method-order (1): Probe.#another',
                '  no-private-methods (1): Probe.#another',
                'check-coding-guidelines: 7 finding(s) added since HEAD~1.\n'
            ].join('\n'));
            expect(fs.readFileSync(baselinePath, 'utf8')).toBe('not a baseline');

            // A repeated name keeps its multiplicity: only the second run() is new.
            fs.writeFileSync(path.join(cwd, oldFile), classSource('#redraw() {}\n#another() {}\nrun() {}\nrun() {}'));
            git('add', oldFile);
            commit('Repeat a method');
            const repeated = run('--since', 'HEAD~1');
            expect(repeated.status, repeated.stderr).toBe(1);
            expect(repeated.stdout).toBe(`${oldFile}\n  method-jsdoc (1): Probe.run\ncheck-coding-guidelines: 1 finding(s) added since HEAD~1.\n`);

            // Debt paid since the ref is not reported.
            fs.writeFileSync(path.join(cwd, oldFile), classSource(''));
            git('add', oldFile);
            commit('Pay debt');
            const paid = run('--since', 'HEAD~3');
            expect(paid.status, paid.stderr).toBe(1);
            expect(paid.stdout).toContain(addedFile);
            expect(paid.stdout).not.toContain(oldFile);

            for (const args of [['--since'], ['--since', '--staged'], ['--since', 'HEAD', '--staged'], ['--since', 'HEAD', oldFile]]) {
                const usage = run(...args);
                expect(usage.status, args.join(' ')).toBe(1);
                expect(usage.stderr, args.join(' ')).toContain('Usage')
            }
            expect(run('--since', 'no-such-ref').status).toBe(1)
        })
    })
});
