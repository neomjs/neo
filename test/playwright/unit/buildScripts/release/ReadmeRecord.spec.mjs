/**
 * @file test/playwright/unit/buildScripts/release/ReadmeRecord.spec.mjs
 * @summary Pins the README's record: whose work and whose verdicts count, when one human is named, which searches the
 * links run, and that the README holds each block exactly once.
 */

import {test, expect}                                            from '@playwright/test';
import fs                                                        from 'node:fs';
import {countRecord, renderBlocks, run, searchesFor, stampBlock} from '../../../../../buildScripts/release/readmeRecord.mjs';

const
    from   = Date.parse('2026-11-26T00:00:00Z'),
    to     = Date.parse('2026-12-26T00:00:00Z'),
    review = (login, state, association = 'MEMBER') => ({association, bot: false, login, state}),
    pull   = (login, authorAssociation, reviews = [], extra = {}) => ({author: {bot: false, login}, authorAssociation, mergedBy: 'tobiu', reviews, ...extra}),
    totals = {closed: 1335, merged: 1261, orgClosed: 1843, orgMerged: 1781};

test.describe('buildScripts/release/readmeRecord', () => {
    test('an approval counts from another model family, a change request from any peer, and a dismissed review not at all', () => {
        expect(countRecord([
            pull('neo-opus-ada',       'MEMBER', [review('neo-gpt-euclid', 'CHANGES_REQUESTED'), review('neo-gpt-euclid', 'APPROVED')]),
            pull('neo-opus-vega',      'MEMBER', [review('neo-fable-clio', 'APPROVED')]),
            pull('neo-gemini-julia',   'MEMBER', [review('neo-gpt-emmy', 'DISMISSED')]),
            pull('neo-gemini-maryam',  'MEMBER', [review('neo-gemini-maryam', 'CHANGES_REQUESTED'), review('jane', 'APPROVED', 'CONTRIBUTOR')])
        ])).toMatchObject({approved: 1, contributors: 0, maintainers: 4, outside: 0, sentBack: 1})
    });

    test('an outside author has no membership, whatever the login says; bots and a member without a seat are neither side', () => {
        expect(countRecord([
            pull('jane',         'CONTRIBUTOR'),
            pull('jane',         'CONTRIBUTOR'),
            pull('neo-gpt-fake', 'FIRST_TIME_CONTRIBUTOR'),
            pull('tobiu',        'OWNER'),
            pull('dependabot',   'NONE', [], {author: {bot: true, login: 'dependabot'}, mergedBy: 'neo-opus-ada'}),
            pull('ghost',        'NONE', [], {author: null})
        ])).toMatchObject({contributors: 2, maintainers: 0, oneHuman: true, outside: 3})
    });

    test('the line names one human only while one account without a seat merged everything', () => {
        const clause = pulls => renderBlocks({from, record: countRecord(pulls), to, totals}).record.includes('every merge by one human'),
              row    = mergedBy => pull('jane', 'CONTRIBUTOR', [], {mergedBy});

        expect(clause([row('tobiu'), row('tobiu')])).toBe(true);
        expect(clause([row('tobiu'), row('neo-gemini-julia')])).toBe(false);
        expect(clause([row('neo-gemini-julia')])).toBe(false);
        expect(clause([row(null)])).toBe(false);
        expect(clause([])).toBe(false)
    });

    test('the links run the searches that were counted, from the first to the last day of the window', () => {
        const {record, 'record:org': org} = renderBlocks({from, record: countRecord([]), to, totals});

        expect(searchesFor({from, to}).merged).toBe('repo:neomjs/neo is:pr is:merged merged:2026-11-26..2026-12-25 -author:app/dependabot');
        expect(record).toContain('This repository, 26 Nov – 25 Dec 2026: <a href="https://github.com/search?q=repo%3Aneomjs%2Fneo+is%3Apr+is%3Amerged+merged%3A2026-11-26..2026-12-25+-author%3Aapp%2Fdependabot&type=pullrequests"><b>1,261 pull requests merged</b></a>');
        expect(record).toContain('q=repo%3Aneomjs%2Fneo+is%3Aissue+is%3Aclosed+closed%3A2026-11-26..2026-12-25&type=issues"><b>1,335 issues closed</b></a>');
        expect(org).toBe('The public `neomjs` repositories recorded **1,781 merged pull requests and 1,843 closed issues** (26 Nov – 25 Dec 2026).')
    });

    test('a stamp replaces its own block, and a missing or doubled block is reported', () => {
        const text = 'a <!-- record -->old<!-- /record --> b <!-- record:org -->kept<!-- /record:org --> c';

        expect(stampBlock({content: '$1 new', name: 'record', text})).toBe('a <!-- record -->$1 new<!-- /record --> b <!-- record:org -->kept<!-- /record:org --> c');
        expect(() => stampBlock({content: '', name: 'record', text: 'none'})).toThrow(/holds 0 blocks named "record"/);
        expect(() => stampBlock({content: '', name: 'record', text: text + text})).toThrow(/holds 2 blocks/)
    });

    test('the README holds every block the script writes', () => {
        const text = fs.readFileSync(new URL('../../../../../README.md', import.meta.url), 'utf8');

        for (const [name, content] of Object.entries(renderBlocks({from, record: countRecord([]), to, totals}))) {
            expect(stampBlock({content, name, text}), name).toContain(content)
        }
    });

    test('the CLI refuses a run without a token or a window', async () => {
        const lines = [], original = console.error;

        console.error = line => lines.push(line);

        try {
            expect(await run([], {})).toBe(1);
            expect(await run(['--to', 'yesterday'], {GH_TOKEN: 'x'})).toBe(1)
        } finally {
            console.error = original
        }

        expect(lines).toHaveLength(2)
    })
});
