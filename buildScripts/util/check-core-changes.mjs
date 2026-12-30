#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import fs             from 'node:fs';
import path           from 'node:path';
import process        from 'node:process';
import {parseArgs}    from 'node:util';
import isEntryModule  from './isEntryModule.mjs';

/**
 * @module buildScripts/util/check-core-changes
 * @summary Requires an explicit `core-change:` native-attempt witness in the PR body for every PR-owned change to `src/Neo.mjs` or `src/core/**`.
 * @description Inspects the three-dot PR-owned diff (`merge-base(base, HEAD)..HEAD`) so unrelated commits on the base
 * branch never trigger false failures. Models `buildScripts/util/check-file-sizes.mjs` (`size-guard-growth:`) inside
 * `.github/workflows/pr-baseline.yml` (`baseline / guards`).
 * @example node buildScripts/util/check-core-changes.mjs --base origin/dev --pr-body-file /tmp/pr-body.md
 */

const CORE_DECLARATION_PREFIX = 'core-change:',
      CORE_DECLARATION_RE     = /^[ \t]*core-change:[ \t]+`?([^\s`]+)`?[ \t]+—[ \t]+(.+?):[ \t]+(\S(?:.*\S)?)[ \t]*$/u,
      SCRIPT_OR_SPEC_RE       = /(?:^|\s)`?[\w./-]+\.(?:spec\.)?(?:m?js|cjs|ts)`?(?:\s|$)|^npm run [\w:.-]+/u;

/**
 * @summary Reports whether a repository-relative path is a protected Engine core module (`src/Neo.mjs` or `src/core/**`).
 * @param {String} file Candidate repository-relative path.
 * @returns {Boolean}
 */
export function isProtectedCorePath(file) {
    return typeof file === 'string'
        && file.length > 0
        && !path.posix.isAbsolute(file)
        && !file.includes('\\')
        && path.posix.normalize(file) === file
        && !file.split('/').includes('..')
        && file.endsWith('.mjs')
        && (file === 'src/Neo.mjs' || file.startsWith('src/core/'))
}

/**
 * @summary Reports whether the witness target names a concrete runnable script, spec file, or npm script rather than prose alone.
 * @param {String} witness Raw `<script or spec>` segment.
 * @returns {Boolean}
 */
export function isRunnableWitness(witness) {
    const cleaned = String(witness || '').trim().replace(/^`|`$/g, '');

    if (!cleaned || cleaned.includes('..') || cleaned.startsWith('/')) {
        return false
    }

    return SCRIPT_OR_SPEC_RE.test(cleaned)
}

/**
 * @summary Parses exact `core-change: <file> — <script or spec>: <where today's Engine fails>` declarations from a PR body.
 * @param {String} body Pull-request body markdown.
 * @returns {{declarations: Map<String, {witness: String, failure: String}>, malformed: String[], duplicates: String[]}}
 */
export function parseCoreChangeDeclarations(body) {
    const declarations = new Map(),
          malformed    = [],
          duplicates   = [];

    String(body || '').split(/\r\n|[\n\r]/u).forEach(line => {
        const trimmed = line.trimStart();

        if (!trimmed.startsWith(CORE_DECLARATION_PREFIX)) {
            return
        }

        const match = CORE_DECLARATION_RE.exec(line);

        if (!match) {
            malformed.push(line);
            return
        }

        const [, file, rawWitness, failure] = match,
              witness                       = rawWitness.trim().replace(/^`|`$/g, '');

        if (!isProtectedCorePath(file) || !isRunnableWitness(witness) || !failure.trim()) {
            malformed.push(line);
            return
        }

        if (declarations.has(file) || duplicates.includes(file)) {
            declarations.delete(file);
            duplicates.includes(file) || duplicates.push(file);
            malformed.push(line);
            return
        }

        declarations.set(file, {failure: failure.trim(), witness})
    });

    return {declarations, duplicates, malformed}
}

/**
 * @summary Executes a git command inside the target repository checkout.
 * @param {String} root Target repository root.
 * @param {...String} args Git argument vector.
 * @returns {String}
 */
function git(root, ...args) {
    return execFileSync('git', args, {cwd: root, encoding: 'utf8'})
}

/**
 * @summary Returns sorted protected Engine core paths touched by PR-owned commits (`merge-base(base, head)..head`).
 * @param {Object} options
 * @param {String} options.base Base git revision or ref.
 * @param {String} [options.head='HEAD'] Head git revision or ref.
 * @param {String} [options.root=process.cwd()] Target repository root.
 * @returns {String[]}
 */
export function protectedCorePaths({base, head='HEAD', root=process.cwd()}) {
    const baseRevision = git(root, 'rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim(),
          headRevision = git(root, 'rev-parse', '--verify', '--end-of-options', `${head}^{commit}`).trim(),
          mergeBase    = git(root, 'merge-base', baseRevision, headRevision).trim(),
          changed      = git(root, 'diff', '--name-only', '--no-renames', '-z', mergeBase, headRevision)
              .split('\0')
              .filter(Boolean);

    return [...new Set(changed.filter(isProtectedCorePath))].sort()
}

/**
 * @summary Evaluates PR-owned core file changes against parsed `core-change:` body declarations.
 * @param {Object} options
 * @param {String[]} options.changedCorePaths Protected core paths changed by the PR.
 * @param {{declarations: Map<String, {witness: String, failure: String}>, malformed: String[], duplicates: String[]}} options.parsed Parsed body declarations.
 * @returns {{violations: Array<{file: String, reason: String}>, unusedDeclarations: String[]}}
 */
export function evaluateCoreChanges({changedCorePaths, parsed}) {
    const changedSet         = new Set(changedCorePaths),
          violations         = [],
          unusedDeclarations = [];

    parsed.malformed.forEach(line => {
        violations.push({
            file  : '<pr-body>',
            reason: `malformed or duplicate core-change declaration: ${line.trim()}`
        })
    });

    changedCorePaths.forEach(file => {
        if (!parsed.declarations.has(file)) {
            violations.push({
                file,
                reason: `missing valid declaration — add: core-change: ${file} — <script or spec>: <where today's Engine fails>`
            })
        }
    });

    parsed.declarations.forEach((_, file) => {
        if (!changedSet.has(file)) {
            unusedDeclarations.push(file)
        }
    });

    return {unusedDeclarations, violations}
}

/**
 * @summary Runs the Engine core-change witness guard CLI.
 * @returns {Number} Process exit code (`0` pass, `1` violation or invocation error).
 */
function main() {
    const {values} = parseArgs({
        allowPositionals: false,
        options         : {
            base          : {type: 'string', short: 'b'},
            head          : {type: 'string', default: 'HEAD'},
            help          : {type: 'boolean', short: 'h', default: false},
            'pr-body-file': {type: 'string'},
            'repo-root'   : {type: 'string'}
        }
    });

    if (values.help) {
        console.log('Usage: node buildScripts/util/check-core-changes.mjs --base <ref> [--head <ref>] [--pr-body-file <path>] [--repo-root <path>]');
        return 0
    }

    if (!values.base) {
        console.error('check-core-changes: --base <ref> is required.');
        return 1
    }

    try {
        const root             = values['repo-root'] ? path.resolve(process.cwd(), values['repo-root']) : process.cwd(),
              changedCorePaths = protectedCorePaths({base: values.base, head: values.head, root}),
              body             = values['pr-body-file']
                  ? fs.readFileSync(path.resolve(root, values['pr-body-file']), 'utf8')
                  : '',
              parsed           = parseCoreChangeDeclarations(body),
              result           = evaluateCoreChanges({changedCorePaths, parsed});

        result.unusedDeclarations.forEach(file => {
            console.warn(`IGNORED unused core-change declaration: ${file}`)
        });

        if (changedCorePaths.length === 0 && result.violations.length === 0) {
            console.log('check-core-changes: no src/Neo.mjs or src/core/** files changed in this PR.');
            return 0
        }

        if (result.violations.length > 0) {
            console.error(`\ncheck-core-changes: ${result.violations.length} violation(s).`);
            console.error('Required format: core-change: <file> — <script or spec>: <where today\'s Engine fails>');
            result.violations.forEach(({file, reason}) => {
                console.error(`  ${file}: ${reason}`)
            });
            return 1
        }

        console.log(`check-core-changes: ${changedCorePaths.length} protected core file(s) verified with core-change declarations, 0 violations.`);
        return 0
    } catch (error) {
        console.error(`check-core-changes: ${error.message}`);
        return 1
    }
}

if (isEntryModule(import.meta.url)) {
    process.exit(main())
}
