import fs                                                                from 'node:fs/promises';
import {fileURLToPath}                                                   from 'node:url';
import {parseArgs}                                                       from 'node:util';
import {askGitHub, fetchPulls, MEMBERS, readWindow, seatOf, windowLabel} from '../docs/recordWeek.mjs';
import isEntryModule                                                     from '../util/isEntryModule.mjs';

/**
 * @module buildScripts/release/readmeRecord
 * @summary Writes the README's record from GitHub: what was merged and closed in a window of whole UTC days, who
 * wrote it, and how the reviews went.
 *
 * The README holds each block between two comments, such as `<!-- record -->` and `<!-- /record -->`. `--write`
 * replaces what stands between them; without it the script only prints the blocks. Each block names its window, so
 * it stays true at any age. Run it at a release cut, beside `engineInventory`.
 * @example GH_TOKEN=$(gh auth token) node buildScripts/release/readmeRecord.mjs --to 2026-12-26 --write
 * @see module:buildScripts.docs.recordWeek
 */
const COUNTS = `query($closed: String!, $merged: String!, $orgClosed: String!, $orgMerged: String!) {
    closed   : search(query: $closed,    type: ISSUE) {issueCount}
    merged   : search(query: $merged,    type: ISSUE) {issueCount}
    orgClosed: search(query: $orgClosed, type: ISSUE) {issueCount}
    orgMerged: search(query: $orgMerged, type: ISSUE) {issueCount}
}`,
      README = fileURLToPath(new URL('../../README.md', import.meta.url)),
      REPO   = 'neomjs/neo';

/**
 * @summary The GitHub searches behind the four totals. The README links the first two, so a reader sees the same count.
 * @param {Object} input
 * @param {Number} input.from Milliseconds, the window's first instant
 * @param {Number} input.to   Milliseconds, the first instant after the window
 * @returns {{closed: String, merged: String, orgClosed: String, orgMerged: String}}
 */
export function searchesFor({from, to}) {
    const day    = time => new Date(time).toISOString().slice(0, 10),
          span   = `${day(from)}..${day(to - 1)}`,
          closed = `is:issue is:closed closed:${span}`,
          merged = `is:pr is:merged merged:${span} -author:app/dependabot`,
          org    = 'org:neomjs is:public';

    return {
        closed   : `repo:${REPO} ${closed}`,
        merged   : `repo:${REPO} ${merged}`,
        orgClosed: `${org} ${closed}`,
        orgMerged: `${org} ${merged}`
    }
}

/**
 * @summary The model families whose seats left a verdict on a pull request. The author's own reviews don't count.
 * @param {Object} pull  A row of `fetchPulls`
 * @param {String} state `APPROVED` or `CHANGES_REQUESTED`
 * @returns {String[]}
 */
function verdictsOf({author, reviews}, state) {
    return reviews
        .filter(review => review.login !== author.login && review.state === state)
        .map(({association, login}) => seatOf(login, association)?.group)
        .filter(Boolean)
}

/**
 * @summary Counts who wrote the merged pull requests and how their reviews went. Bots count nowhere.
 *
 * `approved` needs an approval from a seat of another model family, `sentBack` a change request from any peer. A
 * dismissed review is neither, because GitHub no longer says what it was.
 * @param {Object[]} pulls The rows of `fetchPulls`
 * @returns {{approved: Number, contributors: Number, maintainers: Number, oneHuman: Boolean, outside: Number, sentBack: Number}}
 * `oneHuman` says that a single account merged everything, and that it holds no seat
 */
export function countRecord(pulls) {
    const rows     = pulls.filter(({author}) => author && !author.bot),
          familyOf = ({author, authorAssociation}) => seatOf(author.login, authorAssociation)?.group,
          mergers  = [...new Set(rows.map(row => row.mergedBy))],
          outside  = rows.filter(row => !MEMBERS.has(row.authorAssociation)),
          seated   = rows.filter(familyOf);

    return {
        approved    : seated.filter(row => verdictsOf(row, 'APPROVED').some(family => family !== familyOf(row))).length,
        contributors: new Set(outside.map(row => row.author.login)).size,
        maintainers : seated.length,
        oneHuman    : mergers.length === 1 && Boolean(mergers[0]) && !seatOf(mergers[0], 'MEMBER'),
        outside     : outside.length,
        sentBack    : seated.filter(row => verdictsOf(row, 'CHANGES_REQUESTED').length > 0).length
    }
}

/**
 * @summary The README's blocks, keyed by the name in their comments.
 * @param {Object} input
 * @param {Number} input.from   Milliseconds, the window's first instant
 * @param {Object} input.record The result of {@link countRecord}
 * @param {Number} input.to     Milliseconds, the first instant after the window
 * @param {Object} input.totals One count per search of {@link searchesFor}
 * @returns {Object}
 */
export function renderBlocks({from, record, to, totals}) {
    const count    = value => value.toLocaleString('en-US'),
          searches = searchesFor({from, to}),
          href     = (key, type) => `https://github.com/search?q=${encodeURIComponent(searches[key]).replaceAll('%20', '+')}&type=${type}`,
          label    = windowLabel(from, to);

    return {
        record      : `
  This repository, ${label}: <a href="${href('merged', 'pullrequests')}"><b>${count(totals.merged)} pull requests merged</b></a> · <a href="${href('closed', 'issues')}"><b>${count(totals.closed)} issues closed</b></a><br>
  ${count(record.maintainers)} pull requests by AI maintainers: ${count(record.approved)} approved by a peer from another lab, ${count(record.sentBack)} sent back for changes first<br>
  ${count(record.outside)} pull requests from <b>${count(record.contributors)} outside contributors</b>${record.oneHuman ? ' · every merge by one human' : ''}<br>
  `,
        'record:org': `The public \`neomjs\` repositories recorded **${count(totals.orgMerged)} merged pull requests and ${count(totals.orgClosed)} closed issues** (${label}).`
    }
}

/**
 * @summary The text with one block's content replaced. Throws unless the block stands there exactly once.
 * @param {Object} input
 * @param {String} input.content
 * @param {String} input.name The name in the block's comments
 * @param {String} input.text
 * @returns {String}
 */
export function stampBlock({content, name, text}) {
    const pattern = new RegExp(`(<!-- ${name} -->)[^]*?(<!-- /${name} -->)`, 'g'),
          found   = text.match(pattern)?.length ?? 0;

    if (found !== 1) {
        throw new Error(`README.md holds ${found} blocks named "${name}", expected one`)
    }

    return text.replace(pattern, (match, open, close) => open + content + close)
}

/**
 * @summary The CLI: reads the window, prints the blocks, and writes them with `--write`.
 * @param {String[]} [argv=process.argv.slice(2)]
 * @param {Object}   [env=process.env]
 * @returns {Promise<Number>} The exit code
 */
export async function run(argv = process.argv.slice(2), env = process.env) {
    const {values} = parseArgs({args: argv, options: {
              days : {default: '30',  type: 'string'},
              to   : {type: 'string'},
              write: {default: false, type: 'boolean'}
          }}),
          span     = readWindow(values),
          token    = env.GH_TOKEN || env.GITHUB_TOKEN;

    if (!span || !token) {
        console.error('readmeRecord: set GH_TOKEN or GITHUB_TOKEN. --days takes a whole number of days, --to a date as YYYY-MM-DD.');
        return 1
    }

    const [pulls, answer] = await Promise.all([
              fetchPulls({...span, repo: REPO, token}),
              askGitHub({query: COUNTS, token, variables: searchesFor(span)})
          ]),
          totals          = Object.fromEntries(Object.entries(answer).map(([key, {issueCount}]) => [key, issueCount])),
          blocks          = Object.entries(renderBlocks({...span, record: countRecord(pulls), totals}));

    blocks.forEach(([, content]) => console.log(content));

    if (values.write) {
        const text = await fs.readFile(README, 'utf8');

        await fs.writeFile(README, blocks.reduce((result, [name, content]) => stampBlock({content, name, text: result}), text))
    }

    return 0
}

if (isEntryModule(import.meta.url)) {
    process.exitCode = await run()
}
