import {test, expect}                                               from '@playwright/test';
import {createHash}                                                 from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import os                                                           from 'node:os';
import path                                                         from 'node:path';
import {
    assembleArchive,
    createLookup,
    findCommits,
    isInClone,
    listFiles,
    loadBridge,
    parseCommitMap,
    readMaps,
    resolveSha,
    run,
    scanText
} from '../../../../../buildScripts/util/resolve-sha.mjs';

// A real pair: a squash merge as GitHub recorded it before the rewrite, and its successor on dev.
const
    oldMerge = 'fc402160313f9b445966ab570028bb7631331cf3',
    newMerge = '96be3ff1deb0275d9dd97aeb216639e22fd2853a';

const
    digestOf  = data => createHash('sha256').update(data).digest('hex'),
    zeroId    = '0'.repeat(40),
    dropped   = '013b57fb33da3f633970793f2b50d8c17e4e2dff',
    twinA     = 'abc1234' + '0'.repeat(33),
    twinB     = 'abc1234' + '1'.repeat(33),
    digits    = '1234567' + '8'.repeat(33),
    pagesOld  = '0002ea7e22' + 'f'.repeat(30),
    pagesNew  = 'a45d6ceabdd0b9088895cdc0ee27ab5e33e71cff',
    successor = id => id.split('').reverse().join(''),
    neoText   = [
        'old                                      new',
        `${oldMerge} ${newMerge}`,
        `${dropped} ${zeroId}`,
        `${twinA} ${successor(twinA)}`,
        `${twinB} ${successor(twinB)}`,
        `${digits} ${successor(digits)}`
    ].join('\n') + '\n',
    pagesText = `old                                      new\n${pagesOld} ${pagesNew}\n`,
    lookup    = createLookup({neo: neoText, pages: pagesText}),
    archive   = Buffer.from('a bridge archive fixture '.repeat(40)),
    base64    = archive.toString('base64'),
    third     = Math.ceil(base64.length / 3),
    payloads  = [base64.slice(0, third), base64.slice(third, 2 * third), base64.slice(2 * third)],
    source    = {
        archiveSha256: digestOf(archive),
        commentsUrl  : 'https://example.invalid/comments',
        ticket       : 'example/repo#1',

        maps: {
            neo  : {file: 'neo-map.txt', sha256: digestOf(neoText)},
            pages: {file: 'pages-map.txt', sha256: digestOf(pagesText)}
        }
    };

/**
 * @param {Number} number 1-based chunk number
 * @param {String} [digest] The archive digest the comment names
 * @param {String} [payload]
 * @returns {String} A chunk comment as the ticket carries it, with the line breaks GitHub returns
 */
function chunkComment(number, digest = source.archiveSha256, payload = payloads[number - 1]) {
    return `[SHA-BRIDGE example/repo#1][archive ${digest}][chunk 0${number}/03]\r\n\r\n` +
        `Base64 payload.\r\n\r\n\`\`\`text\r\n${payload}\r\n\`\`\`\r\n`
}

/**
 * @param {String[]} bodies
 * @returns {Object} The response GitHub gives for the comments of the ticket
 */
function served(bodies) {
    return {ok: true, json: async () => bodies.map(body => ({body}))}
}

/**
 * @returns {{write: Function, text: String}} A stream stand-in which keeps what was written
 */
function sink() {
    return {
        text: '',
        write(value) {
            this.text += value
        }
    }
}

/**
 * @param {String} dir
 * @returns {void} Writes both fixture maps under the names the fixture source declares
 */
function writeMaps(dir) {
    writeFileSync(path.join(dir, 'neo-map.txt'), neoText);
    writeFileSync(path.join(dir, 'pages-map.txt'), pagesText)
}

test.describe('resolve-sha utility (#24725)', () => {
    let tmp;

    test.beforeEach(() => {
        tmp = mkdtempSync(path.join(os.tmpdir(), 'resolve-sha-spec-'))
    });

    test.afterEach(() => {
        rmSync(tmp, {force: true, recursive: true})
    });

    test('rebuilds the archive by chunk number, whatever the order of the comments', () => {
        const bodies = [chunkComment(3), 'an unrelated comment', chunkComment(1), chunkComment(2)];

        expect(assembleArchive(bodies, source.archiveSha256).equals(archive)).toBe(true)
    });

    test('keeps the earlier of two comments which claim one chunk number', () => {
        const
            digest = source.archiveSha256,
            later  = chunkComment(2, digest, 'bm90IHRoZSBjaHVuaw=='),
            bodies = [1, 2, 3].map(number => chunkComment(number)).concat(later);

        expect(assembleArchive(bodies, digest).equals(archive)).toBe(true)
    });

    test('refuses an archive with a missing chunk, a foreign digest or changed bytes', () => {
        const
            digest  = source.archiveSha256,
            foreign = [1, 2, 3].map(number => chunkComment(number, 'f'.repeat(64))),
            changed = [chunkComment(1), chunkComment(2), chunkComment(3, digest, payloads[0])];

        expect(() => assembleArchive([chunkComment(1), chunkComment(3)], digest)).toThrow(/found 2 of 3/);
        expect(() => assembleArchive(foreign, digest)).toThrow(/found 0 of/);
        expect(() => assembleArchive(changed, digest)).toThrow(/does not have SHA-256/)
    });

    test('reads a commit map without its header and marks a dropped commit', () => {
        const commits = parseCommitMap(neoText, 'neo');

        expect(commits).toHaveLength(5);
        expect(commits[0]).toEqual({oldSha: oldMerge, newSha: newMerge, repo: 'neo'});
        expect(commits[1]).toEqual({oldSha: dropped, newSha: null, repo: 'neo'})
    });

    test('finds every pre-rewrite commit which starts with a prefix', () => {
        expect(findCommits(lookup, 'fc40216').map(commit => commit.oldSha)).toEqual([oldMerge]);
        expect(findCommits(lookup, 'abc1234').map(commit => commit.oldSha)).toEqual([twinA, twinB]);
        expect(findCommits(lookup, 'abc12340')).toHaveLength(1);
        expect(findCommits(lookup, 'ffffffff')).toEqual([]);
        expect(findCommits(lookup, '0000000')).toEqual([])
    });

    test('resolves a full id, a 7-character prefix and an upper-case id to the same successor', () => {
        for (const token of [oldMerge, 'fc40216031', 'fc40216', 'FC40216031']) {
            const result = resolveSha(lookup, token);

            expect(result.status, token).toBe('resolved');
            expect(result.commits[0].newSha, token).toBe(newMerge)
        }

        expect(resolveSha(lookup, pagesOld.slice(0, 10)).commits[0]).toEqual({
            oldSha: pagesOld,
            newSha: pagesNew,
            repo  : 'pages'
        })
    });

    test('gives every id without a successor a status of its own', () => {
        expect(resolveSha(lookup, dropped.slice(0, 12)).status).toBe('dropped');
        expect(resolveSha(lookup, 'abc1234').status).toBe('ambiguous');
        expect(resolveSha(lookup, 'abc1234').commits).toHaveLength(2);
        // A successor is not a pre-rewrite commit.
        expect(resolveSha(lookup, newMerge.slice(0, 10)).status).toBe('unknown');

        for (const token of ['xyz1234', 'fc4021', oldMerge + '0', '']) {
            expect(resolveSha(lookup, token).status, token).toBe('invalid')
        }
    });

    test('scans a text for citations, by line', () => {
        const text = [
            `Verified at ${oldMerge.slice(0, 10)}.`,
            '',
            `See https://github.com/neomjs/neo/commit/${oldMerge} and ${dropped.slice(0, 7)}.`
        ].join('\n');

        expect(scanText(lookup, text).map(({line, token, commit}) => [line, token, commit.newSha])).toEqual([
            [1, oldMerge.slice(0, 10), newMerge],
            [3, oldMerge, newMerge],
            [3, dropped.slice(0, 7), null]
        ])
    });

    test('keeps numbers, shared prefixes, longer hex runs and encoded lines out of a scan', () => {
        const noise = [
            `issue ${digits.slice(0, 7)} has no letter`,
            'abc1234 starts two commits',
            `sha256 ${oldMerge}${oldMerge.slice(0, 24)} is a longer run`,
            `x${oldMerge.slice(0, 10)} and ${oldMerge.slice(0, 10)}y touch a word character`,
            `${oldMerge.slice(0, 6)} is too short`,
            `${'A'.repeat(20000)} ${oldMerge.slice(0, 10)}`
        ].join('\n');

        expect(scanText(lookup, noise)).toEqual([])
    });

    test('finds nothing once every old id is reversed', () => {
        const
            reversed = neoText.replace(/^([0-9a-f]{40}) /gm, (match, id) => `${successor(id)} `),
            text     = `${oldMerge.slice(0, 10)} ${dropped} ${twinA}`;

        expect(scanText(lookup, text)).toHaveLength(3);
        expect(scanText(createLookup({neo: reversed}), text)).toEqual([])
    });

    test('lists files without symlinks and without the folders builds and installs leave behind', () => {
        for (const folder of ['.git', 'dist', 'node_modules', 'docs/nested']) {
            mkdirSync(path.join(tmp, folder), {recursive: true});
            writeFileSync(path.join(tmp, folder, 'file.md'), oldMerge)
        }

        writeFileSync(path.join(tmp, 'thread.md'), oldMerge);
        symlinkSync(path.join(tmp, 'thread.md'), path.join(tmp, 'link.md'));

        expect(listFiles(tmp)).toEqual([path.join(tmp, 'docs/nested/file.md'), path.join(tmp, 'thread.md')]);
        expect(listFiles(path.join(tmp, 'thread.md'))).toEqual([path.join(tmp, 'thread.md')])
    });

    test('reads maps only with their pinned digests', () => {
        expect(readMaps(tmp, source)).toBe(null);

        writeMaps(tmp);
        expect(readMaps(tmp, source)).toEqual({neo: neoText, pages: pagesText});

        writeFileSync(path.join(tmp, 'pages-map.txt'), pagesText.replace(pagesNew, newMerge));
        expect(readMaps(tmp, source)).toBe(null)
    });

    test('reads NEO_SHA_BRIDGE_DIR without a request and refuses a folder which lacks the maps', async () => {
        const
            env       = {NEO_SHA_BRIDGE_DIR: tmp},
            fetchImpl = () => {
                throw new Error('no request expected')
            };

        await expect(loadBridge({env, fetchImpl, source})).rejects.toThrow(/NEO_SHA_BRIDGE_DIR/);

        writeMaps(tmp);
        expect(await loadBridge({env, fetchImpl, source})).toEqual({neo: neoText, pages: pagesText})
    });

    test('fetches, verifies and extracts once, then reads the cache', async () => {
        const
            calls     = [],
            fetchImpl = async (url, options) => {
                calls.push({url, options});
                return served([3, 1, 2].map(number => chunkComment(number)))
            },
            spawnSyncImpl = (command, args, options) => {
                calls.push({command, args, input: options.input});
                writeMaps(args[args.indexOf('-C') + 1]);
                return {status: 0}
            },
            options       = {env: {}, fetchImpl, source, spawnSyncImpl, tmpdir: tmp},
            cache         = path.join(tmp, `neo-sha-bridge-${source.archiveSha256.slice(0, 12)}`);

        expect(await loadBridge(options)).toEqual({neo: neoText, pages: pagesText});
        expect(calls).toHaveLength(2);
        expect(calls[0].url).toBe(source.commentsUrl);
        expect(calls[1].command).toBe('tar');
        expect(calls[1].args).toEqual(['-xJf', '-', '-C', cache, 'neo-map.txt', 'pages-map.txt']);
        expect(calls[1].input.equals(archive)).toBe(true);

        expect(await loadBridge(options)).toEqual({neo: neoText, pages: pagesText});
        expect(calls).toHaveLength(2)
    });

    test('extracts nothing when the fetched archive has another digest', async () => {
        let   extracted = false;
        const
            changed       = chunkComment(3, source.archiveSha256, payloads[1]),
            fetchImpl     = async () => served([chunkComment(1), chunkComment(2), changed]),
            spawnSyncImpl = () => {
                extracted = true;
                return {status: 0}
            };

        await expect(loadBridge({env: {}, fetchImpl, source, spawnSyncImpl, tmpdir: tmp})).rejects.toThrow(/SHA-256/);
        expect(extracted).toBe(false)
    });

    test('reports a refused request and a failed extraction', async () => {
        const
            refused = async () => ({ok: false, status: 403}),
            whole   = async () => served([1, 2, 3].map(number => chunkComment(number))),
            noXz    = () => ({status: 2, stderr: 'xz: not found'});

        await expect(loadBridge({env: {}, fetchImpl: refused, source, tmpdir: tmp})).rejects.toThrow(/answered 403/);
        await expect(loadBridge({env: {}, fetchImpl: whole, source, spawnSyncImpl: noXz, tmpdir: tmp}))
            .rejects.toThrow(/xz: not found/)
    });

    test('asks git whether a clone holds a commit, and knows three answers', () => {
        const calls = [];

        for (const [status, expected] of [[0, true], [1, false], [128, null], [null, null]]) {
            expect(isInClone(newMerge, {
                cwd          : '/repo',
                spawnSyncImpl: (command, args) => {
                    calls.push([command, ...args]);
                    return {status}
                }
            })).toBe(expected)
        }

        expect(calls[0]).toEqual(['git', '--git-dir', path.join('/repo', '.git'), 'cat-file', '-e', newMerge])
    });

    test('prints one line per id and exits 1 when one has no successor', async () => {
        writeMaps(tmp);

        const
            env    = {NEO_SHA_BRIDGE_DIR: tmp},
            stdout = sink(),
            // git: the clone holds every commit but the twin's successor
            git    = (command, args) => ({status: args.at(-1) === successor(twinA) ? 1 : 0}),
            gone   = dropped.slice(0, 9),
            argv   = ['fc40216031', 'abc12340', pagesOld.slice(0, 8), gone, 'abc1234', 'fffffff', 'nope'],
            status = await run({argv, cwd: '/repo', env, source, spawnSyncImpl: git, stdout});

        expect(status).toBe(1);
        expect(stdout.text.split('\n')).toEqual([
            `fc40216031 -> ${newMerge} (neo)`,
            `abc12340 -> ${successor(twinA)} (neo, not in this clone)`,
            `${pagesOld.slice(0, 8)} -> ${pagesNew} (pages)`,
            `${gone}: dropped by the rewrite (neo): ${dropped} changed only purged files and has no successor`,
            `abc1234: 2 pre-rewrite commits start with it: ${twinA} (neo), ${twinB} (neo)`,
            'fffffff: not an id which the rewrite of August 2026 replaced',
            'nope: not a commit id of 7 to 40 hex characters',
            ''
        ]);

        expect(await run({argv: ['fc40216'], cwd: '/repo', env, source, spawnSyncImpl: git, stdout: sink()})).toBe(0)
    });

    test('scans a folder, prints each citation with its file and line, and counts per repository', async () => {
        const
            bridgeDir = path.join(tmp, 'bridge'),
            record    = path.join(tmp, 'record'),
            stdout    = sink();

        mkdirSync(bridgeDir);
        mkdirSync(record);
        writeMaps(bridgeDir);
        writeFileSync(path.join(record, 'a.md'), `one\nat ${oldMerge.slice(0, 10)} and ${dropped.slice(0, 7)}\n`);
        writeFileSync(path.join(record, 'b.md'), `${oldMerge}\n${pagesOld}\n`);
        writeFileSync(path.join(record, 'binary.bin'), Buffer.concat([Buffer.from([0]), Buffer.from(oldMerge)]));
        writeFileSync(path.join(record, 'clean.md'), 'nothing cited here\n');

        expect(await run({
            argv: ['--scan', 'record'],
            env : {INIT_CWD: tmp, NEO_SHA_BRIDGE_DIR: bridgeDir},
            source,
            stdout
        })).toBe(0);

        expect(stdout.text.split('\n')).toEqual([
            `${path.join('record', 'a.md')}:2 ${oldMerge.slice(0, 10)} -> ${newMerge} (neo)`,
            `${path.join('record', 'a.md')}:2 ${dropped.slice(0, 7)} -> dropped (neo)`,
            `${path.join('record', 'b.md')}:1 ${oldMerge} -> ${newMerge} (neo)`,
            `${path.join('record', 'b.md')}:2 ${pagesOld} -> ${pagesNew} (pages)`,
            'neo: 3 citations of 2 pre-rewrite commits',
            'pages: 1 citations of 1 pre-rewrite commits',
            'files with a citation: 2',
            ''
        ])
    });

    test('counts a file once when scan paths overlap, repeat or name one folder twice', async () => {
        const
            bridgeDir = path.join(tmp, 'bridge'),
            record    = path.join(tmp, 'record'),
            nested    = path.join('record', 'nested'),
            env       = {INIT_CWD: tmp, NEO_SHA_BRIDGE_DIR: bridgeDir},
            scan      = async (...paths) => {
                const stdout = sink();

                expect(await run({argv: ['--scan', ...paths], env, source, stdout})).toBe(0);
                return stdout.text.split('\n')
            },
            // The lines of a scan of the fixture, with its two files printed below the given paths
            lines     = (a, b) => [
                `${path.join(a, 'a.md')}:1 ${oldMerge.slice(0, 10)} -> ${newMerge} (neo)`,
                `${path.join(b, 'b.md')}:1 ${oldMerge} -> ${newMerge} (neo)`,
                `${path.join(b, 'b.md')}:2 ${dropped.slice(0, 7)} -> dropped (neo)`
            ],
            counts     = ['neo: 3 citations of 2 pre-rewrite commits', 'files with a citation: 2', ''],
            single     = [...lines('record', nested), ...counts],
            childFirst = [...single.slice(1, 3), single[0], ...counts];

        mkdirSync(bridgeDir);
        mkdirSync(path.join(tmp, nested), {recursive: true});
        writeMaps(bridgeDir);
        writeFileSync(path.join(record, 'a.md'), `at ${oldMerge.slice(0, 10)}\n`);
        writeFileSync(path.join(tmp, nested, 'b.md'), `${oldMerge}\n${dropped.slice(0, 7)}\n`);
        symlinkSync(record, path.join(tmp, 'alias'));

        expect(await scan('record')).toEqual(single);
        expect(await scan('record', nested)).toEqual(single);
        expect(await scan('record', path.join(nested, 'b.md'))).toEqual(single);
        expect(await scan('record', 'record')).toEqual(single);
        expect(await scan('record', 'alias', record)).toEqual(single);

        // A file is printed below the path which reached it first.
        expect(await scan('alias', 'record')).toEqual([...lines('alias', path.join('alias', 'nested')), ...counts]);
        expect(await scan(nested, 'record')).toEqual(childFirst)
    });

    test('prints the usage without arguments, and the steps by hand when the bridge cannot be loaded', async () => {
        const
            usage  = sink(),
            stderr = sink();

        expect(await run({argv: [], stderr: usage})).toBe(1);
        expect(await run({argv: ['--scan'], stderr: usage})).toBe(1);
        expect(await run({argv: ['--unknown', 'fc40216'], stderr: usage})).toBe(1);
        expect(usage.text.match(/Usage:/g)).toHaveLength(3);

        expect(await run({argv: ['--scan', 'nowhere'], env: {INIT_CWD: tmp}, stderr})).toBe(1);
        expect(stderr.text).toBe('resolve-sha: no such path: nowhere\n');

        expect(await run({argv: ['fc40216'], env: {NEO_SHA_BRIDGE_DIR: tmp}, source, stderr})).toBe(1);
        expect(stderr.text).toContain('resolve-sha: NEO_SHA_BRIDGE_DIR');
        expect(stderr.text).toContain(`By hand: order the [SHA-BRIDGE] comments of ${source.ticket}`)
    })
});
