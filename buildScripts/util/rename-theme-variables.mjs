#!/usr/bin/env node
/**
 * @module buildScripts/util/rename-theme-variables
 * @summary Applies custom-property rename maps (`theme-variable-renames.json`, per-group fragment
 * directories, or repeatable `--map` inputs) across stylesheets, `.html` fixtures, `.mjs` modules/specs,
 * `.github/CODING_GUIDELINES.md`, and `learn`/`apps`/`docs`/`examples` Markdown docs, reports dynamic
 * `--...${...}` templates and dynamic/indirect or dashless `setCssVariable` calls, and verifies zero old names remain.
 * Indirect keys held in outer JS variables (`const key = '...'; Neo.setCssVariable({key, ...})`)
 * are surfaced in `dynamicTemplates` for manual inspection rather than rewritten via JS data-flow analysis.
 *
 * Designed to run idempotently and fail closed on `neomjs/neo`, sibling repositories, and installed workspaces:
 *
 *     node ./buildScripts/util/rename-theme-variables.mjs
 *     node ./buildScripts/util/rename-theme-variables.mjs --verify-targets-free
 *     node ./buildScripts/util/rename-theme-variables.mjs --map ./buildScripts/util/theme-variable-renames-apps-and-examples.json --map ./buildScripts/util/theme-variable-renames-apps-and-examples --check
 *     node ./buildScripts/util/rename-theme-variables.mjs --root ../neo-agent-institution
 *     node ./node_modules/neo.mjs/buildScripts/util/rename-theme-variables.mjs --root .
 *     node ./buildScripts/util/rename-theme-variables.mjs --check --root .
 */
import fs                from 'node:fs';
import path              from 'node:path';
import {fileURLToPath}   from 'node:url';
import isEntryModule     from './isEntryModule.mjs';
import {stripJsComments} from './check-theme-class-prefix.mjs';

const
    dirname         = path.dirname(fileURLToPath(import.meta.url)),
    defaultRoot     = path.resolve(dirname, '../..'),
    defaultMapPath  = path.join(dirname, 'theme-variable-renames.json'),
    appsMapFileName = 'theme-variable-renames-apps-and-examples.json',
    appsMapDirName  = 'theme-variable-renames-apps-and-examples',
    DOC_FILES       = new Set(['.github/CODING_GUIDELINES.md']),
    DOC_ROOT_DIRS   = new Set(['apps', 'docs', 'examples', 'learn']),
    IGNORED_DIRS    = new Set([
        '.git',
        '.neo-ai-data',
        '.stage',
        'coverage',
        'dist',
        'dist-artifacts',
        'node_modules',
        'output',
        'playwright-report',
        'test-results'
    ]),
    KNOWN_BOOL_FLAGS = new Set(['--check', '--dry-run', '--json', '--verify-targets-free']),
    KNOWN_OPT_FLAGS  = new Set(['--map', '--root']),
    TARGET_EXTS      = new Set(['.css', '.html', '.mjs', '.scss']),
    CUSTOM_PROP_RE   = /(?<![<!A-Za-z0-9_-])(--[A-Za-z0-9_-]+)(?![A-Za-z0-9_-])/g,
    DYNAMIC_PROP_RE  = /`[^`]*?(?<![A-Za-z0-9_$}])(--[A-Za-z0-9_-]*\$\{[^`\n]+)`/g;

/**
 * @summary Validates that `dirPath` exists and is a directory; throws fail-closed otherwise.
 * @param {String} dirPath
 * @returns {String} Resolved absolute directory path.
 */
function assertExistingDirectory(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) {
        throw new Error('A non-empty --root directory path is required.')
    }

    const resolved = path.resolve(dirPath);

    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Target --root directory does not exist or is not a directory: "${resolved}"`)
    }

    return resolved
}

/**
 * @summary Expands a single `.json` file path, a directory of `*.json` fragment maps, or an array of
 * file/directory paths into an ordered, deduplicated list of regular `.json` map files; fails closed on
 * missing paths, empty arrays, empty fragment directories, or duplicate resolved file inputs.
 * @param {String|String[]} mapInput
 * @returns {String[]}
 */
function resolveMapFiles(mapInput) {
    const rawItems = Array.isArray(mapInput) ? mapInput : [mapInput];

    if (rawItems.length === 0) {
        throw new Error('A non-empty --map file or directory path is required.')
    }

    const
        files = [],
        seen  = new Set();

    for (const item of rawItems) {
        if (typeof item !== 'string' || !item.trim()) {
            throw new Error('A non-empty --map file or directory path is required.')
        }

        const resolved = path.resolve(item);

        if (!fs.existsSync(resolved)) {
            throw new Error(`Rename --map path does not exist: "${resolved}"`)
        }

        const stat = fs.statSync(resolved);

        if (stat.isFile()) {
            if (seen.has(resolved)) {
                throw new Error(`Duplicate --map file input: "${resolved}"`)
            }

            seen.add(resolved);
            files.push(resolved);
            continue
        }

        if (stat.isDirectory()) {
            const jsonFiles = fs.readdirSync(resolved, {withFileTypes: true})
                .filter(entry => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.json'))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(entry => path.join(resolved, entry.name));

            if (jsonFiles.length === 0) {
                throw new Error(`Rename --map directory "${resolved}" contains no .json fragment files.`)
            }

            for (const jsonFile of jsonFiles) {
                if (seen.has(jsonFile)) {
                    throw new Error(`Duplicate --map file input: "${jsonFile}"`)
                }

                seen.add(jsonFile);
                files.push(jsonFile)
            }

            continue
        }

        throw new Error(`Rename --map path is neither a file nor a directory: "${resolved}"`)
    }

    return files
}

/**
 * @summary Returns the canonical app/example rename-map inputs (`theme-variable-renames-apps-and-examples.json`
 * plus the sibling `theme-variable-renames-apps-and-examples/` fragment directory when it contains `.json` files).
 * @param {String} [baseDir=dirname]
 * @returns {String[]}
 */
export function getAppsAndExamplesMapPaths(baseDir = dirname) {
    const
        resolvedBase = assertExistingDirectory(baseDir),
        filePath     = path.join(resolvedBase, appsMapFileName),
        dirPath      = path.join(resolvedBase, appsMapDirName),
        paths        = [];

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        paths.push(filePath)
    }

    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
        const hasFragments = fs.readdirSync(dirPath, {withFileTypes: true})
            .some(entry => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.json'));

        if (hasFragments) {
            paths.push(dirPath)
        }
    }

    if (paths.length === 0) {
        throw new Error(`No app/example rename map file or fragment directory found under "${resolvedBase}"`)
    }

    return paths
}

/**
 * @summary Resolves the target workspace directory, failing closed when invoked from inside `node_modules`
 * without an explicit `--root` / `root` path (preventing silent `0`-match runs against the already-migrated package).
 * @param {String} [explicitRoot]
 * @param {String} [defaultRootDir=defaultRoot]
 * @returns {String} Resolved absolute directory path.
 */
function resolveTargetRoot(explicitRoot, defaultRootDir = defaultRoot) {
    if (explicitRoot !== undefined) {
        return assertExistingDirectory(explicitRoot)
    }

    if (typeof defaultRootDir !== 'string' || !defaultRootDir.trim()) {
        throw new Error('A non-empty --root directory path is required.')
    }

    const resolvedDefault = path.resolve(defaultRootDir);

    if (resolvedDefault.split(path.sep).includes('node_modules')) {
        throw new Error(
            'Running rename-theme-variables from inside node_modules requires an explicit --root <workspace-dir> (for example: --root .).'
        )
    }

    return assertExistingDirectory(resolvedDefault)
}

/**
 * @summary Parses CLI arguments and fails closed on missing operands, flag-shaped operands (`--root --check`),
 * unknown flags, or implicit `node_modules` package roots without `--root`. `--map` may be repeated and accepts
 * either `.json` files or directories of `.json` fragments.
 * @param {String[]} args `process.argv.slice(2)`
 * @param {Object} [options={}]
 * @param {String} [options.defaultRootDir=defaultRoot]
 * @returns {{check: Boolean, dryRun: Boolean, jsonMode: Boolean, mapPath: String|String[], root: String, verifyTargetsFree: Boolean}}
 */
export function parseCliArgs(args, {defaultRootDir = defaultRoot} = {}) {
    const mapInputs = [];

    let check             = false,
        dryRun            = false,
        jsonMode          = false,
        verifyTargetsFree = false,
        explicitRoot;

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];

        if (KNOWN_BOOL_FLAGS.has(arg)) {
            if (arg === '--check')               check             = true;
            if (arg === '--dry-run')             dryRun            = true;
            if (arg === '--json')                jsonMode          = true;
            if (arg === '--verify-targets-free') verifyTargetsFree = true;
            continue
        }

        if (KNOWN_OPT_FLAGS.has(arg)) {
            const value = args[i + 1];

            if (!value || value.startsWith('-')) {
                throw new Error(`Option "${arg}" requires a path operand (received "${value ?? ''}").`)
            }

            if (arg === '--root') explicitRoot = value;
            if (arg === '--map')  mapInputs.push(path.resolve(value));
            i++;
            continue
        }

        throw new Error(`Unknown CLI argument "${arg}". Usage: rename-theme-variables.mjs [--root <dir>] [--map <file-or-dir> ...] [--dry-run] [--check] [--verify-targets-free] [--json]`)
    }

    const
        root    = resolveTargetRoot(explicitRoot, defaultRootDir),
        mapPath = mapInputs.length === 0
            ? defaultMapPath
            : mapInputs.length === 1
                ? mapInputs[0]
                : mapInputs;

    resolveMapFiles(mapPath);

    return {check, dryRun, jsonMode, mapPath, root, verifyTargetsFree}
}

/**
 * @summary Returns 1-based line numbers for arbitrary offsets in `text`.
 * @param {String} text
 * @returns {(offset: Number) => Number}
 */
function createLineLocator(text) {
    const lineStarts = [0];

    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') {
            lineStarts.push(i + 1)
        }
    }

    return offset => {
        let low  = 0,
            high = lineStarts.length - 1;

        while (low <= high) {
            const mid = (low + high) >> 1;

            if (lineStarts[mid] <= offset) {
                low = mid + 1
            } else {
                high = mid - 1
            }
        }

        return high + 1
    }
}

/**
 * @summary Advances past a JavaScript single/double-quoted string or template literal starting at `start`,
 * handling escapes and nested `${...}` expressions inside template literals.
 * @param {String} source
 * @param {Number} start Index of opening `'`, `"`, or `` ` ``.
 * @returns {{end: Number, hasInterpolation: Boolean}}
 */
function skipJsQuoted(source, start) {
    const quote = source[start];
    let   i     = start + 1,
        hasInterpolation = false;

    while (i < source.length) {
        const ch = source[i];

        if (ch === '\\') {
            i += 2;
            continue
        }

        if (quote === '`' && ch === '$' && source[i + 1] === '{') {
            hasInterpolation = true;
            i += 2;
            let braceDepth = 1;

            while (i < source.length && braceDepth > 0) {
                const inner = source[i];

                if (inner === "'" || inner === '"' || inner === '`') {
                    i = skipJsQuoted(source, i).end;
                    continue
                }

                if (inner === '/' && source[i + 1] === '/') {
                    while (i < source.length && source[i] !== '\n') i++;
                    continue
                }

                if (inner === '/' && source[i + 1] === '*') {
                    i += 2;
                    while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
                    i += 2;
                    continue
                }

                if (inner === '{') braceDepth++;
                else if (inner === '}') braceDepth--;
                i++
            }

            continue
        }

        if (ch === quote) {
            return {end: i + 1, hasInterpolation}
        }

        i++
    }

    return {end: source.length, hasInterpolation}
}

/**
 * @summary Advances past JavaScript whitespace, `//` line comments, and `/* ... *\/` block comments starting at `pos`.
 * @param {String} source
 * @param {Number} pos
 * @returns {Number}
 */
function skipWsAndComments(source, pos) {
    let cursor = pos;

    while (cursor < source.length) {
        const ch = source[cursor];

        if (/\s/.test(ch)) {
            cursor++;
            continue
        }

        if (ch === '/' && source[cursor + 1] === '/') {
            cursor += 2;
            while (cursor < source.length && source[cursor] !== '\n') cursor++;
            continue
        }

        if (ch === '/' && source[cursor + 1] === '*') {
            cursor += 2;
            while (cursor < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')) cursor++;
            cursor = Math.min(source.length, cursor + 2);
            continue
        }

        break
    }

    return cursor
}

/**
 * @summary Matches an object-literal `key` property name (`key`, `'key'`, `"key"`, `` `key` ``, or `['key']`) at `pos`,
 * allowing comments and whitespace before and after `:` (`key: /* note *\/ 'button-background-color'`).
 * @param {String} source
 * @param {Number} pos
 * @returns {Number} Index of the value token after `:`, or `-1` when `pos` does not start a `key:` property.
 */
function matchKeyPropertyValueStart(source, pos) {
    let cursor = pos;

    if (/^key(?![A-Za-z0-9_$])/.test(source.slice(cursor))) {
        cursor += 3
    } else if (source[cursor] === "'" || source[cursor] === '"' || source[cursor] === '`') {
        const {end, hasInterpolation} = skipJsQuoted(source, cursor);

        if (hasInterpolation || source.slice(cursor + 1, end - 1) !== 'key') {
            return -1
        }

        cursor = end
    } else if (source[cursor] === '[') {
        const inner = skipWsAndComments(source, cursor + 1);

        if (source[inner] !== "'" && source[inner] !== '"' && source[inner] !== '`') {
            return -1
        }

        const {end, hasInterpolation} = skipJsQuoted(source, inner);

        if (hasInterpolation || source.slice(inner + 1, end - 1) !== 'key') {
            return -1
        }

        const closeBracket = skipWsAndComments(source, end);

        if (source[closeBracket] !== ']') {
            return -1
        }

        cursor = closeBracket + 1
    } else {
        return -1
    }

    const colonIdx = skipWsAndComments(source, cursor);

    if (source[colonIdx] !== ':') {
        return -1
    }

    return skipWsAndComments(source, colonIdx + 1)
}

/**
 * @summary Scans `.mjs` source for `setCssVariable({...})` calls using balanced brace/quote/comment tracking,
 * extracting top-level `key:` properties regardless of property order, inline comments (`key: /* note *\/ '...'`),
 * or nested object literals (e.g. `setCssVariable({value: compute({r: 1}), key: 'button-background-color'})`).
 * @param {String} source
 * @returns {Array<{contentEnd?: Number, contentStart?: Number, key?: String, kind: 'literal'|'template'|'expression', line: Number, raw: String}>}
 */
export function scanSetCssVariableCalls(source) {
    const
        calls  = [],
        lineOf = createLineLocator(source),
        callRe = /(?<![A-Za-z0-9_$])setCssVariable(?![A-Za-z0-9_$])/y;

    let i = 0;

    while (i < source.length) {
        const
            ch   = source[i],
            next = source[i + 1];

        if (ch === "'" || ch === '"' || ch === '`') {
            i = skipJsQuoted(source, i).end;
            continue
        }

        if (ch === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') i++;
            continue
        }

        if (ch === '/' && next === '*') {
            i += 2;
            while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
            i += 2;
            continue
        }

        callRe.lastIndex = i;
        const match = callRe.exec(source);

        if (!match) {
            i++;
            continue
        }

        const openParen = skipWsAndComments(source, callRe.lastIndex);

        if (source[openParen] !== '(') {
            i = callRe.lastIndex;
            continue
        }

        const openBrace = skipWsAndComments(source, openParen + 1);

        if (source[openBrace] !== '{') {
            i = openParen + 1;
            continue
        }

        // Walk the balanced `{ ... }` config object passed to `setCssVariable(`
        const callCalls = [];
        let   cursor    = openBrace + 1,
            braceDepth   = 1,
            parenDepth   = 0,
            bracketDepth = 0,
            expectProp   = true;

        while (cursor < source.length && braceDepth > 0) {
            const nextToken = skipWsAndComments(source, cursor);

            if (nextToken !== cursor) {
                cursor = nextToken;
                continue
            }

            const c = source[cursor];

            if (braceDepth === 1 && parenDepth === 0 && bracketDepth === 0 && expectProp) {
                const valStart = matchKeyPropertyValueStart(source, cursor);

                if (valStart !== -1) {
                    let litStart      = valStart,
                        parenWrappers = 0;

                    while (source[litStart] === '(') {
                        parenWrappers++;
                        litStart = skipWsAndComments(source, litStart + 1)
                    }

                    const
                        valLine = lineOf(litStart < source.length ? litStart : valStart),
                        first   = source[litStart];

                    if (first === "'" || first === '"' || first === '`') {
                        const {end, hasInterpolation} = skipJsQuoted(source, litStart);
                        let   afterLit                = end,
                            unwrapped = true;

                        for (let p = 0; p < parenWrappers; p++) {
                            const closeP = skipWsAndComments(source, afterLit);

                            if (source[closeP] !== ')') {
                                unwrapped = false;
                                break
                            }

                            afterLit = closeP + 1
                        }

                        const nextDelim = skipWsAndComments(source, afterLit);

                        if (unwrapped && (nextDelim >= source.length || source[nextDelim] === ',' || source[nextDelim] === '}')) {
                            const
                                raw   = source.slice(litStart, end),
                                inner = source.slice(litStart + 1, end - 1);

                            if (first === '`' && hasInterpolation) {
                                callCalls.push({kind: 'template', line: valLine, raw})
                            } else if (!inner.includes('\\')) {
                                callCalls.push({
                                    contentEnd  : end - 1,
                                    contentStart: litStart + 1,
                                    key         : inner,
                                    kind        : 'literal',
                                    line        : valLine,
                                    raw
                                })
                            } else {
                                callCalls.push({kind: 'expression', line: valLine, raw})
                            }

                            cursor     = afterLit;
                            expectProp = false;
                            continue
                        }
                    }

                    // Non-string expression up to top-level `,` or closing `}`
                    let exprCursor = valStart,
                        subBrace   = 0,
                        subParen   = 0,
                        subBracket = 0;

                    while (exprCursor < source.length) {
                        const ec = source[exprCursor];

                        if (ec === "'" || ec === '"' || ec === '`') {
                            exprCursor = skipJsQuoted(source, exprCursor).end;
                            continue
                        }

                        if (ec === '/' && source[exprCursor + 1] === '/') {
                            while (exprCursor < source.length && source[exprCursor] !== '\n') exprCursor++;
                            continue
                        }

                        if (ec === '/' && source[exprCursor + 1] === '*') {
                            exprCursor += 2;
                            while (exprCursor < source.length && !(source[exprCursor] === '*' && source[exprCursor + 1] === '/')) exprCursor++;
                            exprCursor += 2;
                            continue
                        }

                        if (subBrace === 0 && subParen === 0 && subBracket === 0 && (ec === ',' || ec === '}')) {
                            break
                        }

                        if (ec === '{')      subBrace++;
                        else if (ec === '}') subBrace--;
                        else if (ec === '(') subParen++;
                        else if (ec === ')') subParen--;
                        else if (ec === '[') subBracket++;
                        else if (ec === ']') subBracket--;

                        exprCursor++
                    }

                    const rawExpr = source.slice(valStart, exprCursor).trim();

                    if (rawExpr) {
                        callCalls.push({kind: 'expression', line: valLine, raw: rawExpr})
                    }

                    cursor     = exprCursor;
                    expectProp = false;
                    continue
                }

                // ES6 shorthand `{key, ...}` or `{..., key}` passes an outer identifier `key`
                if (/^key(?![A-Za-z0-9_$])/.test(source.slice(cursor))) {
                    const afterKey = skipWsAndComments(source, cursor + 3);

                    if (source[afterKey] === ',' || source[afterKey] === '}' || source[afterKey] === '=') {
                        callCalls.push({kind: 'expression', line: lineOf(cursor), raw: 'key'});
                        cursor     = cursor + 3;
                        expectProp = false;
                        continue
                    }
                }
            }

            if (c === "'" || c === '"' || c === '`') {
                cursor     = skipJsQuoted(source, cursor).end;
                expectProp = false;
                continue
            }

            if (c === '{') {
                braceDepth++;
                expectProp = false
            } else if (c === '}') {
                braceDepth--;
                expectProp = false
            } else if (c === '(') {
                parenDepth++;
                expectProp = false
            } else if (c === ')') {
                parenDepth = Math.max(0, parenDepth - 1);
                expectProp = false
            } else if (c === '[') {
                bracketDepth++;
                expectProp = false
            } else if (c === ']') {
                bracketDepth = Math.max(0, bracketDepth - 1);
                expectProp = false
            } else if (c === ',' && braceDepth === 1 && parenDepth === 0 && bracketDepth === 0) {
                expectProp = true
            } else {
                expectProp = false
            }

            cursor++
        }

        // Ignore function/method parameter destructuring declarations (`setCssVariable({key, theme}) { ... }`)
        let prevIdx = match.index - 1;
        while (prevIdx >= 0 && /\s/.test(source[prevIdx])) prevIdx--;

        const
            afterBrace      = skipWsAndComments(source, cursor),
            afterCloseParen = source[afterBrace] === ')' ? skipWsAndComments(source, afterBrace + 1) : -1,
            isMethodDecl    = source[prevIdx] !== '.' && afterCloseParen !== -1 && source[afterCloseParen] === '{';

        if (!isMethodDecl) {
            calls.push(...callCalls)
        }

        i = cursor
    }

    return calls
}

/**
 * @summary Collects target files under `root`: all `.css`, `.html`, `.mjs`, and `.scss` files plus
 * `.github/CODING_GUIDELINES.md` and `.md` files under `learn/`, `apps/`, `docs/` (excluding `docs/output`),
 * and `examples/`, skipping generated/ignored directories and any map file or map directory.
 * Fails closed when `root` does not exist or is not a directory.
 * @param {String} root
 * @param {String|String[]} [resolvedMapPath]
 * @returns {String[]}
 */
export function collectTargetFiles(root, resolvedMapPath) {
    const
        resolvedRoot = assertExistingDirectory(root),
        rawMaps      = Array.isArray(resolvedMapPath) ? resolvedMapPath : (resolvedMapPath ? [resolvedMapPath] : []),
        mapFiles     = new Set(),
        mapDirs      = new Set(),
        results      = [];

    for (const item of rawMaps) {
        if (!item) continue;
        const abs = path.resolve(item);

        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
            mapDirs.add(abs)
        } else {
            mapFiles.add(abs)
        }
    }

    function walk(currentDir, inDocTree) {
        const dirEntries = fs.readdirSync(currentDir, {withFileTypes: true})
            .sort((a, b) => a.name.localeCompare(b.name));

        for (const entry of dirEntries) {
            if (entry.isSymbolicLink()) continue;

            const
                full = path.join(currentDir, entry.name),
                abs  = path.resolve(full),
                rel  = path.relative(resolvedRoot, full).replaceAll('\\', '/');

            if (entry.isDirectory()) {
                if (IGNORED_DIRS.has(entry.name) || mapDirs.has(abs)) continue;
                if (rel === 'docs/output') continue;

                walk(full, inDocTree || DOC_ROOT_DIRS.has(rel));
                continue
            }

            if (mapFiles.has(abs)) continue;

            const ext = path.extname(entry.name);

            if (TARGET_EXTS.has(ext) || ((inDocTree || DOC_FILES.has(rel)) && ext === '.md')) {
                results.push(full)
            }
        }
    }

    walk(resolvedRoot, false);

    return results
}

/**
 * @summary Loads and validates one or more rename-map JSON files or directories of `*.json` fragments (`{rules, entries}`).
 * Merges all inputs' `rules` fail-closed before validating `entries`, so rule references resolve identically regardless of
 * input order while rejecting duplicate `oldName` keys, duplicate `to`/`split` targets, conflicting rule descriptions, or
 * cross-fragment chained renames. An entry renames (`to`), splits into several names (`split`, at least two distinct
 * `--neo-` names) or is dropped (`dropped: true` with a one-line `reason`); a split or dropped name is never rewritten.
 * When `options.root` is supplied, also verifies that every target custom property in the merged map is free across target
 * files under `options.root` (including dashless `setCssVariable({..., key: '<target-without-dashes>'})` calls in `.mjs` files).
 * @param {String|String[]} [mapPath=defaultMapPath]
 * @param {Object} [options={}]
 * @param {String} [options.root] Optional repository root to check for pre-existing target collisions.
 * @returns {{entries: Map<String, {to?: String, split?: String[], dropped?: Boolean, rule: String, reason?: String}>, rules: Object<String, String>}}
 */
export function loadRenameMap(mapPath = defaultMapPath, {root} = {}) {
    const
        mapFiles             = resolveMapFiles(mapPath),
        parsedMaps           = [],
        rules                = {},
        ruleSourceByKey      = new Map(),
        entries              = new Map(),
        entrySourceByOldName = new Map(),
        targets              = new Map();

    for (const resolvedMapPath of mapFiles) {
        const parsed = JSON.parse(fs.readFileSync(resolvedMapPath, 'utf8'));

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`Invalid rename map JSON in "${resolvedMapPath}": expected a top-level object with non-empty "entries".`)
        }

        if (parsed.rules !== undefined && (!parsed.rules || typeof parsed.rules !== 'object' || Array.isArray(parsed.rules))) {
            throw new Error(`Invalid rename map in "${resolvedMapPath}": "rules" must be a plain object when provided.`)
        }

        if (!parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
            throw new Error(`Invalid rename map in "${resolvedMapPath}": "entries" must be a non-empty plain object.`)
        }

        const
            fileRules  = parsed.rules || {},
            rawEntries = Object.entries(parsed.entries);

        if (rawEntries.length === 0) {
            throw new Error(`Invalid rename map in "${resolvedMapPath}": "entries" must contain at least one rename mapping.`)
        }

        for (const [ruleKey, desc] of Object.entries(fileRules)) {
            if (typeof desc !== 'string' || !desc.trim()) {
                throw new Error(`Invalid rule "${ruleKey}" in "${resolvedMapPath}": rule description must be a non-empty string.`)
            }

            if (Object.hasOwn(rules, ruleKey) && rules[ruleKey] !== desc) {
                throw new Error(
                    `Conflicting rule definition for "${ruleKey}" between "${ruleSourceByKey.get(ruleKey)}" and "${resolvedMapPath}"`
                )
            }

            rules[ruleKey] = desc;
            if (!ruleSourceByKey.has(ruleKey)) ruleSourceByKey.set(ruleKey, resolvedMapPath)
        }

        parsedMaps.push({rawEntries, resolvedMapPath})
    }

    for (const {rawEntries, resolvedMapPath} of parsedMaps) {
        for (const [oldName, spec] of rawEntries) {
            if (entries.has(oldName)) {
                throw new Error(
                    `Duplicate rename source "${oldName}" in "${entrySourceByOldName.get(oldName)}" and "${resolvedMapPath}"`
                )
            }

            if (!spec || (typeof spec !== 'string' && (typeof spec !== 'object' || Array.isArray(spec)))) {
                throw new Error(`Invalid rename entry "${oldName}" in ${resolvedMapPath}: expected an entry object or target string.`)
            }

            const
                to      = typeof spec === 'string' ? spec : spec?.to,
                rule    = typeof spec === 'object' ? spec?.rule : undefined,
                reason  = typeof spec === 'object' ? spec?.reason : undefined,
                split   = typeof spec === 'object' ? spec?.split : undefined,
                dropped = typeof spec === 'object' ? spec?.dropped : undefined;

            // A later move can split a name into several or drop it: the map records what it became, never a dead target.
            if (split !== undefined || dropped !== undefined) {
                if (!oldName.startsWith('--') || to !== undefined || (split !== undefined && dropped !== undefined)) {
                    throw new Error(`Entry "${oldName}" in ${resolvedMapPath} takes exactly one of "to", "split" or "dropped"`)
                }

                if (dropped !== undefined && (dropped !== true || typeof reason !== 'string' || !reason.trim())) {
                    throw new Error(`Dropped entry "${oldName}" in ${resolvedMapPath} needs "dropped": true and a one-line reason`)
                }

                if (split !== undefined && (!Array.isArray(split) || new Set(split).size < 2 ||
                    split.some(name => typeof name !== 'string' || !name.startsWith('--neo-')))) {
                    throw new Error(`Split entry "${oldName}" in ${resolvedMapPath} needs at least two distinct --neo- names`)
                }
            } else if (!oldName.startsWith('--') || typeof to !== 'string' || !to.startsWith('--')) {
                throw new Error(`Invalid rename entry "${oldName}" -> "${to}" in ${resolvedMapPath}`)
            }

            if (oldName === to || split?.includes(oldName)) {
                throw new Error(`Identity rename entry "${oldName}" in ${resolvedMapPath}`)
            }

            if (!rule && !reason) {
                throw new Error(`Entry "${oldName}" in ${resolvedMapPath} must state a rule or a one-line reason`)
            }

            if (rule) {
                for (const part of rule.split('+')) {
                    const trimmed = part.trim();

                    if (!Object.hasOwn(rules, trimmed)) {
                        throw new Error(`Entry "${oldName}" references unknown rule "${trimmed}" in ${resolvedMapPath}`)
                    }
                }
            }

            for (const target of split ?? (dropped ? [] : [to])) {
                if (targets.has(target)) {
                    const prev = targets.get(target);
                    throw new Error(
                        `Duplicate rename target "${target}" from "${prev.oldName}" (${prev.source}) and "${oldName}" (${resolvedMapPath})`
                    )
                }

                targets.set(target, {oldName, source: resolvedMapPath})
            }

            entries.set(oldName, {
                ...(split ? {split} : dropped ? {dropped: true} : {to}),
                rule,
                ...(reason ? {reason} : {})
            });
            entrySourceByOldName.set(oldName, resolvedMapPath)
        }
    }

    for (const [oldName, {split, to}] of entries) {
        for (const target of split ?? (to ? [to] : [])) {
            if (entries.has(target)) {
                throw new Error(`Chained rename "${oldName}" -> "${target}" is forbidden; map directly to final name`)
            }
        }
    }

    if (root !== undefined && root !== null) {
        const
            resolvedRoot = assertExistingDirectory(root),
            files        = collectTargetFiles(resolvedRoot, mapPath);

        for (const file of files) {
            const
                rel      = path.relative(resolvedRoot, file).replaceAll('\\', '/'),
                fileText = fs.readFileSync(file, 'utf8'),
                lines    = fileText.split('\n');

            for (let i = 0; i < lines.length; i++) {
                for (const match of lines[i].matchAll(CUSTOM_PROP_RE)) {
                    const token = match[1];

                    if (targets.has(token)) {
                        throw new Error(
                            `Rename target "${token}" (from "${targets.get(token).oldName}") already exists in ${rel}:${i + 1}`
                        )
                    }
                }
            }

            if (file.endsWith('.mjs')) {
                for (const call of scanSetCssVariableCalls(fileText)) {
                    if (call.kind !== 'literal') continue;

                    const dashed = call.key.startsWith('--') ? call.key : '--' + call.key;

                    if (targets.has(dashed)) {
                        throw new Error(
                            `Rename target "${dashed}" (from "${targets.get(dashed).oldName}") already exists as setCssVariable key "${call.key}" in ${rel}:${call.line}`
                        )
                    }
                }
            }
        }
    }

    return {entries, rules}
}

/**
 * @summary Replaces exact `--old-name` custom-property tokens and dashless `setCssVariable({..., key: 'old-name'})`
 * calls in `.mjs` files using `entries`.
 * @param {String} content
 * @param {Map<String, {to: String}>} entries
 * @param {Boolean} [isMjs=false]
 * @returns {{changed: Boolean, count: Number, nextContent: String}}
 */
export function rewriteContent(content, entries, isMjs = false) {
    let count       = 0,
        nextContent = content;

    if (isMjs) {
        const dashlessEdits = scanSetCssVariableCalls(nextContent)
            .filter(call => call.kind === 'literal' && !call.key.startsWith('--') && entries.get('--' + call.key)?.to)
            .sort((a, b) => b.contentStart - a.contentStart);

        for (const edit of dashlessEdits) {
            const mapped = entries.get('--' + edit.key);

            nextContent = nextContent.slice(0, edit.contentStart) + mapped.to.slice(2) + nextContent.slice(edit.contentEnd);
            count++
        }
    }

    nextContent = nextContent.replace(CUSTOM_PROP_RE, (full, token) => {
        const mapped = entries.get(token);

        if (!mapped?.to) {
            return full
        }

        count++;
        return mapped.to
    });

    return {
        changed: nextContent !== content,
        count,
        nextContent
    }
}

/**
 * @summary Runs the theme-variable rename (or check/dry-run) over `root`.
 * Fails closed when `root` or `mapPath` does not exist, or when `root` is omitted while running inside `node_modules`.
 * @param {Object} [options={}]
 * @param {Boolean} [options.check=false] Verify zero old names remain without modifying files.
 * @param {String} [options.defaultRootDir=defaultRoot]
 * @param {Boolean} [options.dryRun=false] Report what would change without writing files.
 * @param {String|String[]} [options.mapPath=defaultMapPath]
 * @param {String} [options.root]
 * @param {Boolean} [options.verifyTargetsFree=false] Refuse to run if any target already exists in `root`.
 * @returns {{dashlessCalls: String[], dynamicTemplates: String[], modifiedFiles: String[], remainingMatches: Array<{file: String, line: Number, token: String, split?: String[], dropped?: String}>, remainingOldCount: Number, replacements: Number, unmigrated: Number}}
 * `unmigrated` counts the matches of split or dropped names, which no run rewrites.
 */
export function runThemeVariableRename({
    check             = false,
    defaultRootDir    = defaultRoot,
    dryRun            = false,
    mapPath           = defaultMapPath,
    root,
    verifyTargetsFree = false
} = {}) {
    const
        resolvedRoot     = resolveTargetRoot(root, defaultRootDir),
        {entries}        = loadRenameMap(mapPath, verifyTargetsFree ? {root: resolvedRoot} : {}),
        files            = collectTargetFiles(resolvedRoot, mapPath),
        modifiedFiles    = [],
        dashlessCalls    = [],
        dynamicTemplates = [],
        remainingMatches = [];

    let replacements = 0;

    for (const file of files) {
        const
            rel       = path.relative(resolvedRoot, file).replaceAll('\\', '/'),
            isMjs     = file.endsWith('.mjs'),
            current   = fs.readFileSync(file, 'utf8'),
            result    = check ? {changed: false, count: 0, nextContent: current} : rewriteContent(current, entries, isMjs),
            finalText = (check || dryRun) ? result.nextContent : (result.changed ? (fs.writeFileSync(file, result.nextContent, 'utf8'), result.nextContent) : current);

        if (result.changed) {
            modifiedFiles.push(rel);
            replacements += result.count
        }

        const lines = finalText.split('\n');

        for (let i = 0; i < lines.length; i++) {
            for (const match of lines[i].matchAll(CUSTOM_PROP_RE)) {
                if (entries.has(match[1])) {
                    remainingMatches.push({file: rel, line: i + 1, token: match[1], ...recordOf(entries.get(match[1]))})
                }
            }
        }

        if (isMjs) {
            const
                stripped      = stripJsComments(finalText),
                strippedLines = stripped.split('\n');

            for (let i = 0; i < strippedLines.length; i++) {
                for (const match of strippedLines[i].matchAll(DYNAMIC_PROP_RE)) {
                    dynamicTemplates.push(`${rel}:${i + 1}: \`${match[1]}\``)
                }
            }

            for (const call of scanSetCssVariableCalls(finalText)) {
                if (call.kind === 'template' || call.kind === 'expression') {
                    dynamicTemplates.push(`${rel}:${call.line}: setCssVariable key ${call.raw}`)
                } else if (call.kind === 'literal' && !call.key.startsWith('--')) {
                    dashlessCalls.push(`${rel}:${call.line}: setCssVariable key '${call.key}'`);

                    if (entries.has('--' + call.key)) {
                        remainingMatches.push({
                            file : rel,
                            line : call.line,
                            token: '--' + call.key + ' (dashless setCssVariable key)',
                            ...recordOf(entries.get('--' + call.key))
                        })
                    }
                }
            }
        }
    }

    return {
        dashlessCalls,
        dynamicTemplates,
        modifiedFiles,
        remainingMatches,
        remainingOldCount: remainingMatches.length,
        replacements,
        unmigrated       : remainingMatches.filter(hit => hit.split || hit.dropped).length
    }
}

/**
 * @summary What a split or dropped name became, for a match that still holds it; nothing for a plain rename.
 * @param {Object} entry A `loadRenameMap()` entry
 * @returns {{split?: String[], dropped?: String}}
 */
function recordOf(entry) {
    return entry.split ? {split: entry.split} : entry.dropped ? {dropped: entry.reason} : {}
}

if (isEntryModule(import.meta.url)) {
    try {
        const
            {check, dryRun, jsonMode, mapPath, root, verifyTargetsFree} = parseCliArgs(process.argv.slice(2)),
            summary                                                     = runThemeVariableRename({check, dryRun, mapPath, root, verifyTargetsFree});

        if (jsonMode) {
            process.stdout.write(JSON.stringify(summary, null, 2) + '\n')
        } else {
            console.log(`Modified files: ${summary.modifiedFiles.length} (${summary.replacements} replacement(s))`);
            console.log(`Remaining old names (.css, .html, .mjs, docs): ${summary.remainingOldCount}`);
            console.log(`Dynamic custom-property templates (.mjs): ${summary.dynamicTemplates.length}`);
            console.log(`Dashless setCssVariable keys (.mjs): ${summary.dashlessCalls.length}`);

            for (const item of summary.dynamicTemplates) {
                console.log(`  [dynamic] ${item}`)
            }

            for (const item of summary.dashlessCalls) {
                console.log(`  [dashless] ${item}`)
            }

            for (const hit of summary.remainingMatches.slice(0, 20)) {
                const record = hit.split ? ` split into ${hit.split.join(', ')}` : hit.dropped ? ` dropped: ${hit.dropped}` : '';

                console.error(`  [remaining] ${hit.file}:${hit.line} ${hit.token}${record}`)
            }
        }

        // A split or dropped name has no 1:1 target, so it fails every run until its author migrates it by hand.
        if ((check && summary.remainingOldCount > 0) || summary.unmigrated > 0) {
            process.exitCode = 1
        }
    } catch (err) {
        console.error(err?.message || String(err));
        process.exitCode = 1
    }
}
