import {execFileSync} from 'node:child_process';
import crypto         from 'node:crypto';
import fs             from 'node:fs';
import path           from 'node:path';
import process        from 'node:process';
import isEntryModule  from '../../util/isEntryModule.mjs';

/**
 * @module buildScripts/docs/referencePreview/sourceRevision
 * @summary Resolves and verifies the Engine Git commit and package-digest binding for Option E
 * preview Source links.
 *
 * Source links must never be guessed from `package.json#version` (staged and published tarballs
 * share the same version string) and must never inherit `git rev-parse HEAD` from an enclosing
 * consumer or `neomjs/pages` checkout. Only three verified bindings are accepted:
 * 1. A genuine Engine Git checkout whose repository toplevel matches the resolved Engine root.
 * 2. Explicit staged provenance (`NEO_DOCS_SOURCE_COMMIT` + `NEO_DOCS_PACKAGE_DIGEST` or
 *    `<engineRoot>/.neo-source-revision.json`) whose package digest matches the installed Engine files.
 * 3. Integrity-verified npm metadata (`gitHead` in `<engineRoot>/package.json` paired with a
 *    matching `packageDigest` or verified lockfile integrity entry).
 * When none of those bindings holds, returns `status: 'unverified'` so the preview reader renders
 * Source links honestly as unverified rather than emitting broken GitHub URLs.
 */

const COMMIT_SHA_RE    = /^[0-9a-f]{40}$/i;
const DEFAULT_REPO_URL = 'https://github.com/neomjs/neo';
export const ENGINE_SOURCE_ROOTS = ['src', 'ai', 'docs/app'];

/**
 * @summary Normalizes a `package.json` repository URL into a clean HTTPS GitHub repository base URL.
 * @param {String|Object|undefined} repository
 * @returns {String}
 */
export function normalizeRepoUrl(repository) {
    const raw = typeof repository === 'string' ? repository : repository?.url;

    if (!raw || typeof raw !== 'string') {
        return DEFAULT_REPO_URL
    }

    const cleaned = raw
        .trim()
        .replace(/^git\+/, '')
        .replace(/^git@github\.com:/, 'https://github.com/')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '');

    return /^https?:\/\/[^/]+\/[^/]+\/[^/]+$/i.test(cleaned) ? cleaned : DEFAULT_REPO_URL
}

/**
 * @summary Computes a deterministic SHA-256 package digest over the Engine's `package.json`
 * (`name`, `version`) and sorted Engine `.mjs` source files (`src/`, `ai/`, `docs/app/`) so staged
 * or npm-installed Engine trees can be cryptographically verified against a declared source revision.
 * @param {String}   engineRoot  Absolute path to the Engine root (`cwd` or `node_modules/neo.mjs`).
 * @param {String[]} [relFiles]  Optional Engine-relative POSIX paths (defaults to sorted `ENGINE_SOURCE_ROOTS` `.mjs` files).
 * @returns {String} Hex-encoded SHA-256 digest prefixed with `sha256:`.
 */
export function computeEnginePackageDigest(engineRoot, relFiles) {
    const hash    = crypto.createHash('sha256'),
          pkgPath = path.join(engineRoot, 'package.json');

    if (fs.existsSync(pkgPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            hash.update(`pkg:${pkg.name || ''}\0${pkg.version || ''}\0`)
        } catch {
            hash.update('pkg:unreadable\0')
        }
    }

    const files = Array.isArray(relFiles) ? [...relFiles].sort() : collectEngineSourceFiles(engineRoot);

    for (const relPath of files) {
        const absPath = path.join(engineRoot, relPath);
        if (!fs.existsSync(absPath)) continue;
        hash.update(`file:${relPath}\0`);
        if (relPath === 'src/DefaultConfig.mjs') {
            // neomjs/pages toggles only `isGitHubPages` during deploy before running build-all;
            // normalize that single deploy flag so verified tarball provenance holds while any other edit fails closed.
            const normalized = fs.readFileSync(absPath, 'utf8').replace(/isGitHubPages\s*:\s*(?:true|false)/, 'isGitHubPages: <deploy-flag>');
            hash.update(normalized, 'utf8')
        } else {
            hash.update(fs.readFileSync(absPath))
        }
        hash.update('\0')
    }

    return `sha256:${hash.digest('hex')}`
}

/**
 * @summary Collects sorted Engine-relative POSIX `.mjs` paths across every Engine source root
 * eligible for verified Source links (`src/`, `ai/`, `docs/app/`).
 * @param {String} engineRoot
 * @returns {String[]}
 */
export function collectEngineSourceFiles(engineRoot) {
    const results = [];

    const walk = dir => {
        const entries = fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));

        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full)
            } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
                results.push(path.relative(engineRoot, full).split(path.sep).join('/'))
            }
        }
    };

    for (const rootRel of ENGINE_SOURCE_ROOTS) {
        const absRoot = path.join(engineRoot, rootRel);
        if (fs.existsSync(absRoot)) {
            walk(absRoot)
        }
    }

    return results.sort()
}

/**
 * @summary Runs a bounded `git` query inside `cwd`, returning trimmed stdout or `null` on failure.
 * @param {String}   cwd
 * @param {String[]} args
 * @returns {String|null}
 */
function defaultExecGit(cwd, args) {
    try {
        return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
    } catch {
        return null
    }
}

/**
 * @summary Reads optional integrity- and digest-verified `gitHead` metadata for `neo.mjs` from
 * `package.json` or an enclosing `package-lock.json`. Fails closed unless a declared installed-file
 * `packageDigest` matches the live Engine files on disk — a lockfile archive `integrity` alone does
 * not detect post-install edits to `node_modules/neo.mjs`.
 * @param {Object} params
 * @param {String} params.cwd
 * @param {Object} params.enginePkg
 * @param {String} params.packageDigest Live SHA-256 digest computed from installed Engine files.
 * @returns {{commit: String, source: String, integrity: String|null}|null}
 */
function readVerifiedRegistryGitHead({cwd, enginePkg, packageDigest}) {
    const directGitHead = typeof enginePkg?.gitHead === 'string' && COMMIT_SHA_RE.test(enginePkg.gitHead.trim())
        ? enginePkg.gitHead.trim().toLowerCase()
        : null;

    let lockIntegrity = null,
        lockGitHead   = null,
        lockDigest    = null;

    const lockPath = path.join(cwd, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
        try {
            const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf8')),
                  pkgEntry = lockData?.packages?.['node_modules/neo.mjs'];

            if (pkgEntry && pkgEntry.version === enginePkg?.version) {
                if (typeof pkgEntry.integrity === 'string' && pkgEntry.integrity.startsWith('sha512-')) {
                    lockIntegrity = pkgEntry.integrity
                }
                if (typeof pkgEntry.gitHead === 'string' && COMMIT_SHA_RE.test(pkgEntry.gitHead.trim())) {
                    lockGitHead = pkgEntry.gitHead.trim().toLowerCase()
                }
                if (typeof pkgEntry.packageDigest === 'string' && pkgEntry.packageDigest.trim()) {
                    lockDigest = pkgEntry.packageDigest.trim()
                }
            }
        } catch {
            // Unreadable lockfile falls through cleanly to unverified
        }
    }

    const commit         = directGitHead || lockGitHead,
          integrity      = lockIntegrity || enginePkg?._integrity || null,
          declaredDigest = lockDigest || (typeof enginePkg?.packageDigest === 'string' ? enginePkg.packageDigest.trim() : null);

    if (commit && integrity && declaredDigest && declaredDigest === packageDigest) {
        return {
            commit,
            integrity,
            source: 'npm-registry-githead'
        }
    }

    return null
}

/**
 * @summary Resolves the verified Engine commit + package-digest binding for Option E preview Source links.
 * @param {Object}   [options={}]
 * @param {String}   [options.cwd=process.cwd()]     Active workspace working directory.
 * @param {String}   [options.engineRoot]            Resolved Engine root directory (defaults to `cwd` or `cwd/node_modules/neo.mjs`).
 * @param {Boolean}  [options.insideNeo]             Whether `cwd` is itself the Engine repository.
 * @param {Object}   [options.env=process.env]       Environment variables for explicit staged provenance.
 * @param {Function} [options.execGit]               Injectable git runner for deterministic tests.
 * @param {String[]} [options.digestFiles]           Optional subset of Engine-relative files for digesting.
 * @returns {{
 *   status: 'verified'|'unverified',
 *   source: 'git-checkout'|'staged-provenance'|'npm-registry-githead'|'none',
 *   commit: String|null,
 *   repoUrl: String,
 *   packageVersion: String|null,
 *   packageDigest: String,
 *   integrity?: String|null
 * }}
 */
export function resolveSourceRevision({
    cwd         = process.cwd(),
    engineRoot  = null,
    insideNeo   = null,
    env         = process.env,
    execGit     = defaultExecGit,
    digestFiles = null
} = {}) {
    const rootPkgPath  = path.join(cwd, 'package.json'),
          rootPkg      = fs.existsSync(rootPkgPath) ? JSON.parse(fs.readFileSync(rootPkgPath, 'utf8')) : {},
          isEngine     = insideNeo ?? Boolean(rootPkg?.name?.includes('neo.mjs')),
          resolvedRoot = engineRoot
              ? path.resolve(engineRoot)
              : path.resolve(cwd, isEngine ? '.' : 'node_modules/neo.mjs'),
          enginePkgPath = path.join(resolvedRoot, 'package.json'),
          enginePkg     = fs.existsSync(enginePkgPath) ? JSON.parse(fs.readFileSync(enginePkgPath, 'utf8')) : {},
          repoUrl       = normalizeRepoUrl(enginePkg.repository),
          packageVersion = typeof enginePkg.version === 'string' ? enginePkg.version : null,
          packageDigest  = computeEnginePackageDigest(resolvedRoot, digestFiles);

    // 1. Explicit staged provenance (env vars or `<engineRoot>/.neo-source-revision.json`), verified against packageDigest
    const stagedCandidates = [];

    if (env?.NEO_DOCS_SOURCE_COMMIT && env?.NEO_DOCS_PACKAGE_DIGEST) {
        stagedCandidates.push({
            commit       : String(env.NEO_DOCS_SOURCE_COMMIT).trim(),
            packageDigest: String(env.NEO_DOCS_PACKAGE_DIGEST).trim()
        })
    }

    const provenanceFile = path.join(resolvedRoot, '.neo-source-revision.json');
    if (fs.existsSync(provenanceFile)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(provenanceFile, 'utf8'));
            if (parsed?.commit && parsed?.packageDigest) {
                stagedCandidates.push({
                    commit       : String(parsed.commit).trim(),
                    packageDigest: String(parsed.packageDigest).trim()
                })
            }
        } catch {
            // Malformed provenance fails closed
        }
    }

    for (const candidate of stagedCandidates) {
        if (COMMIT_SHA_RE.test(candidate.commit) && candidate.packageDigest === packageDigest) {
            return {
                commit: candidate.commit.toLowerCase(),
                packageDigest,
                packageVersion,
                repoUrl,
                source: 'staged-provenance',
                status: 'verified'
            }
        }
    }

    // 2. Genuine Engine Git checkout: toplevel MUST equal the realpath of the Engine root (never an enclosing repo)
    if (isEngine && fs.existsSync(resolvedRoot)) {
        const topLevel = execGit(resolvedRoot, ['rev-parse', '--show-toplevel']),
              headSha  = execGit(resolvedRoot, ['rev-parse', 'HEAD']);

        if (topLevel && headSha && COMMIT_SHA_RE.test(headSha)) {
            let realRoot = resolvedRoot,
                realTop  = topLevel;
            try {
                realRoot = fs.realpathSync(resolvedRoot);
                realTop  = fs.realpathSync(topLevel)
            } catch {
                // Keep resolved paths when realpath unavailable in synthetic tests
            }

            if (path.resolve(realTop) === path.resolve(realRoot)) {
                return {
                    commit: headSha.toLowerCase(),
                    packageDigest,
                    packageVersion,
                    repoUrl,
                    source: 'git-checkout',
                    status: 'verified'
                }
            }
        }
    }

    // 3. Integrity- and digest-verified npm registry metadata `gitHead` in consumer workspaces
    if (!isEngine) {
        const registryBinding = readVerifiedRegistryGitHead({cwd, enginePkg, packageDigest});
        if (registryBinding) {
            return {
                commit   : registryBinding.commit,
                integrity: registryBinding.integrity,
                packageDigest,
                packageVersion,
                repoUrl,
                source   : registryBinding.source,
                status   : 'verified'
            }
        }
    }

    // 4. Fail-closed unverified binding: never guess from package.json#version or an enclosing repo HEAD
    return {
        commit: null,
        packageDigest,
        packageVersion,
        repoUrl,
        source: 'none',
        status: 'unverified'
    }
}

/**
 * @summary Writes `<engineRoot>/.neo-source-revision.json` binding the exact Engine commit SHA to its
 * deterministic `computeEnginePackageDigest` so published npm tarballs and `neomjs/pages` builds verify
 * Engine Source links fail-closed without relying on a local `.git` directory.
 * @param {Object}   [options={}]
 * @param {String}   [options.engineRoot=process.cwd()] Absolute path to the Engine root.
 * @param {String}   [options.commit]                   Optional explicit 40-char commit SHA (defaults to `git rev-parse HEAD`).
 * @param {Function} [options.execGit]                  Injectable git runner for deterministic tests.
 * @param {String}   [options.outputPath]               Optional explicit output path (defaults to `<engineRoot>/.neo-source-revision.json`).
 * @returns {{commit: String, outputPath: String, packageDigest: String, packageVersion: String|null, repoUrl: String}}
 */
export function writeSourceRevisionFile({
    engineRoot = process.cwd(),
    commit     = null,
    execGit    = defaultExecGit,
    outputPath = null
} = {}) {
    const resolvedRoot = path.resolve(engineRoot),
          resolvedSha  = String(commit || execGit(resolvedRoot, ['rev-parse', 'HEAD']) || '').trim().toLowerCase();

    if (!COMMIT_SHA_RE.test(resolvedSha)) {
        throw new Error(`Cannot write .neo-source-revision.json: invalid or missing 40-char commit SHA (${resolvedSha || 'empty'})`)
    }

    const pkgPath        = path.join(resolvedRoot, 'package.json'),
          enginePkg      = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {},
          packageVersion = typeof enginePkg.version === 'string' ? enginePkg.version : null,
          repoUrl        = normalizeRepoUrl(enginePkg.repository),
          packageDigest  = computeEnginePackageDigest(resolvedRoot),
          targetPath     = path.resolve(outputPath || path.join(resolvedRoot, '.neo-source-revision.json')),
          payload        = {
              commit: resolvedSha,
              packageDigest,
              packageVersion,
              repoUrl
          };

    fs.writeFileSync(targetPath, JSON.stringify(payload, null, 4) + '\n', 'utf8');

    return {...payload, outputPath: targetPath}
}

if (isEntryModule(import.meta.url)) {
    const args      = process.argv.slice(2),
          writeFlag = args.includes('--write'),
          readArg   = flag => {
              const idx = args.indexOf(flag);
              return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null
          },
          engineRoot = readArg('--engine-root') || process.cwd(),
          commit     = readArg('--commit');

    if (!writeFlag) {
        console.error('Usage: node buildScripts/docs/referencePreview/sourceRevision.mjs --write [--commit <sha>] [--engine-root <dir>]');
        process.exit(1)
    }

    const written = writeSourceRevisionFile({commit, engineRoot});
    console.log(`Wrote ${path.relative(process.cwd(), written.outputPath)} (${written.commit.slice(0, 10)}, ${written.packageDigest.slice(0, 19)}...)`)
}
