/**
 * Replays the three handoff notes in Part 4 using two pinned Brain extractors.
 * The extractor replay runs with Node 22.13+ and fetches immutable source from raw.githubusercontent.com.
 * The optional handoff mode takes an installed Brain checkout (Node 24+) and runs its standalone MCP server.
 * The SQLite file is a disposable teaching index. No Neo account or live graph is used.
 */
import {createHash, randomBytes}   from 'node:crypto';
import {spawnSync}                 from 'node:child_process';
import {mkdtempSync, realpathSync} from 'node:fs';
import {createRequire}             from 'node:module';
import {tmpdir}                    from 'node:os';
import {join, resolve}             from 'node:path';
import {DatabaseSync}              from 'node:sqlite';
import {fileURLToPath}             from 'node:url';
import vm                          from 'node:vm';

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

/**
 * Saves the notes with the reader's installed Brain checkout. Fresh MCP server processes share one temporary
 * workspace, so the reader has to retrieve the stored notes. The local search is lexical.
 * @param {String} checkout Path to an installed neo-agent-brain checkout
 * @param {String} [existingRoot] Existing exercise workspace for a read-only lookup
 * @param {String} [search] Terms to retrieve from that workspace
 */
async function handoff(checkout, existingRoot, search) {
    const root     = resolve(checkout),
          require  = createRequire(join(root, 'package.json')),
          dataRoot = existingRoot ? realpathSync(existingRoot) : mkdtempSync(join(tmpdir(), 'neo-handoff-')),
          records  = new Map();
    const {Client}               = require('@modelcontextprotocol/sdk/client/index.js'),
          {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');

    async function call(session, name, args) {
        const client    = new Client({name: 'handoff-reader', version: '1.0'});
        const transport = new StdioClientTransport({
            command: process.execPath,
            cwd    : root,
            args   : [join(root, 'ai/mcp/server/memory-core/standalone.mjs'),
                '--data-root', dataRoot, '--workspace', 'ticket-audit', '--session-id', session]
        });
        try {
            await client.connect(transport);
            const result = await client.callTool({name, arguments: args});
            if (result.isError) throw Error(JSON.stringify(result.content));
            return result.structuredContent
        } finally { await client.close() }
    }

    const find = query => call('reader', 'query_raw_memories', {query, nResults: 5, detail: 'full', projection: 'public'});
    if (existingRoot) {
        const reply = await find(search);
        for (const {id, response} of reply.results) console.log(id, response);
        return
    }

    console.log(`Local Memory Core: ${dataRoot}`);
    for (const [label, note] of notes) {
        const response = note + ' Witness: ' + randomBytes(8).toString('hex') + '.';
        const saved    = await call('writer-' + label, 'add_memory', {
            agent: 'desk-writer', prompt: 'Save this handoff.', decisionContext: 'Reader exercise.', response
        });
        records.set(saved.id, label);
        console.log('saved', label, saved.id)
    }
    const recent = await call('reader', 'query_recent_turns', {limit: 1, detail: 'full', projection: 'public'});
    const newest = recent.turns[0];
    if (!newest || !records.has(newest.id)) throw Error('Could not recover a saved handoff from the new session.');
    console.log('Newest handoff:', records.get(newest.id), newest.id);

    for (const query of ['552', '553']) {
        const reply = await find(query);
        console.log(`Search ${query} (${reply.retrievalMode}):`);
        for (const {id, response} of reply.results) {
            console.log(' ', records.get(id), id, response)
        }
    }
}

if (process.argv[2] === 'handoff' && process.argv[3]) {
    await handoff(process.argv[3])
} else if (process.argv[2] === 'find' && process.argv.length === 6) {
    await handoff(process.argv[3], process.argv[4], process.argv[5])
} else if (process.argv[2] === 'read' && process.argv[3]) {
    read(process.argv[3])
} else if (process.argv.length === 2) {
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
} else {
    throw Error('Usage: node shared-memory-handoff-replay.mjs [read FILE | handoff BRAIN_CHECKOUT | find BRAIN_CHECKOUT DATA_DIR TERMS]')
}
