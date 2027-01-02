import fs              from 'node:fs/promises';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs}     from 'node:util';
import '../../src/Neo.mjs';
import '../../src/core/_export.mjs';
import RoundTableRecord from '../../src/app/roundtable/Record.mjs';
import isEntryModule    from '../util/isEntryModule.mjs';

/**
 * @module buildScripts.docs.recordWeek
 * @summary Writes the record the Portal's hero replays: every pull request one public repository merged in a
 * window of whole UTC days, with who opened it, who reviewed it and when, and who merged it.
 *
 * The scene that draws it is `Neo.canvas.RoundTable` and the record composer is `Neo.app.roundtable.Record`.
 * This script binds Neo's own `neo-<model>-<name>` seat convention (`seatOf`) and GitHub GraphQL fetching.
 * Every other author enters through the door; the account that merged most is the merge seat; pull requests a
 * bot opened are left out and counted nowhere.
 *
 * The file is a dated snapshot: its caption names the window, so it stays true at any age. Run it before a release.
 * @example GH_TOKEN=$(gh auth token) node buildScripts/docs/recordWeek.mjs
 * @example GH_TOKEN=… node buildScripts/docs/recordWeek.mjs --to 2026-11-20 --days 7 --repo neomjs/neo
 * @see Neo.app.roundtable.Record
 * @see Neo.canvas.RoundTable
 */
const ROOT    = fileURLToPath(new URL('../../', import.meta.url)),
      OUT     = path.join(ROOT, 'apps/portal/resources/data/record-week.json'),
      DAY     = 86400000,
      SEAT    = /^neo-([a-z0-9]+)-([a-z0-9]+)$/,
      // A model line names its family; a line missing here is a group of its own.
      FAMILIES = {fable: 'Claude', gemini: 'Gemini', gpt: 'GPT', haiku: 'Claude', opus: 'Claude', sonnet: 'Claude'},
      QUERY    = `query($q: String!, $after: String) {
    search(query: $q, type: ISSUE, first: 50, after: $after) {
        pageInfo {hasNextPage endCursor}
        nodes {... on PullRequest {
            number title createdAt mergedAt authorAssociation
            author {login __typename}
            mergedBy {login}
            reviews(first: 100) {nodes {state submittedAt authorAssociation author {login __typename}}}
        }}
    }
}`;

/**
 * @summary The `authorAssociation` values of an account that belongs to the organisation.
 * @type {Set<String>}
 */
export const MEMBERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * @summary The seat an account holds, or `null` for an account that enters through the door.
 * @param {String} login
 * @param {String} association The repository's `authorAssociation` for the account
 * @returns {{group: String, groupName: String, name: String}|null}
 */
export function seatOf(login, association) {
    const match = MEMBERS.has(association) && SEAT.exec(login || '');

    if (!match) {
        return null
    }

    const groupName = FAMILIES[match[1]] || match[1][0].toUpperCase() + match[1].slice(1);

    return {group: groupName.toLowerCase(), groupName, name: match[2][0].toUpperCase() + match[2].slice(1)}
}

/**
 * @summary The window's two dates as a reader says them: `13–19 Nov 2026`, or with both months when they differ.
 * @param {Number} from Milliseconds, the window's first instant
 * @param {Number} to   Milliseconds, the first instant after the window
 * @returns {String}
 */
export function windowLabel(from, to) {
    return RoundTableRecord.windowLabel(from, to)
}

/**
 * @summary Turns merged pull requests into the Portal record via {@link Neo.app.roundtable.Record#build}.
 * @param {Object}   input
 * @param {Number|String} input.from The window's first instant
 * @param {Number|String} input.to   The first instant after the window
 * @param {Object[]} input.pulls Pull rows
 * @param {String}   input.repo `owner/name`
 * @returns {Object} `version: 1` RoundTable record
 */
export function buildRecord({from, pulls, repo, to}) {
    return RoundTableRecord.build({from, pulls, repo, seatOf, to})
}

/**
 * @summary The record as the file holds it: the head indented, one pull request per line, so a diff reads by row.
 * @param {Object} record
 * @returns {String}
 */
export function serialize(record) {
    return RoundTableRecord.serialize(record)
}

/**
 * @summary The window of whole UTC days a command line names, or `null` where it names none.
 * @param {Object} input
 * @param {String} input.days How many days the window holds
 * @param {String} [input.to] The first day after the window as `YYYY-MM-DD`, today by default
 * @returns {{from: Number, to: Number}|null} Milliseconds
 */
export function readWindow({days, to}) {
    const count = Number(days),
          end   = to ? Date.parse(`${to}T00:00:00Z`) : Math.floor(Date.now() / DAY) * DAY;

    return Number.isInteger(count) && count > 0 && !Number.isNaN(end) ? {from: end - count * DAY, to: end} : null
}

/**
 * @summary Asks GitHub's GraphQL API. An error stops the read with the status it came with.
 * @param {Object}   input
 * @param {Function} [input.fetchImpl=fetch]
 * @param {String}   input.query
 * @param {String}   input.token
 * @param {Object}   input.variables
 * @returns {Promise<Object>} The answer's `data`
 */
export async function askGitHub({fetchImpl = fetch, query, token, variables}) {
    const response = await fetchImpl('https://api.github.com/graphql', {
              body   : JSON.stringify({query, variables}),
              headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'neo-record-week'},
              method : 'POST'
          }),
          answer   = await response.json();

    if (!response.ok || answer.errors) {
        throw new Error(`GitHub answered ${response.status}: ${JSON.stringify(answer.errors || answer.message)}`)
    }

    return answer.data
}

/**
 * @summary Reads the window's merged pull requests from the GitHub API, a day at a time: a search answers at most
 * 1,000 rows, and a day stays far below that.
 * @param {Object}   input
 * @param {Function} [input.fetchImpl=fetch]
 * @param {Number}   input.from
 * @param {String}   input.repo
 * @param {Number}   input.to
 * @param {String}   input.token
 * @returns {Promise<Object[]>} The pulls in the shape `buildRecord` takes
 */
export async function fetchPulls({fetchImpl = fetch, from, repo, to, token}) {
    const pulls = [], stamp = time => new Date(time).toISOString().slice(0, 19) + 'Z';

    for (let day = from; day < to; day += DAY) {
        let after = null;

        do {
            const {search: {nodes, pageInfo}} = await askGitHub({
                fetchImpl,
                query    : QUERY,
                token,
                variables: {after, q: `repo:${repo} is:pr is:merged merged:${stamp(day)}..${stamp(Math.min(day + DAY, to) - 1000)}`}
            });

            nodes.filter(node => node?.number).forEach(node => pulls.push({
                author           : node.author && {bot: node.author.__typename === 'Bot', login: node.author.login},
                authorAssociation: node.authorAssociation,
                createdAt        : node.createdAt,
                mergedAt         : node.mergedAt,
                mergedBy         : node.mergedBy?.login || null,
                number           : node.number,
                reviews          : node.reviews.nodes.filter(review => review.author).map(review => ({
                    association: review.authorAssociation,
                    bot        : review.author.__typename === 'Bot',
                    login      : review.author.login,
                    state      : review.state,
                    submittedAt: review.submittedAt
                })),
                title            : node.title
            }));

            after = pageInfo.hasNextPage ? pageInfo.endCursor : null
        } while (after)
    }

    return pulls
}

/**
 * @summary The CLI: reads the window, writes the file, prints the caption.
 * @param {String[]} [argv=process.argv.slice(2)]
 * @param {Object}   [env=process.env]
 * @returns {Promise<Number>} The exit code
 */
export async function run(argv = process.argv.slice(2), env = process.env) {
    const {values} = parseArgs({args: argv, options: {
              days: {default: '7', type: 'string'},
              out : {default: OUT, type: 'string'},
              repo: {default: 'neomjs/neo', type: 'string'},
              to  : {type: 'string'}
          }}),
          span     = readWindow(values),
          token    = env.GH_TOKEN || env.GITHUB_TOKEN;

    if (!token) {
        console.error('recordWeek: set GH_TOKEN or GITHUB_TOKEN to a token that can read the repository.');
        return 1
    }

    if (!span) {
        console.error('recordWeek: --days takes a whole number of days, --to a date as YYYY-MM-DD.');
        return 1
    }

    const record = buildRecord({...span, pulls: await fetchPulls({...span, repo: values.repo, token}), repo: values.repo});

    await fs.writeFile(values.out, serialize(record));
    console.log(`${path.relative(ROOT, values.out)}: ${record.caption}`);
    return 0
}

if (isEntryModule(import.meta.url)) {
    process.exitCode = await run()
}
