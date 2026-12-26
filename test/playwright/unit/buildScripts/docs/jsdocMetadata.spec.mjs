import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect, test}  from '@playwright/test';
import {parse}         from 'acorn';
import {buildReferencePreview,
        extractWorkspaceClasses,
        SCHEMA_VERSION}      from '../../../../../buildScripts/docs/referencePreview/build.mjs';
import {resolveClassCatalog} from '../../../../../buildScripts/docs/referencePreview/catalogResolver.mjs';
import {parseJsdocComment}   from '../../../../../buildScripts/docs/referencePreview/jsdocParser.mjs';

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url));

/**
 * @summary Attempts to parse an emitted JS `@example` snippet as a module, async function body,
 * expression, object property list, or class member body so broken copyable snippets fail CI.
 * @param {String} code
 * @returns {String|null} First syntax error message, or `null` when valid.
 */
function syntaxErrorOfExample(code) {
    const candidates = [
        code,
        `async function __example__() {\n${code}\n}`,
        `const __example__ = (\n${code}\n);`,
        `const __example__ = {\n${code}\n};`,
        `class __Example__ {\n${code}\n}`
    ];

    let firstError = null;

    for (const source of candidates) {
        try {
            parse(source, {
                allowAwaitOutsideFunction : true,
                allowReturnOutsideFunction: true,
                ecmaVersion               : 'latest',
                sourceType                : 'module'
            });
            return null
        } catch (error) {
            firstError ??= error.message
        }
    }

    return firstError
}

/**
 * @summary Wraps raw JSDoc body text in a synthetic Acorn block-comment node.
 * @param {String} body Comment body lines without outer delimiters.
 * @returns {Object}
 */
function makeComment(body) {
    return {
        end  : body.length + 5,
        loc  : {start: {line: 1}},
        start: 0,
        type : 'Block',
        value: `*\n${body}\n `
    }
}

test.describe('JSDoc @example, @throws, @see, and @deprecated parsing and shard extraction', () => {
    test('parses multiline, indented, captioned, and fenced @example blocks accurately', () => {
        const parsed = parseJsdocComment(makeComment([
            ' * @summary Sample.',
            ' * @example',
            ' *     data: {',
            ' *         user: {',
            ' *             name: \'Ada\'',
            ' *         }',
            ' *     }',
            ' * @example <caption>Inline caption</caption>',
            ' * const x = 1;',
            ' * @example',
            ' * <caption>Block caption</caption>',
            ' * ```ts',
            ' * const y: number = 2;',
            ' * ```',
            ' * @example',
            ' * ```',
            ' * const z = 3;',
            ' * ```'
        ].join('\n')));

        expect(parsed.examples).toEqual([
            {
                code: 'data: {\n    user: {\n        name: \'Ada\'\n    }\n}',
                lang: 'javascript'
            },
            {
                caption: 'Inline caption',
                code   : 'const x = 1;',
                lang   : 'javascript'
            },
            {
                caption: 'Block caption',
                code   : 'const y: number = 2;',
                lang   : 'ts'
            },
            {
                code: 'const z = 3;',
                lang: 'javascript'
            }
        ])
    });

    test('does not unwrap separate fenced blocks inside one @example', () => {
        const parsed = parseJsdocComment(makeComment([
            ' * @example',
            ' * ```js',
            ' * const a = 1;',
            ' * ```',
            ' * ```js',
            ' * const b = 2;',
            ' * ```'
        ].join('\n')));

        expect(parsed.examples).toEqual([{
            code: '```js\nconst a = 1;\n```\n```js\nconst b = 2;\n```',
            lang: 'javascript'
        }])
    });

    test('parses @throws, @exception, @deprecated, and @see tags across corpus styles', () => {
        const parsed = parseJsdocComment(makeComment([
            ' * @throws {TypeError} - Invalid argument.',
            ' * @throws {Error} Multiline reason',
            ' * continuing on the next line.',
            ' * @exception {RangeError}',
            ' * @throws When the socket is closed.',
            ' * @deprecated Use {@link #nextMethod}',
            ' * instead of this legacy helper.',
            ' * @see Neo.collection.Base',
            ' * @see {@link Neo.data.Store#load load}',
            ' * @see https://developer.mozilla.org/en-US/docs/Web/JavaScript'
        ].join('\n')));

        expect(parsed.throws).toEqual([
            {description: 'Invalid argument.',                                  type: 'TypeError'},
            {description: 'Multiline reason\ncontinuing on the next line.',     type: 'Error'},
            {description: '',                                                   type: 'RangeError'},
            {description: 'When the socket is closed.',                         type: ''}
        ]);
        expect(parsed.deprecated).toBe('Use {@link #nextMethod}\ninstead of this legacy helper.');
        expect(parsed.see).toEqual([
            'Neo.collection.Base',
            '{@link Neo.data.Store#load load}',
            'https://developer.mozilla.org/en-US/docs/Web/JavaScript'
        ]);

        const bareDeprecated = parseJsdocComment(makeComment(' * @deprecated'));
        expect(bareDeprecated.deprecated).toBe(true)
    });

    test('emits codeExamples without colliding with runnable examples and omits empty metadata on shards', async () => {
        const tmpWs  = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-jsdoc-meta-ws-')),
              outDir = path.join(tmpWs, 'out'),
              write  = (rel, content) => {
                  fs.mkdirSync(path.dirname(path.join(tmpWs, rel)), {recursive: true});
                  fs.writeFileSync(path.join(tmpWs, rel), content)
              };

        try {
            write('package.json', JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            write('examples/demo/widget/index.html', '<!doctype html>\n');
            write('src/demo/CustomError.mjs', [
                '/**',
                ' * @class Neo.demo.CustomError',
                ' */',
                'class CustomError {}',
                'export default CustomError;'
            ].join('\n'));
            write('src/demo/Plain.mjs', [
                '/**',
                ' * @summary Class without optional JSDoc metadata.',
                ' * @class Neo.demo.Plain',
                ' */',
                'class Plain {',
                '    static config = {className: \'Neo.demo.Plain\', label: \'ok\'}',
                '    run() {}',
                '}',
                'export default Plain;'
            ].join('\n'));
            write('src/demo/Widget.mjs', [
                '/**',
                ' * @summary Widget carrying all four JSDoc metadata tags.',
                ' * @class Neo.demo.Widget',
                ' * @deprecated Use {@link Neo.demo.Plain}.',
                ' * @example <caption>Create a widget</caption>',
                ' * Neo.create(Widget, {label: \'hi\'});',
                ' * @see Neo.demo.Plain',
                ' * @see https://neomjs.com/',
                ' */',
                'class Widget {',
                '    static config = {',
                '        className: \'Neo.demo.Widget\',',
                '        /**',
                '         * @member {String} label=\'\'',
                '         * @example',
                '         *     label: \'Hello\'',
                '         * @see https://example.com/label',
                '         */',
                '        label: \'\'',
                '    }',
                '    /**',
                '     * @member {String} legacyValue',
                '     * @deprecated Use `label`.',
                '     * @throws {Neo.demo.CustomError} When detached.',
                '     */',
                '    get legacyValue() { return this.label }',
                '    /**',
                '     * @throws {Neo.demo.CustomError} When input is empty.',
                '     * @example',
                '     * widget.parse(\'x\');',
                '     * @see Neo.demo.CustomError',
                '     */',
                '    parse(input) { return input }',
                '}',
                'export default Widget;'
            ].join('\n'));

            const result = await buildReferencePreview({
                      cwd      : tmpWs,
                      files    : ['src/demo/CustomError.mjs', 'src/demo/Plain.mjs', 'src/demo/Widget.mjs'],
                      insideNeo: true,
                      outputDir: outDir
                  }),
                  readCls = id => JSON.parse(fs.readFileSync(path.join(outDir, 'classes', `${id}.json`), 'utf8'));

            expect(result.index.schemaVersion).toBe(SCHEMA_VERSION);
            expect(SCHEMA_VERSION).toBe(2);

            const plain = readCls('Neo.demo.Plain');
            expect(plain.codeExamples).toBeUndefined();
            expect(plain.deprecated).toBeUndefined();
            expect(plain.see).toBeUndefined();
            for (const member of plain.members) {
                expect(member.codeExamples).toBeUndefined();
                expect(member.deprecated).toBeUndefined();
                expect(member.see).toBeUndefined();
                expect(member.throws).toBeUndefined()
            }

            const widget = readCls('Neo.demo.Widget');
            expect(widget.examples).toMatchObject([{path: 'examples/demo/widget/index.html', title: 'Widget'}]);
            expect(widget.codeExamples).toEqual([{
                caption: 'Create a widget',
                code   : 'Neo.create(Widget, {label: \'hi\'});',
                lang   : 'javascript'
            }]);
            expect(widget.deprecated).toBe('Use {@link Neo.demo.Plain}.');
            expect(widget.see).toEqual(['Neo.demo.Plain', 'https://neomjs.com/']);

            const label = widget.members.find(m => m.name === 'label');
            expect(label.codeExamples).toEqual([{code: 'label: \'Hello\'', lang: 'javascript'}]);
            expect(label.see).toEqual(['https://example.com/label']);
            expect(label.throws).toBeUndefined();

            const legacy = widget.members.find(m => m.name === 'legacyValue');
            expect(legacy.deprecated).toBe('Use `label`.');
            expect(legacy.throws).toEqual([{
                description   : 'When detached.',
                type          : 'Neo.demo.CustomError',
                typeReferences: [{classId: 'Neo.demo.CustomError', end: 20, start: 0, status: 'preview'}]
            }]);

            const parseMethod = widget.members.find(m => m.name === 'parse');
            expect(parseMethod.codeExamples).toEqual([{code: 'widget.parse(\'x\');', lang: 'javascript'}]);
            expect(parseMethod.see).toEqual(['Neo.demo.CustomError']);
            expect(parseMethod.throws).toEqual([{
                description   : 'When input is empty.',
                type          : 'Neo.demo.CustomError',
                typeReferences: [{classId: 'Neo.demo.CustomError', end: 20, start: 0, status: 'preview'}]
            }])
        } finally {
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test('extracts live Neo corpus @example, @throws, @see, and @deprecated shards cleanly', async () => {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-jsdoc-meta-live-'));

        try {
            await buildReferencePreview({
                cwd  : repoRoot,
                files: [
                    'src/core/Effect.mjs',
                    'src/state/Provider.mjs',
                    'src/component/Markdown.mjs',
                    'src/collection/Base.mjs',
                    'src/collection/Sorter.mjs',
                    'src/main/addon/DragDrop.mjs',
                    'src/data/normalizer/Path.mjs'
                ],
                insideNeo: true,
                outputDir: tmpOut
            });

            const readCls = id => JSON.parse(fs.readFileSync(path.join(tmpOut, 'classes', `${id}.json`), 'utf8'));

            // Constructor @example tags fold into Neo.core.Effect.codeExamples
            const effect = readCls('Neo.core.Effect');
            expect(effect.examples).toEqual([]);
            expect(effect.codeExamples).toHaveLength(2);
            expect(effect.codeExamples[0].code).toContain('Signature 1');
            expect(effect.codeExamples[1].code).toContain('Signature 2');

            // Fenced markdown @example unwraps cleanly without colliding with runnable examples
            const markdown = readCls('Neo.component.Markdown');
            expect(markdown.examples).toMatchObject([{path: 'examples/component/markdown/index.html'}]);
            expect(markdown.codeExamples).toHaveLength(1);
            expect(markdown.codeExamples[0].lang).toBe('markdown');
            expect(markdown.codeExamples[0].code).not.toContain('```');

            // Member @example tags on configs preserve dedented structure
            const provider = readCls('Neo.state.Provider');
            expect(provider.members.find(m => m.name === 'data').codeExamples[0].code).toMatch(/^data: \{\n {4}user: \{/);

            // Member @deprecated, @throws, and @see on real classes
            const collection = readCls('Neo.collection.Base');
            expect(collection.members.find(m => m.name === 'getCount').deprecated).toContain('this.count');
            expect(collection.members.find(m => m.name === 'getFilteredItems').throws[0].type).toBe('Error');
            expect(collection.members.find(m => m.name === 'endUpdate').see).toEqual(['{@link Neo.collection.Base#startUpdate startUpdate}']);

            const dragDrop = readCls('Neo.main.addon.DragDrop');
            expect(dragDrop.members.find(m => m.name === 'mouseSensor').deprecated).toBe('Use {@link #pointerSensor}.');
            expect(dragDrop.members.find(m => m.name === 'getMouseSensor').deprecated).toBe('Use {@link #getPointerSensor}.');

            const pathNorm = readCls('Neo.data.normalizer.Path');
            expect(pathNorm.members.find(m => m.name === 'splitPath').throws[0].type).toBe('Error');

            const sorter = readCls('Neo.collection.Sorter');
            expect(sorter.see).toEqual(['Neo.collection.Base', 'Neo.data.Store']);
            expect(sorter.members.find(m => m.name === 'sortBy').see).toEqual([
                'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Collator'
            ])
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('every class/member @example in src/ arrives with valid JS, zero raw @example: text, and clean @see entries', async () => {
        const {rawClasses, resolvedList} = await extractWorkspaceClasses({
                  cwd           : repoRoot,
                  excludePattern: /(^|\/|\\)_/,
                  files         : ['src/**/*.mjs'],
                  isEngine      : true
              }),
              catalog                    = resolveClassCatalog(rawClasses),
              // Module-level functions without a class page in the API catalog
              nonClassExampleAllowlist   = new Map([
                  ['src/functional/defineComponent.mjs', 1],
                  ['src/vdom/VNode.mjs', 1]
              ]),
              rawColonTags               = [],
              authoredByFile             = new Map(),
              emittedByFile              = new Map(),
              rawExampleDescriptions     = [],
              brokenJsExamples           = [],
              badSeeEntries              = [];

        for (const relFile of resolvedList) {
            const source = fs.readFileSync(path.join(repoRoot, relFile), 'utf8'),
                  blocks = source.match(/\/\*\*[\s\S]*?\*\//g) || [];

            for (const block of blocks) {
                if (/^\s*\*?\s*@example:/m.test(block)) {
                    rawColonTags.push(relFile)
                }

                const matches = block.match(/^\s*\*?\s*@example:?(\s|$)/gm);
                if (matches) {
                    authoredByFile.set(relFile, (authoredByFile.get(relFile) || 0) + matches.length)
                }
            }
        }

        const checkExamples = (owner, examples) => {
            for (const [idx, ex] of (examples || []).entries()) {
                if ((ex.lang || 'javascript') !== 'javascript') continue;
                const error = syntaxErrorOfExample(ex.code),
                      last  = ex.code.trim().split('\n').at(-1).trim();

                if (error) {
                    brokenJsExamples.push(`${owner}[${idx}]: ${error}`)
                } else if (/^[a-z]+$/i.test(last)) {
                    brokenJsExamples.push(`${owner}[${idx}]: trailing bare identifier "${last}"`)
                }
            }
        };

        const checkSee = (owner, seeList) => {
            for (const entry of seeList || []) {
                if (entry.includes('\n\n') || /^\s*\|/m.test(entry)) {
                    badSeeEntries.push(`${owner}: ${entry.slice(0, 80)}`)
                }
            }
        };

        for (const cls of catalog.values()) {
            const ownCount = (cls.codeExamples?.length || 0) +
                (cls.ownMembers || []).reduce((sum, m) => sum + (m.codeExamples?.length || 0), 0);

            if (ownCount > 0) {
                emittedByFile.set(cls.source, (emittedByFile.get(cls.source) || 0) + ownCount)
            }

            if (/@example:/i.test(cls.description || '')) {
                rawExampleDescriptions.push(cls.id)
            }

            checkExamples(cls.id, cls.codeExamples);
            checkSee(cls.id, cls.see);

            for (const member of cls.ownMembers || []) {
                if (/@example:/i.test(member.description || '')) {
                    rawExampleDescriptions.push(`${cls.id}#${member.name}`)
                }

                checkExamples(`${cls.id}#${member.name}`, member.codeExamples);
                checkSee(`${cls.id}#${member.name}`, member.see)
            }
        }

        const missingExamples = [];
        for (const [file, authored] of authoredByFile.entries()) {
            const emitted = emittedByFile.get(file) || 0,
                  allowed = nonClassExampleAllowlist.get(file) || 0;

            if (authored - emitted !== allowed) {
                missingExamples.push(`${file}: authored=${authored}, emitted=${emitted}, allowedNonClass=${allowed}`)
            }
        }

        expect(rawColonTags).toEqual([]);
        expect(rawExampleDescriptions).toEqual([]);
        expect(missingExamples).toEqual([]);
        expect(brokenJsExamples).toEqual([]);
        expect(badSeeEntries).toEqual([]);

        // Spot-check representative members with JSDoc examples, see references, and trailing prose
        const appWorker  = catalog.get('Neo.worker.App'),
              createInst = appWorker.ownMembers.find(m => m.name === 'createNeoInstance'),
              destroyIns = appWorker.ownMembers.find(m => m.name === 'destroyNeoInstance'),
              mainCls    = catalog.get('Neo.Main'),
              compBase   = catalog.get('Neo.component.Base'),
              headerActs = catalog.get('Neo.dashboard.dock.plugin.HeaderActions'),
              prepareRec = headerActs.ownMembers.find(m => m.name === 'prepareRecreateCandidate');

        expect(createInst.codeExamples.map(ex => ex.caption)).toEqual([
            'Mounting a component into the document.body',
            'Inserting a component into a container'
        ]);
        expect(createInst.codeExamples[0].code).not.toContain('Inserting a component');
        expect(destroyIns.codeExamples).toHaveLength(1);
        expect(mainCls.ownMembers.find(m => m.name === 'getByPath').codeExamples).toHaveLength(2);
        expect(compBase.ownMembers.find(m => m.name === 'waitForDomRect').codeExamples).toHaveLength(1);
        expect(prepareRec.see).toHaveLength(1);
        expect(prepareRec.see[0]).toContain('0029-docking-design.md');
        expect(prepareRec.description).toContain('`live-instance`');
        expect(prepareRec.description).not.toMatch(/^\s*\|/m)
    })
});
