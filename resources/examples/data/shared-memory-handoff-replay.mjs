/**
 * Replays the three handoff notes in Part 4 using two pinned Brain extractors.
 * Run with Node 22.13+; the first process needs access to raw.githubusercontent.com.
 * The SQLite file is a disposable teaching index. No Neo account or live graph is used.
 */
import {createHash}    from 'node:crypto';
import {spawnSync}     from 'node:child_process';
import {mkdtempSync}   from 'node:fs';
import {tmpdir}        from 'node:os';
import {join}          from 'node:path';
import {DatabaseSync}  from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import vm              from 'node:vm';

const before = 'c56515a4615ddfc63339bbb7550d91ba436e3995',
      after  = '54958245f4f337ee58393b93eaf0bcf49fad5098',
      writer = 'ai/services/memory-core/SessionService.mjs',
      notes  = [
          ['A', 'Reviewed neomjs/neo-stage#552 and left a follow-up on #552.'],
          ['B', 'Checked #552.'],
          ['C', 'Resolved neomjs/neo#552 and followed up on #553.']
      ];

async function source(revision, file, digest) {
    const response = await fetch(`https://raw.githubusercontent.com/neomjs/neo-agent-brain/${revision}/${file}`);
    if (!response.ok) throw Error(`Could not load ${file}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error(`Unexpected source bytes: ${file}`);
    return bytes.toString('utf8')
}

function section(source, from, until) {
    const start = source.indexOf(from), end = source.indexOf(until, start + from.length);
    if (start < 0 || end < 0) throw Error('Could not locate the pinned extraction rule');
    return source.slice(start, end)
}

async function extractors() {
    const [oldSource, newSource, contract] = await Promise.all([
        source(before, writer, '3493dbbda4601dadcf7a0339109e7e1c0b7abef1ec56ad70be6fe24b0ef2cbe6'),
        source(after, writer, '35fd456e12634000b2e8b8d582439a74a5b124d8fc3db3e03b27083495b5cc96'),
        source(after, 'ai/services/graph/corpusProjectionContract.mjs', 'bfc9fcd728750581513c1447d809e9be9dcc296bbb5b19125adcc30d713e21c8')
    ]);
    const constants = section(contract, 'export const CORPUS_GRAPH_ORIGIN', '/**').replaceAll('export const', 'const'),
          oldRule   = section(oldSource, 'const issueRegex   =', 'linkedIssues.forEach'),
          fixedRule = section(newSource, 'const NEO_REPO_ALIASES', '/**\n * @summary Service for handling session summarization').replace('export function ', 'function ');

    return [
        ['old', vm.runInNewContext('(summary, aggregatedContent) => {' + oldRule + 'return [...linkedIssues]}')],
        ['fixed', vm.runInNewContext(constants + '\n' + fixedRule + '\nextractSessionDiscussedIssueIds')]
    ]
}

function read(file) {
    const db = new DatabaseSync(file, {readOnly: true});
    try {
        const query = db.prepare('SELECT note FROM links WHERE batch = ? AND ticket = ? ORDER BY note');
        for (const ticket of ['issue-552', 'issue-553']) {
            for (const batch of ['old', 'fixed']) {
                const matches = query.all(batch, ticket).map(row => row.note);
                console.log(`${ticket}  ${batch.padEnd(5)}  ${matches.join(', ') || 'none'}`)
            }
        }
    } finally { db.close() }
}

if (process.argv[2] === 'read') {
    read(process.argv[3])
} else {
    const rules = await extractors(),
          file  = join(mkdtempSync(join(tmpdir(), 'handoff-')), 'index.sqlite'),
          db    = new DatabaseSync(file);
    try {
        db.exec('CREATE TABLE links(batch TEXT, note TEXT, ticket TEXT, PRIMARY KEY (batch, note, ticket))');
        const insert = db.prepare('INSERT INTO links VALUES (?, ?, ?)');
        for (const [batch, extract] of rules) {
            for (const [id, text] of notes) {
                for (const ticket of extract(text, text)) insert.run(batch, id, ticket)
            }
        }
    } finally { db.close() }

    console.log(`Saved index: ${file}`);
    const reader = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'read', file], {stdio: 'inherit'});
    if (reader.error) throw reader.error;
    process.exitCode = reader.status ?? 1
}
