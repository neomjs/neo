import {test, expect}           from '@playwright/test';
import {marked}                 from 'marked';
import fs                       from 'node:fs';
import os                       from 'node:os';
import path                     from 'node:path';
import {publishedMemberDefault} from '../../../../buildScripts/docs/docletPipeline/memberDefaults.mjs';
import {parseModule}            from '../../../../buildScripts/docs/parser/index.mjs';
import {extractFileClasses}     from '../../../../buildScripts/docs/referencePreview/extractor.mjs';
import {findUnparseableTypes}   from '../../../../buildScripts/util/check-jsdoc-types.mjs';
import {checkMemberDoc}         from '../../../../buildScripts/util/codingGuidelinesJsdoc.mjs';

/**
 * Compact JSDoc was proposed to reduce visual bulk around simple declarations. Valid JavaScript and a
 * successful JSDoc invocation do not imply correct metadata, so these arms pin what the PRODUCTION
 * parser actually preserves — the supported subset documented in `.github/CODING_GUIDELINES.md` §12.
 *
 * Every arm compares a one-line form against its multiline control AND asserts the complete metadata
 * explicitly. Equality alone is not enough: two doclets that have both lost their default and their
 * type are equal to each other, so a `toEqual` pair passes while the thing under test is gone. Each
 * arm therefore names the type and the default it expects before comparing.
 *
 * `check-jsdoc-types.mjs` does not cover this: it validates type EXPRESSIONS, not preservation of
 * defaults, descriptions or access.
 *
 * **Every case lives in ONE fixture parsed ONCE.** Parsing per arm meant fourteen `jsdoc` subprocess
 * spawns inside a four-worker unit tier. One parse is also the better instrument: every row is read
 * out of the same parser invocation, so no row can differ from another by parser state.
 */
const CASES = {
    primitiveCompact  : `/** @member {String} primitiveCompact='neo' */`,
    primitiveMultiline: `/**\n     * @member {String} primitiveMultiline='neo'\n     */`,
    nullCompact       : `/** @member {Object|null} nullCompact=null */`,
    nullMultiline     : `/**\n     * @member {Object|null} nullMultiline=null\n     */`,
    describedCompact  : `/** @member {Number} describedCompact=3 The size */`,
    describedMultiline: `/**\n     * The size\n     * @member {Number} describedMultiline=3\n     */`,
    taggedCompact     : `/** @member {Number} taggedCompact=0 @protected */`,
    taggedMultiline   : `/**\n     * @member {Number} taggedMultiline=0\n     * @protected\n     */`,
    arrTightCompact   : `/** @member {String[]} arrTightCompact=['alpha','beta'] */`,
    arrTightMultiline : `/**\n     * @member {String[]} arrTightMultiline=['alpha','beta']\n     */`,
    objTightCompact   : `/** @member {Object} objTightCompact={a:1} */`,
    objTightMultiline : `/**\n     * @member {Object} objTightMultiline={a:1}\n     */`,

    // The whitespace family — preserved cleanly end-to-end by both native extraction and the
    // transitional docletPipeline bridge.
    strSpaceCompact  : `/** @member {String} strSpaceCompact='hello world' */`,
    strSpaceMultiline: `/**\n     * @member {String} strSpaceMultiline='hello world'\n     */`,
    objSpaceCompact  : `/** @member {Object} objSpaceCompact={cn: []} */`,
    objSpaceMultiline: `/**\n     * @member {Object} objSpaceMultiline={a: 1}\n     */`,
    arrSpaceMultiline: `/**\n     * @member {String[]} arrSpaceMultiline=['one two']\n     */`,

    // The escape hatch: a separate @default line preserves whatever the inline form truncates.
    defaultTagStr: `/**\n     * @member {String} defaultTagStr\n     * @default 'hello world'\n     */`,
    defaultTagArr: `/**\n     * @member {String[]} defaultTagArr\n     * @default ['alpha', 'beta']\n     */`,
    defaultTagObj: `/**\n     * @member {Object} defaultTagObj\n     * @default {a: 1}\n     */`
};

let doclets;

/**
 * @summary What `generateDocsJson.mjs` publishes as the description.
 *
 * The generator runs `marked.parse()` over EVERY item's `summary` and `description`, joined, **before** the
 * member-default block. So the shipped description is rendered markdown wrapped in a paragraph, with
 * every apostrophe replaced by its numeric HTML entity — not the raw doclet string. Asserting the raw
 * string certifies a value the build then transforms, which is the same layer error as asserting the
 * parser's `defaultvalue`. The arms below carry the exact published output.
 *
 * @param {Object} member
 * @returns {String|null}
 */
const generatedDescription = member => {
    const prose = [member.summary, member.description].filter(Boolean).join('\n\n');

    return prose ? marked.parse(prose) : null
};

/**
 * @param {String} name The documented member's name.
 * @returns {Object} `{hasDefault, access, defaultvalue, generated, description, publishedDescription, type}`.
 */
const reported = name => {
    const member = doclets.find(doclet => doclet.kind === 'member' && doclet.name === name);

    return {
        publishedDescription: member ? generatedDescription(member) : null,
        // PRESENCE, separately from value. `defaultvalue ?? null` cannot tell a documented `=null`
        // from a member carrying no default at all, so a regression that deletes the key satisfies
        // every value assertion. Measured: `=null` yields the key holding null; no default yields no
        // key — so the discriminator is real rather than assumed.
        hasDefault  : member ? ('defaultvalue' in member) : false,
        access      : member?.access       ?? null,
        defaultvalue: member?.defaultvalue ?? null,
        generated   : member ? publishedMemberDefault(member) : null,
        description : member?.description  ?? null,
        type        : member?.type?.names  ?? null
    }
};

test.describe('compact JSDoc — what the production doclet pipeline preserves', () => {
    let tempDir;

    test.beforeAll(async () => {
        const {parse} = await import('../../../../buildScripts/docs/docletPipeline/index.mjs');

        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-compact-jsdoc-'));

        const file    = path.join(tempDir, 'Probe.mjs'),
              members = Object.entries(CASES)
                  .map(([name, comment]) => `    ${comment}\n    ${name} = null`)
                  .join('\n\n'),
              source  = [
                  '/**',
                  ' * @param {(value: String) => Boolean} fn',
                  ' */',
                  'export function checkArrow(fn) { return fn }',
                  '',
                  '/** @class Probe */',
                  'class Probe {',
                  members,
                  '}',
                  '',
                  'export default Probe;',
                  ''
              ].join('\n');

        fs.writeFileSync(file, source);

        expect(findUnparseableTypes(source), 'arrow function param passes check-jsdoc-types').toEqual([]);
        const {comments} = parseModule(source),
              lossFlags  = [];
        for (const comment of comments) {
            checkMemberDoc(comment, rule => lossFlags.push(rule))
        }
        // Only the deliberately forbidden multi-tag line (`taggedCompact`) triggers compact-jsdoc-loss
        expect(lossFlags).toEqual(['compact-jsdoc-loss']);

        doclets = await parse({
            access        : 'all',
            files         : [file],
            includePattern: '.+\\.(m)js(doc)?$',
            recurse       : true,
            undocumented  : false
        });

        // Non-vacuity: a fixture that produced no member doclets would make every comparison below
        // pass by comparing two empty objects.
        expect(doclets.filter(doclet => doclet.kind === 'member').length)
            .toBeGreaterThanOrEqual(Object.keys(CASES).length)
    });

    test.afterAll(() => {
        tempDir && fs.rmSync(tempDir, {recursive: true, force: true})
    });

    test('SUPPORTED: a whitespace-free primitive default is identical one-line and multiline', () => {
        const compact = reported('primitiveCompact');

        expect(compact.type).toEqual(['String']);
        expect(compact.defaultvalue).toBe(`'neo'`);
        expect(compact.description).toBeNull();
        expect(compact).toEqual(reported('primitiveMultiline'))
    });

    test('SUPPORTED: a null default is identical one-line and multiline, with its type intact', () => {
        const compact = reported('nullCompact');

        // PRESENCE first. `toBeNull()` plus a type check is still satisfied by a doclet whose
        // `defaultvalue` key was deleted outright — the value reads null either way. Only the key
        // tells a documented `=null` apart from a member with no default at all.
        expect(compact.hasDefault, 'the default is present, not merely null-valued').toBe(true);
        expect(compact.type).toEqual(['Object', 'null']);
        expect(compact.defaultvalue).toBeNull();
        expect(compact.generated).toBeNull();
        expect(compact).toEqual(reported('nullMultiline'))
    });

    test('SUPPORTED: a trailing description is identical one-line and multiline', () => {
        const compact = reported('describedCompact');

        expect(compact.type).toEqual(['Number']);
        expect(compact.defaultvalue).toBe(3);
        expect(compact.description).toBe('The size');
        expect(compact).toEqual(reported('describedMultiline'))
    });

    test('SUPPORTED: whitespace-free array and object defaults keep their value in both layouts', () => {
        const arr = reported('arrTightCompact'),
              obj = reported('objTightCompact');

        expect(arr.generated).toBe(`['alpha','beta']`);
        expect(obj.generated).toBe(`{a:1}`);
        expect(reported('arrTightMultiline').generated).toBe(`['alpha','beta']`);
        expect(reported('objTightMultiline').generated).toBe(`{a:1}`);

        expect(arr.description).toBeNull();
        expect(obj.description).toBeNull()
    });

    test('FORBIDDEN: a second tag on one line becomes description text and the access is LOST', () => {
        expect(reported('taggedMultiline').access).toBe('protected');

        expect(reported('taggedCompact').access).toBeNull();
        expect(reported('taggedCompact').description).toContain('@protected')
    });

    test('SUPPORTED: compact and multiline defaults with whitespace stay intact across docletPipeline and native extraction', () => {
        const compactStr   = reported('strSpaceCompact'),
              multilineStr = reported('strSpaceMultiline'),
              compactObj   = reported('objSpaceCompact'),
              multilineObj = reported('objSpaceMultiline'),
              multilineArr = reported('arrSpaceMultiline');

        expect(compactStr.defaultvalue).toBe(`'hello world'`);
        expect(compactStr.description).toBeNull();
        expect(multilineStr.defaultvalue).toBe(`'hello world'`);
        expect(multilineStr.description).toBeNull();

        expect(compactObj.defaultvalue).toBe(`{cn: []}`);
        expect(compactObj.generated).toBe(`{cn: []}`);
        expect(compactObj.description).toBeNull();

        expect(multilineObj.defaultvalue).toBe(`{a: 1}`);
        expect(multilineObj.generated).toBe(`{a: 1}`);
        expect(multilineObj.description).toBeNull();

        expect(multilineArr.defaultvalue).toBe(`['one two']`);
        expect(multilineArr.generated).toBe(`['one two']`);
        expect(multilineArr.description).toBeNull();

        // Native Acorn extractor agrees on compact spaced object default
        const [nativeCls] = extractFileClasses({
            absPath: path.join(tempDir, 'Probe.mjs'),
            source : `/** @class Probe */\nclass Probe {\n    /** @member {Object} _vdom={cn: []} */\n    _vdom = {cn: []}\n}\nexport default Probe;\n`,
            srcPath: 'src/Probe.mjs'
        });
        const vdom = nativeCls.fields.find(f => f.name === '_vdom');
        expect(vdom.default.raw).toBe('{cn: []}');
        expect(vdom.description).toBe('')
    });

    test('SUPPORTED: TypeScript arrow function types pass check-jsdoc-types and docletPipeline end to end', () => {
        const fnDoc = doclets.find(doclet => doclet.kind === 'function' && doclet.name === 'checkArrow');

        expect(fnDoc, 'exported function with TS arrow param parsed without crashing jsdoc-api').toBeTruthy();
        expect(fnDoc.params?.[0]?.name).toBe('fn');
        expect(fnDoc.params?.[0]?.type?.names).toEqual(['function'])
    });

    test('SUPPORTED: separate @default tags preserve string, array, and object defaults without leaking /**', () => {
        const str = reported('defaultTagStr'),
              arr = reported('defaultTagArr'),
              obj = reported('defaultTagObj');

        expect(str.type).toEqual(['String']);
        expect(str.hasDefault).toBe(true);
        expect(str.generated).toBe(`'hello world'`);
        expect(str.description).toBeNull();

        expect(arr.defaultvalue).toBe(`['alpha', 'beta']`);
        expect(arr.generated).toBe(`['alpha', 'beta']`);

        expect(obj.defaultvalue).toBe(`{a: 1}`);
        expect(obj.generated).toBe(`{a: 1}`)
    })
});
