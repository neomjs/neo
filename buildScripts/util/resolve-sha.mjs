import {spawnSync}                                                                 from 'node:child_process';
import {createHash}                                                                from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync} from 'node:fs';
import os                                                                          from 'node:os';
import path                                                                        from 'node:path';
import process                                                                     from 'node:process';
import {fileURLToPath}                                                             from 'node:url';
import isEntryModule                                                               from './isEntryModule.mjs';

/**
 * @module buildScripts/util/resolve-sha
 * @summary Resolves a commit id which git answers with `unknown revision`, because the history rewrite of 21 August
 * 2026 replaced it, to its successor.
 *
 * On that day `git filter-repo` purged three generated data files from `neo` and `pages`. In `neo` 7,308 commits got a
 * new id and 261 were dropped. Tickets, pull requests, ADRs and release notes written before then still cite the old
 * ids, and git answers them as it answers an id that never existed. That answer does not say whether the commit
 * existed. This tool does.
 *
 * The old-to-new maps are the SHA bridge which the ticket of the rewrite (`bridge.ticket`) published in nine of its
 * comments. They are fetched once, checked against the digests pinned below and kept in a cache folder. No map data
 * lives in this repository.
 *
 * Usage:
 *   npm run resolve-sha -- <id> [<id> ...]             the successor of each id (7 to 40 hex characters)
 *   npm run resolve-sha -- --scan <path> [<path> ...]  every citation of a pre-rewrite commit below a path
 *
 * `NEO_SHA_BRIDGE_DIR` names a folder which already holds the extracted maps, for a host without network or `xz`.
 * Resolving exits 1 when an id has no successor. A scan is a report and exits 0.
 *
 * The maps cover that one rewrite. An id they do not know may be a current one, one of the few commits which earlier
 * force pushes discarded from the tip of `dev` (those stand in no map), or no commit at all. The tool cannot tell these
 * apart: its answer for such an id says that this rewrite did not replace it, never that the commit did not exist.
 */

/**
 * Where the bridge is kept, and the digests which pin its archive and its two commit maps.
 * @type {Object}
 */
export const bridge = Object.freeze({
    archiveSha256: '4994a6ca16c912d3ac237883ee514ae1efb66148d78ff30721361c38a9d7a97d',
    commentsUrl  : 'https://api.github.com/repos/neomjs/neo/issues/17376/comments?per_page=100',
    ticket       : 'neomjs/neo#17376',

    maps: {
        neo: {
            file  : 'neo-commit-map-v2.txt',
            sha256: '0ae7f86b3fd9762eb851d906edd78277e01f9fb0ae557d21241082788f7b1239'
        },
        pages: {
            file  : 'pages-commit-map.txt',
            sha256: 'e7e6886a8d07b7d024a1e54262cac870b3be491c8cbe96356402ea1688431e6d'
        }
    }
});

const
    chunkPattern   = /^\[SHA-BRIDGE [^\]]+\]\[archive ([0-9a-f]{64})\]\[chunk (\d+)\/(\d+)\]/,
    fullIdPattern  = /^[0-9a-f]{40}$/,
    idPattern      = /^[0-9a-f]{7,40}$/,
    maxFileSize    = 4_000_000,
    maxLineLength  = 20_000,
    payloadPattern = /```text\r?\n([\s\S]*?)\r?\n```/,
    repoRoot       = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
    skippedFolders = new Set(['.git', 'dist', 'node_modules']),
    tokenPattern   = /\b[0-9a-f]{7,40}\b/g,
    zeroId         = '0'.repeat(40);

const usage = `Usage:
  npm run resolve-sha -- <id> [<id> ...]             the successor of each id (7 to 40 hex characters)
  npm run resolve-sha -- --scan <path> [<path> ...]  every citation of a pre-rewrite commit below a path
`;

/**
 * @summary Says why an id has no successor.
 * @param {{commits: Object[], status: String}} result A result of `resolveSha()`
 * @returns {String}
 */
function explain({commits, status}) {
    const
        [{oldSha, repo} = {}] = commits,
        candidates            = commits.map(commit => `${commit.oldSha} (${commit.repo})`).join(', ');

    return {
        ambiguous: `${commits.length} pre-rewrite commits start with it: ${candidates}`,
        dropped  : `dropped by the rewrite (${repo}): ${oldSha} changed only purged files and has no successor`,
        invalid  : 'not a commit id of 7 to 40 hex characters',
        unknown  : 'not an id which the rewrite of August 2026 replaced'
    }[status]
}

/**
 * @summary The SHA-256 of a buffer, as lower-case hex.
 * @param {Buffer} data
 * @returns {String}
 */
const digestOf = data => createHash('sha256').update(data).digest('hex');

/**
 * @summary Rebuilds the bridge archive from the comments of its ticket and refuses it unless the digest matches.
 *
 * A chunk comment opens with `[SHA-BRIDGE ...][archive <sha256>][chunk NN/MM]` and carries its base64 payload in a
 * fenced `text` block. Chunks are ordered by their own number, and of two comments with one number the earlier wins,
 * so a comment added later cannot break the archive.
 * @param {String[]} bodies                        The bodies of the ticket's comments, oldest first
 * @param {String}   [digest=bridge.archiveSha256] The SHA-256 the archive must have
 * @returns {Buffer} The verified archive
 */
export function assembleArchive(bodies, digest = bridge.archiveSha256) {
    const chunks = [];

    for (const body of bodies) {
        const header = chunkPattern.exec(body);

        if (header?.[1] === digest) {
            chunks[Number(header[2]) - 1] ??= {payload: payloadPattern.exec(body)?.[1] || '', total: Number(header[3])}
        }
    }

    const
        found = chunks.filter(Boolean),
        total = found[0]?.total;

    if (!total || found.length !== total || chunks.length !== total) {
        throw new Error(`found ${found.length} of ${total || 'an unknown number of'} archive chunks`)
    }

    const archive = Buffer.from(found.map(chunk => chunk.payload.replace(/\s+/g, '')).join(''), 'base64');

    if (digestOf(archive) !== digest) {
        throw new Error(`the rebuilt archive does not have SHA-256 ${digest}`)
    }

    return archive
}

/**
 * @summary Reads one `git filter-repo` commit map: a header line, then `<old id> <new id>` per commit.
 *
 * A dropped commit maps to forty zeros and gets `newSha: null`.
 * @param {String} text The content of the map file
 * @param {String} repo The repository the map belongs to
 * @returns {{oldSha: String, newSha: String|null, repo: String}[]}
 */
export function parseCommitMap(text, repo) {
    const commits = [];

    for (const line of text.split('\n')) {
        const [oldSha, newSha] = line.trim().split(/\s+/);

        if (fullIdPattern.test(oldSha) && fullIdPattern.test(newSha)) {
            commits.push({oldSha, newSha: newSha === zeroId ? null : newSha, repo})
        }
    }

    return commits
}

/**
 * @summary Orders the commits of all maps by their old id, the form `findCommits()` searches.
 * @param {Object} maps Map texts by repository name
 * @returns {Object[]} The commits, see `parseCommitMap()`
 */
export function createLookup(maps) {
    return Object.entries(maps)
        .flatMap(([repo, text]) => parseCommitMap(text, repo))
        .sort((a, b) => a.oldSha < b.oldSha ? -1 : a.oldSha > b.oldSha ? 1 : 0)
}

/**
 * @summary The pre-rewrite commits whose id starts with a prefix.
 * @param {Object[]} lookup A result of `createLookup()`
 * @param {String}   prefix Lower-case hex
 * @returns {Object[]}
 */
export function findCommits(lookup, prefix) {
    let low  = 0,
        high = lookup.length;

    while (low < high) {
        const middle = (low + high) >> 1;

        if (lookup[middle].oldSha < prefix) {
            low = middle + 1
        } else {
            high = middle
        }
    }

    while (lookup[high]?.oldSha.startsWith(prefix)) {
        high++
    }

    return lookup.slice(low, high)
}

/**
 * @summary Classifies one id a reader met in the record.
 * @param {Object[]} lookup A result of `createLookup()`
 * @param {String}   token  What was cited, in any case
 * @returns {{token: String, status: String, commits: Object[]}} `status` is `resolved`, `dropped`, `ambiguous`,
 *     `unknown` or `invalid`; `commits` holds the pre-rewrite commits which start with the token
 */
export function resolveSha(lookup, token) {
    const id = String(token).toLowerCase();

    if (!idPattern.test(id)) {
        return {token, status: 'invalid', commits: []}
    }

    const commits = findCommits(lookup, id);

    if (commits.length !== 1) {
        return {token, status: commits.length ? 'ambiguous' : 'unknown', commits}
    }

    return {token, status: commits[0].newSha ? 'resolved' : 'dropped', commits}
}

/**
 * @summary Finds the citations of pre-rewrite commits in a text.
 *
 * A citation is a run of 7 to 40 lower-case hex characters between word boundaries which holds a letter and starts
 * exactly one pre-rewrite commit. The letter keeps issue numbers and time stamps out. A line beyond 20,000 characters
 * is an encoded payload and is skipped.
 * @param {Object[]} lookup A result of `createLookup()`
 * @param {String}   text
 * @returns {{line: Number, token: String, commit: Object}[]}
 */
export function scanText(lookup, text) {
    const citations = [];

    text.split('\n').forEach((content, index) => {
        if (content.length > maxLineLength) {
            return
        }

        for (const [token] of content.matchAll(tokenPattern)) {
            const commits = /[a-f]/.test(token) ? findCommits(lookup, token) : [];

            commits.length === 1 && citations.push({line: index + 1, token, commit: commits[0]})
        }
    });

    return citations
}

/**
 * @summary Lists the files below a path, without symlinks, `.git`, `dist`, `node_modules` and files beyond 4 MB.
 * @param {String} target A file or a folder
 * @returns {String[]}
 */
export function listFiles(target) {
    const stat = lstatSync(target);

    if (stat.isDirectory()) {
        return readdirSync(target)
            .filter(name => !skippedFolders.has(name))
            .sort()
            .flatMap(name => listFiles(path.join(target, name)))
    }

    return stat.isFile() && stat.size <= maxFileSize ? [target] : []
}

/**
 * @summary Whether a clone holds a commit: `null` when git cannot say.
 * @param {String}   sha                               A full commit id
 * @param {Object}   options
 * @param {String}   options.cwd                       The root of the clone
 * @param {Function} [options.spawnSyncImpl=spawnSync]
 * @returns {Boolean|null}
 */
export function isInClone(sha, {cwd, spawnSyncImpl = spawnSync}) {
    const {status} = spawnSyncImpl('git', ['--git-dir', path.join(cwd, '.git'), 'cat-file', '-e', sha], {
        stdio: 'ignore'
    });

    return status === 0 ? true : status === 1 ? false : null
}

/**
 * @summary Reads the commit maps from a folder: nothing unless every map is there with its pinned digest.
 * @param {String} dir
 * @param {Object} [source=bridge] The bridge descriptor
 * @returns {Object|null} Map texts by repository name
 */
export function readMaps(dir, source = bridge) {
    const maps = {};

    for (const [repo, {file, sha256}] of Object.entries(source.maps)) {
        let content;

        try {
            content = readFileSync(path.join(dir, file))
        } catch {
            return null
        }

        if (digestOf(content) !== sha256) {
            return null
        }

        maps[repo] = content.toString('utf8')
    }

    return maps
}

/**
 * @summary Loads the commit maps: from `NEO_SHA_BRIDGE_DIR`, from the cache, or from the comments of the ticket.
 *
 * Fetched bytes reach `tar` only after the archive digest matched, and a map is used only with its own digest. So
 * neither an edited comment nor a foreign file in the cache folder can supply a successor.
 * @param {Object}   [options]
 * @param {Object}   [options.env=process.env]
 * @param {Function} [options.fetchImpl=fetch]
 * @param {Object}   [options.source=bridge]           The bridge descriptor
 * @param {Function} [options.spawnSyncImpl=spawnSync]
 * @param {String}   [options.tmpdir=os.tmpdir()]      The parent of the cache folder
 * @returns {Promise<Object>} Map texts by repository name
 */
export async function loadBridge({
    env           = process.env,
    fetchImpl     = fetch,
    source        = bridge,
    spawnSyncImpl = spawnSync,
    tmpdir        = os.tmpdir()
} = {}) {
    const
        given = env.NEO_SHA_BRIDGE_DIR,
        dir   = given ? path.resolve(given) : path.join(tmpdir, `neo-sha-bridge-${source.archiveSha256.slice(0, 12)}`);

    let maps = readMaps(dir, source);

    if (!maps && given) {
        throw new Error(`NEO_SHA_BRIDGE_DIR (${dir}) does not hold the commit maps with their digests`)
    }

    if (!maps) {
        const response = await fetchImpl(source.commentsUrl, {
            headers: {accept: 'application/vnd.github+json', 'user-agent': 'neo-resolve-sha'}
        });

        if (!response.ok) {
            throw new Error(`GitHub answered ${response.status} for the comments of ${source.ticket}`)
        }

        const
            archive = assembleArchive((await response.json()).map(comment => comment.body), source.archiveSha256),
            files   = Object.values(source.maps).map(map => map.file);

        mkdirSync(dir, {recursive: true});

        const result = spawnSyncImpl('tar', ['-xJf', '-', '-C', dir, ...files], {input: archive});

        if (result.status !== 0) {
            throw new Error(`tar failed on the archive (it needs xz): ${result.error?.message || result.stderr}`)
        }

        maps = readMaps(dir, source)
    }

    if (!maps) {
        throw new Error('the extracted commit maps do not have their pinned digests')
    }

    return maps
}

/**
 * @summary Prints one line per id: its successor, or why there is none.
 * @param {Object}   options
 * @param {String}   options.cwd           The root of the clone which is asked for a successor
 * @param {Object[]} options.lookup        A result of `createLookup()`
 * @param {Function} options.spawnSyncImpl
 * @param {Object}   options.stdout
 * @param {String[]} options.targets       The ids
 * @returns {Number} 0 when every id has a successor, 1 otherwise
 */
export function reportIds({cwd, lookup, spawnSyncImpl, stdout, targets}) {
    let failed = 0;

    for (const target of targets) {
        const result = resolveSha(lookup, target);

        if (result.status === 'resolved') {
            const
                {newSha, repo} = result.commits[0],
                missing        = repo === 'neo' && isInClone(newSha, {cwd, spawnSyncImpl}) === false;

            stdout.write(`${target} -> ${newSha} (${repo}${missing ? ', not in this clone' : ''})\n`)
        } else {
            failed++;
            stdout.write(`${target}: ${explain(result)}\n`)
        }
    }

    return failed ? 1 : 0
}

/**
 * @summary Prints every citation of a pre-rewrite commit below the given paths, then the counts per repository.
 *
 * A file with a NUL byte in its first 8,000 bytes is binary and is not read as text. A file is printed below the path
 * as it was given. A file which several paths reach (a folder and a file in it, one path given twice, a symlink to a
 * folder beside the folder) is read once and printed below the first of them, so the counts describe the files and
 * not the way their paths were spelled.
 * @param {Object}   options
 * @param {String}   options.base    The folder relative paths are resolved against
 * @param {Object[]} options.lookup  A result of `createLookup()`
 * @param {Object}   options.stdout
 * @param {String[]} options.targets The paths
 * @returns {Number} 0
 */
export function reportScan({base, lookup, stdout, targets}) {
    const
        counts = {},
        seen   = new Set();
    let files = 0;

    for (const target of targets) {
        // The native form also gives a folder its stored case, so two spellings of one folder are one root.
        const root = realpathSync.native(path.resolve(base, target));

        for (const file of listFiles(root)) {
            if (seen.has(file)) {
                continue
            }

            seen.add(file);

            const content = readFileSync(file);

            if (content.subarray(0, 8000).includes(0)) {
                continue
            }

            const
                citations = scanText(lookup, content.toString('utf8')),
                shown     = path.join(target, path.relative(root, file));

            citations.length && files++;

            for (const {commit, line, token} of citations) {
                const
                    {newSha, oldSha, repo} = commit,
                    count                  = counts[repo] ??= {citations: 0, commits: new Set()};

                count.citations++;
                count.commits.add(oldSha);
                stdout.write(`${shown}:${line} ${token} -> ${newSha || 'dropped'} (${repo})\n`)
            }
        }
    }

    for (const [repo, count] of Object.entries(counts).sort()) {
        stdout.write(`${repo}: ${count.citations} citations of ${count.commits.size} pre-rewrite commits\n`)
    }

    stdout.write(`files with a citation: ${files}\n`);

    return 0
}

/**
 * @summary Runs the command line and returns the exit code.
 * @param {Object}   [options]
 * @param {String[]} [options.argv=process.argv.slice(2)]
 * @param {String}   [options.cwd]                        The root of the clone, by default this checkout
 * @param {Object}   [options.env=process.env]
 * @param {Function} [options.fetchImpl=fetch]
 * @param {Object}   [options.source=bridge]              The bridge descriptor
 * @param {Function} [options.spawnSyncImpl=spawnSync]
 * @param {Object}   [options.stderr=process.stderr]
 * @param {Object}   [options.stdout=process.stdout]
 * @param {String}   [options.tmpdir=os.tmpdir()]         The parent of the cache folder
 * @returns {Promise<Number>}
 */
export async function run({
    argv          = process.argv.slice(2),
    cwd           = repoRoot,
    env           = process.env,
    fetchImpl     = fetch,
    source        = bridge,
    spawnSyncImpl = spawnSync,
    stderr        = process.stderr,
    stdout        = process.stdout,
    tmpdir        = os.tmpdir()
} = {}) {
    const
        base    = env.INIT_CWD || process.cwd(),
        scan    = argv[0] === '--scan',
        targets = scan ? argv.slice(1) : argv,
        missing = scan && targets.find(target => !existsSync(path.resolve(base, target)));

    if (!targets.length || targets.some(target => target.startsWith('-'))) {
        stderr.write(usage);
        return 1
    }

    if (missing) {
        stderr.write(`resolve-sha: no such path: ${missing}\n`);
        return 1
    }

    let lookup;

    try {
        lookup = createLookup(await loadBridge({env, fetchImpl, source, spawnSyncImpl, tmpdir}))
    } catch (error) {
        stderr.write(`resolve-sha: ${error.message}\n` +
            `By hand: order the [SHA-BRIDGE] comments of ${source.ticket} by chunk number, join their payloads, ` +
            `decode the base64, check SHA-256 ${source.archiveSha256}, extract with tar -xJf, and name the folder ` +
            'in NEO_SHA_BRIDGE_DIR.\n');
        return 1
    }

    return scan
        ? reportScan({base, lookup, stdout, targets})
        : reportIds({cwd, lookup, spawnSyncImpl, stdout, targets})
}

if (isEntryModule(import.meta.url)) {
    process.exitCode = await run()
}
