import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';
import {test, expect} from '@playwright/test';

import {
    BADGES_SINCE,
    INVITATIONS,
    MERGE_PAGES_SINCE,
    PORTFOLIO_INVITATION,
    RUNGS,
    badgeFolder,
    badgeLine,
    claimLimit,
    countMergedPrItems,
    decideMergeComment,
    hasMergePage,
    headsUpMarker,
    invitation,
    isUnsearchableUserError,
    mergeMarker,
    mergePageFolder,
    mergePageUrl,
    nextIssues,
    parseOptOut,
    resolveOrgMergedPrCount,
    standing
} from '../../../../../buildScripts/util/contributorStanding.mjs';

import {TEAM_PERMISSIONS} from '../../../../../buildScripts/util/claimResponse.mjs';

const
    // A comment on a pull request needs the pull request's scope: GitHub refuses it under `issues: write`
    COMMENT_PERMISSIONS = /\npermissions:\n {2}contents: read .*\n {2}issues: read .*\n {2}pull-requests: write .*\n\njobs:/,
    REPO_URL = 'https://github.com/neomjs/neo',
    LIST_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue is:open no:assignee -linked:pr -is:blocked label:"good first issue","help wanted","help appreciated"')}`,
    ENGINE   = ['src/grid/Body.mjs'],
    DOCS     = ['learn/guides/Intro.md'],
    // A Fleet app file: a sibling repository's `apps/` holds its own app, not the engine
    FLEET           = ['apps/agentos/util/SpineBanner.mjs'],
    INSTITUTION_URL = 'https://github.com/neomjs/neo-agent-institution',
    NEXT     = `**Next, if you want one:** #20701 (also \`grid\`) and #20702 are open and unclaimed; a comment on either claims it. [The full list](${LIST_URL}) has more if both are taken by then.`;

const STAR_INVITATION = 'Your contribution is now part of Neo’s public record; a GitHub star is an optional way to help more developers, agents and potential clients discover the project and the people building it, including you.';

const BADGE_URL = 'https://neomjs.com/badges/outside-dev-4242/';

/**
 * A REST-shaped pull request, merged and from an outside contributor unless told otherwise.
 */
const pullRequest = ({association = 'CONTRIBUTOR', id = 4242, login = 'Outside-Dev', merged = true, mergedAt = '2026-11-14T10:00:00Z', number = 20999, type = 'User'} = {}) => ({
    author_association: association,
    merged,
    merged_at         : mergedAt,
    number,
    user              : {id, login, type}
});

const candidate = (number, ...labels) => ({number, labels: labels.map(name => ({name}))});

const CANDIDATES = [candidate(20701, 'good first issue', 'grid'), candidate(20702, 'help wanted', 'enhancement')];

/**
 * The comment for `mergedBefore` earlier merges, with two candidates, the merged work labelled `grid` and an empty
 * opt-out list.
 */
const comment = (mergedBefore, options = {}) => decideMergeComment({
    candidates  : CANDIDATES,
    closedLabels: ['grid', 'bug'],
    mergedBefore,
    optOut      : [],
    paths       : ENGINE,
    pullRequest : pullRequest(),
    repoUrl     : REPO_URL,
    ...options
})?.body;

test.describe('buildScripts/util/contributorStanding', () => {
    test('the returning rung admits two curated claims, with invalid counts failing closed', () => {
        expect([0, 4, 5, 250].map(claimLimit)).toEqual([1, 1, 2, 2]);
        expect([undefined, null, NaN, Infinity, '5'].map(claimLimit)).toEqual([1, 1, 1, 1, 1])
    });

    test('the rungs are the published inventory, frozen: the badge art in neomjs/pages has a colour for each slug', () => {
        expect(RUNGS.map(({slug, merges, name}) => `${slug} ${merges} ${name}`)).toEqual([
            'contributor 1 Contributor',
            'returning 5 Returning Contributor',
            'bronze 10 Bronze Contributor',
            'silver 25 Silver Contributor',
            'gold 50 Gold Contributor',
            'diamond 100 Diamond Contributor',
            'core 250 Core Contributor'
        ]);
        expect(Object.isFrozen(RUNGS) && RUNGS.every(Object.isFrozen)).toBe(true)
    });

    test('standing names the rung a count reaches and what the next one needs, at every boundary', () => {
        const at = count => {
            const {rung, next, remaining} = standing(count);

            return [count, rung?.slug ?? null, next?.slug ?? null, remaining]
        };

        expect([0, 1, 4, 5, 9, 10, 24, 25, 49, 50, 99, 100, 249, 250, 251].map(at)).toEqual([
            [0,   null,          'contributor', 1],
            [1,   'contributor', 'returning',   4],
            [4,   'contributor', 'returning',   1],
            [5,   'returning',   'bronze',      5],
            [9,   'returning',   'bronze',      1],
            [10,  'bronze',      'silver',      15],
            [24,  'bronze',      'silver',      1],
            [25,  'silver',      'gold',        25],
            [49,  'silver',      'gold',        1],
            [50,  'gold',        'diamond',     50],
            [99,  'gold',        'diamond',     1],
            [100, 'diamond',     'core',        150],
            [249, 'diamond',     'core',        1],
            [250, 'core',        null,          null],
            [251, 'core',        null,          null]
        ])
    });

    test('the badge line names the account by lowercase login and numeric id, in the card form, and its alt text names no rung', () => {
        expect(badgeFolder('Outside-Dev', 4242)).toBe('outside-dev-4242');
        expect(badgeLine('Outside-Dev', 4242)).toBe(
            '<a href="https://neomjs.com/badges/outside-dev-4242/"><img src="https://neomjs.com/badges/outside-dev-4242/card.svg" alt="Neo.mjs contributor"></a>'
        );
        expect(badgeLine('Outside-Dev', 4242, 'medal')).toContain('/outside-dev-4242/medal.svg')
    });

    test('no line points at a folder the badge generator refuses: a login GitHub would not issue, or an id that is not a number', () => {
        expect(() => badgeFolder('dependabot[bot]', 49699333)).toThrow(TypeError);
        expect(() => badgeFolder('-outside', 4242)).toThrow(TypeError);
        expect(() => badgeFolder('outside-dev', 'x42')).toThrow(TypeError);
        expect(() => badgeFolder('outside-dev', undefined)).toThrow(TypeError);
        expect(badgeFolder('outside-dev', '4242')).toBe('outside-dev-4242')
    });

    test('mergePageFolder and mergePageUrl name a merge page under the account folder for ordinary and renamed accounts', () => {
        expect(mergePageFolder('Outside-Dev', 4242, 'neo', 20999)).toBe('outside-dev-4242/neo-20999');
        expect(mergePageFolder('Outside-Dev', '4242', 'Neo-Agent-Skills', '42')).toBe('outside-dev-4242/neo-agent-skills-42');
        expect(mergePageFolder('Outside-Dev', 4242, 'neo.mjs', 7)).toBe('outside-dev-4242/neo.mjs-7');
        expect(mergePageUrl('Outside-Dev', 4242, 'neo', 20999)).toBe('https://neomjs.com/badges/outside-dev-4242/neo-20999/');

        // A renamed account keeps its numeric id across its previous and current login folders
        expect(mergePageFolder('Old-Handle', 4242, 'neo', 20999)).toBe('old-handle-4242/neo-20999');
        expect(mergePageFolder('New-Handle', 4242, 'neo', 20999)).toBe('new-handle-4242/neo-20999');
        expect(mergePageUrl('Old-Handle', 4242, 'neo', 20999)).toBe('https://neomjs.com/badges/old-handle-4242/neo-20999/');
        expect(mergePageUrl('New-Handle', 4242, 'neo', 20999)).toBe('https://neomjs.com/badges/new-handle-4242/neo-20999/')
    });

    test('mergePageFolder and mergePageUrl refuse a repository name or number that is not a plain path segment', () => {
        for (const badRepo of ['', '.', '..', '.github', '.git', 'neo.', 'foo..bar', '-neo', 'neo-', 'neomjs/neo', 'neo\\sub', 'neo?a=1', 'neo#1', 'neo repo', null, undefined, 42]) {
            expect(() => mergePageFolder('outside-dev', 4242, badRepo, 20999)).toThrow(TypeError);
            expect(() => mergePageUrl('outside-dev', 4242, badRepo, 20999)).toThrow(TypeError)
        }

        for (const badNumber of [0, -1, 1.5, NaN, Infinity, '', '0', '01', '20999/../../x', 'abc', null, undefined, true]) {
            expect(() => mergePageFolder('outside-dev', 4242, 'neo', badNumber)).toThrow(TypeError);
            expect(() => mergePageUrl('outside-dev', 4242, 'neo', badNumber)).toThrow(TypeError)
        }

        expect(() => mergePageFolder('-outside', 4242, 'neo', 20999)).toThrow(TypeError);
        expect(() => mergePageUrl('outside-dev', 'x42', 'neo', 20999)).toThrow(TypeError)
    });

    test('MERGE_PAGES_SINCE is set to the cutover, and hasMergePage enforces strict ISO-8601 or finite epoch ms across cutover and merge inputs', () => {
        const cutover = '2026-12-12T00:00:00Z';

        expect(MERGE_PAGES_SINCE).toBe('2026-12-14T00:00:00Z');
        expect(hasMergePage('2026-12-13T23:59:59Z')).toBe(false);
        expect(hasMergePage('2026-12-14T00:00:00Z')).toBe(true);
        expect(hasMergePage('2026-12-14T00:00:01Z')).toBe(true);
        expect(hasMergePage('2026-12-14T00:00:00Z', null)).toBe(false);
        expect(hasMergePage('2026-12-11T23:59:59Z', cutover)).toBe(false);
        expect(hasMergePage('2026-12-12T00:00:00Z', cutover)).toBe(true);
        expect(hasMergePage('2026-12-12T00:00:00.5Z', cutover)).toBe(true);
        expect(hasMergePage('2026-12-12T00:00:01Z', cutover)).toBe(true);
        expect(hasMergePage('2026-12-12T01:00:00+01:00', cutover)).toBe(true);
        expect(hasMergePage('2026-12-12T00:59:59+01:00', cutover)).toBe(false);
        expect(hasMergePage('2026-12-11T19:00:00-05:00', cutover)).toBe(true);
        expect(hasMergePage('2024-02-29T00:00:00Z', '2024-02-29T00:00:00Z')).toBe(true);
        expect(hasMergePage(Date.parse(cutover), Date.parse(cutover))).toBe(true);
        expect(hasMergePage(Date.parse(cutover) - 1, Date.parse(cutover))).toBe(false);

        const invalidTimestamps = [
            '',
            'not-a-date',
            '2026-02-30T00:00:00Z',
            '2025-02-29T00:00:00Z',
            '2026-04-31T00:00:00Z',
            '2026-13-01T00:00:00Z',
            '2026-12-12T24:00:00Z',
            '2026-12-12T00:60:00Z',
            '2026-12-12T00:00:60Z',
            '2026-12-12T00:00:00+24:00',
            '2026-12-12T00:00:00+00:60',
            '01/02/2026',
            '2026-12-12',
            '2026-12-12T00:00:00',
            '2026-12-12 00:00:00Z',
            '0050-01-01T00:00:00Z',
            NaN,
            Infinity,
            -Infinity,
            {}
        ];

        for (const badMergedAt of [null, undefined, ...invalidTimestamps]) {
            expect(hasMergePage(badMergedAt, '2026-01-01T00:00:00Z')).toBe(false)
        }

        for (const badSince of invalidTimestamps) {
            expect(() => hasMergePage('2026-03-02T00:00:00Z', badSince)).toThrow(TypeError);
            expect(() => hasMergePage(null, badSince)).toThrow(TypeError)
        }
    });

    test('the opt-out list reads as numeric account ids, and anything else as unknown', () => {
        expect(parseOptOut('[]')).toEqual([]);
        expect(parseOptOut('[990000004, 4242]')).toEqual([990000004, 4242]);

        ['', 'not json', 'null', '{"ids": [4242]}', '["4242"]', '[4242, null]', '[42.5]'].forEach(text => expect(parseOptOut(text)).toBeNull())
    });

    test('the module imports claimResponse.mjs and nothing else: its readers check out exactly those two files', () => {
        const source = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorStanding.mjs'), 'utf8');

        expect([...source.matchAll(/^\s*import\b[^;]*?from\s+'([^']+)'/gm)].map(match => match[1])).toEqual(['./claimResponse.mjs']);
        expect(source).not.toMatch(/\bimport\s*\(/)
    });

    test('nextIssues prefers an issue that shares a label with the merged work, and that label is its reason', () => {
        const candidates = [candidate(1, 'good first issue', 'enhancement'), candidate(2, 'help wanted', 'grid'), candidate(3, 'good first issue', 'ai')];

        expect(nextIssues({closedLabels: ['bug', 'grid', 'good first issue', 'ai'], candidates, seed: 'outside-dev'})[0]).toEqual({number: 2, reason: 'grid'});

        // The curated, type and `ai` labels say nothing about the work
        expect(nextIssues({closedLabels: ['enhancement', 'ai', 'good first issue'], candidates, seed: 'outside-dev'}).map(issue => issue.reason)).toEqual([null, null]);

        expect(nextIssues({candidates: [...candidates, candidate(2, 'grid')], seed: 'outside-dev'})).toHaveLength(2);
        expect(nextIssues({candidates: [], seed: 'outside-dev'})).toEqual([])
    });

    test('nextIssues rotates by login, so two contributors merged in the same hour are not sent to one issue', () => {
        const candidates = [1, 2, 3, 4, 5].map(number => candidate(number, 'good first issue'));

        expect(nextIssues({candidates, seed: 'alice'})[0].number).not.toBe(nextIssues({candidates, seed: 'bob'})[0].number)
    });

    test('the invitation follows what the pull request changed, and in which repository', () => {
        expect(invitation(ENGINE)).toBe(INVITATIONS.engine);
        expect(invitation(['resources/css/src/grid/Body.css', 'CONTRIBUTING.md'])).toBe(INVITATIONS.engine);
        expect(invitation(DOCS)).toBe(INVITATIONS.skills);
        expect(invitation([])).toBe(INVITATIONS.skills);
        expect(invitation(ENGINE, REPO_URL)).toBe(INVITATIONS.engine);
        // A sibling's app sits under `apps/` too, and is not the engine
        expect(invitation(FLEET, INSTITUTION_URL)).toBe(INVITATIONS.skills)
    });

    test.describe('decideMergeComment', () => {
        test('a first merge names the scheduled badge or the written folder in the full comment', () => {
            const line = badgeLine('Outside-Dev', 4242);
            for (const [folderWritten, badge] of [
                [false, `**Your badge**, if you would like to show it, is written by a scheduled run that has not counted this merge yet. From then on it is at ${BADGE_URL} in three forms to choose from, and the card's line shows it:\n\`${line}\``],
                [true, `**Your badge**, if you would like to show it, is at ${BADGE_URL} with three forms to choose from. The card's line:\n\`${line}\``]
            ]) {
                expect(comment(0, {folderWritten})).toBe([
                    'Merged. Thank you: this is your first merged pull request in Neo.mjs.',
                    '**Standing:** Contributor (1 merged). 4 more reach Returning Contributor.',
                    badge,
                    PORTFOLIO_INVITATION,
                    NEXT,
                    INVITATIONS.engine,
                    STAR_INVITATION,
                    mergeMarker(20999)
                ].join('\n\n'))
            }
            expect(comment(0)).toBe(comment(0, {folderWritten: false}))
        });

        test('the returning rung announces the claim limit and links only a written badge', () => {
            for (const folderWritten of [false, true]) {
                const paragraphs = [
                    'Merged. Thank you: that makes 5 merged pull requests of yours in Neo.mjs.',
                    '**Standing:** Returning Contributor (5 merged). 5 more reach Bronze Contributor. You can now hold two curated claims at once in this repository.'
                ];
                if (folderWritten) paragraphs.push(`**Your badge** at ${BADGE_URL} shows the new rung once a scheduled run has counted this merge.`);
                paragraphs.push(PORTFOLIO_INVITATION, NEXT, INVITATIONS.skills, STAR_INVITATION, mergeMarker(20999));
                expect(comment(4, {folderWritten, paths: DOCS})).toBe(paragraphs.join('\n\n'))
            }
            for (const earlier of [0, 3]) expect(comment(earlier)).not.toContain('You can now hold two curated claims');
            for (const later of [5, 9, 249]) expect(comment(later)).not.toContain('You can now hold two curated claims')
        });

        test('every full form offers the portfolio, with or without a badge and in any repository; between rungs none does', () => {
            expect(PORTFOLIO_INVITATION).not.toMatch(/badge/i);

            for (const options of [{}, {paths: DOCS}, {paths: FLEET, repoUrl: INSTITUTION_URL}, {badgesSince: null}, {optOut: [4242]}]) {
                expect(comment(0, options)).toContain(`\n\n${PORTFOLIO_INVITATION}\n\n`);
                expect(comment(4, options)).toContain(`\n\n${PORTFOLIO_INVITATION}\n\n`)
            }

            for (const before of [1, 5, 300]) expect(comment(before)).not.toContain(PORTFOLIO_INVITATION)
        });

        test('the optional star invitation appears once at each rung and never between rungs in all three repositories', () => {
            for (const repoUrl of [REPO_URL, 'https://github.com/neomjs/neo-agent-brain', INSTITUTION_URL]) {
                for (const {merges} of RUNGS) {
                    const full  = comment(merges - 1, {repoUrl}),
                          short = comment(merges, {repoUrl});
                    expect(full.split('\n\n').filter(paragraph => paragraph === STAR_INVITATION)).toHaveLength(1);
                    expect(short).not.toContain(STAR_INVITATION);
                    expect(short).not.toContain('GitHub star')
                }
            }
        });

        test('a merge between rungs links a written record on the standing line', () => {
            const standing = 'Merged. **Standing:** Returning Contributor (6 merged). 4 more reach Bronze Contributor.';
            for (const [folderWritten, line] of [[false, standing], [true, `${standing} Your record and badge: ${BADGE_URL}`]]) {
                expect(comment(5, {folderWritten})).toBe([line, NEXT, mergeMarker(20999)].join('\n\n'))
            }
        });

        test('badge wording never promises a duration, at or between any rungs', () => {
            for (const {merges} of RUNGS) {
                for (const before of [merges - 1, merges]) {
                    for (const folderWritten of [false, true]) {
                        expect(comment(before, {folderWritten})).not.toMatch(/\b(within|hours?|minutes?)\b/i)
                    }
                }
            }
        });

        test('the top rung names no next rung', () => {
            expect(comment(249)).toContain('**Standing:** Core Contributor (250 merged).\n\n');
            expect(comment(300)).toMatch(/^Merged\. \*\*Standing:\*\* Core Contributor \(301 merged\)\.\n\n/)
        });

        test('one candidate keeps the existing claim invitation and no fallback', () => {
            const body = comment(5, {candidates: [CANDIDATES[1]]});

            expect(body).toContain('#20702 is open and unclaimed; a comment on it claims it.');
            expect(body).not.toContain('Pass this to your coding agent')
        });

        test('an empty Engine queue offers one model prompt at and between rungs', () => {
            for (const before of [0, 5]) {
                const body   = comment(before, {candidates: []}),
                      blocks = body.split('\n\n').filter(paragraph => paragraph.startsWith('```'));

                expect(body).toContain('No unclaimed curated Engine issues were found.');
                expect(blocks).toHaveLength(1);
                expect(blocks[0]).toContain('verified bug or a bounded enhancement');
                expect(blocks[0]).toContain('ticket-create');
                expect(blocks[0]).toContain('epic-scale idea');
                expect(blocks[0]).toContain('ideation-sandbox');
                expect(blocks[0]).toContain('fold feedback into the Discussion body');
                expect(blocks[0]).toContain('tech-debt-radar');
                expect(blocks[0]).toContain('If nothing holds up, stop');
                expect(blocks[0]).toContain('wait for a Neo maintainer to triage it and assign it to me. Do not start implementation before then.');
                expect(body).not.toContain('a comment on it claims it')
            }
        });

        test('an empty sibling queue still omits the next paragraph', () => {
            expect(comment(5, {candidates: [], repoUrl: INSTITUTION_URL})).toBe(
                `Merged. **Standing:** Returning Contributor (6 merged). 4 more reach Bronze Contributor.\n\n${mergeMarker(20999)}`
            )
        });

        test('a bot, a team author or an unmerged pull request gets nothing', () => {
            const decide = pr => decideMergeComment({mergedBefore: 0, pullRequest: pr, repoUrl: REPO_URL});

            expect(decide(pullRequest({login: 'dependabot[bot]', type: 'Bot', association: 'CONTRIBUTOR'}))).toBeNull();
            expect(decide(pullRequest({association: 'MEMBER'}))).toBeNull();
            expect(decide(pullRequest({merged: false}))).toBeNull();
            expect(decide(pullRequest({association: 'FIRST_TIME_CONTRIBUTOR'}))).not.toBeNull()
        });

        test('a bot-authored marker of either kind stops a re-run, and a pasted one does not', () => {
            const marked = (marker, type) => comment(0, {comments: [{body: `thanks ${marker}`, user: {login: 'someone', type}}]});

            for (const marker of [mergeMarker(20999), headsUpMarker(20999)]) {
                expect(marked(marker, 'Bot')).toBeUndefined();
                expect(marked(marker, 'User')).toContain('Merged.')
            }
        });

        test('the badges count from before the organisation\'s first pull request, and null switches them off', () => {
            // The organisation's first pull request was opened on 2019-11-11
            expect(BADGES_SINCE).toBe('2019-11-01T00:00:00Z');
            [0, 4, 5].forEach(before => expect(comment(before, {badgesSince: null, folderWritten: true})).not.toContain('badge'))
        });

        test('a merge older than the time the badges count from never names the badge, and a merge at that time is offered it', () => {
            // The merge in `pullRequest()` is at 2026-11-14T10:00:00Z
            expect(comment(0, {badgesSince: '2026-12-01T00:00:00Z'})).not.toContain('badge');
            expect(comment(4, {badgesSince: '2026-12-01T00:00:00Z'})).not.toContain('badge');
            expect(comment(0, {badgesSince: '2026-11-14T10:00:00Z'})).toContain('**Your badge**')
        });

        test('an account on the Pages opt-out list is offered no badge, and neither is anyone while the list is unknown', () => {
            expect(comment(0, {optOut: [990000004]})).toContain('**Your badge**');
            for (const before of [0, 4, 5]) {
                expect(comment(before, {optOut: [4242], folderWritten: true})).not.toContain('badge');
                expect(comment(before, {optOut: null, folderWritten: true})).not.toContain('badge')
            }
            // A caller that read no list offers no badge
            expect(decideMergeComment({mergedBefore: 0, pullRequest: pullRequest(), repoUrl: REPO_URL}).body).not.toContain('badge')
        });

        test('a count that is not one throws, so the workflow warns instead of posting a wrong standing', () => {
            expect(() => comment(undefined)).toThrow(TypeError);
            expect(() => comment(-1)).toThrow(TypeError)
        });

        test('both forms hand over the merge page address at or after MERGE_PAGES_SINCE without presenting it as existing yet, and neither does before', () => {
            const
                afterUrl  = mergePageUrl('Outside-Dev', 4242, 'neo', 20999),
                mergeLine = `**This merge's page** is written by the next scheduled badge run; from then on it is at ${afterUrl}.`,
                beforePr  = pullRequest({mergedAt: '2026-12-13T23:59:59Z'}),
                atCutover = pullRequest({mergedAt: '2026-12-14T00:00:00Z'}),
                afterPr   = pullRequest({mergedAt: '2026-12-14T00:30:00Z'});

            // Pre-cutover and switched-off merges carry no merge-page line in either form
            for (const before of [0, 4, 5]) {
                expect(comment(before, {pullRequest: beforePr})).not.toContain(afterUrl);
                expect(comment(before, {pullRequest: beforePr})).not.toContain("This merge's page");
                expect(comment(before, {mergePagesSince: null, pullRequest: atCutover})).not.toContain(afterUrl)
            }

            // Full form (first merge) and returning rung (count=5) at and after cutover
            for (const pr of [atCutover, afterPr]) {
                for (const folderWritten of [false, true]) {
                    const first = comment(0, {folderWritten, pullRequest: pr});
                    expect(first).toContain(`\n\n${mergeLine}\n\n${PORTFOLIO_INVITATION}\n\n`);
                    expect(first).not.toMatch(/\b(within|hours?|minutes?)\b/i);

                    const returning = comment(4, {folderWritten, paths: DOCS, pullRequest: pr});
                    expect(returning).toContain(`\n\n${mergeLine}\n\n${PORTFOLIO_INVITATION}\n\n`);
                    expect(returning).not.toMatch(/\b(within|hours?|minutes?)\b/i);

                    // Between-rungs short form (count=6)
                    const between  = comment(5, {folderWritten, pullRequest: pr});
                    const standing = 'Merged. **Standing:** Returning Contributor (6 merged). 4 more reach Bronze Contributor.'
                        + (folderWritten ? ` Your record and badge: ${BADGE_URL}` : '');
                    expect(between).toBe([standing, mergeLine, NEXT, mergeMarker(20999)].join('\n\n'));
                    expect(between).not.toMatch(/\b(within|hours?|minutes?)\b/i)
                }
            }

            // Sibling repository resolves its own merge-page path
            const siblingUrl = mergePageUrl('Outside-Dev', 4242, 'neo-agent-institution', 20999);
            expect(comment(5, {paths: FLEET, pullRequest: atCutover, repoUrl: INSTITUTION_URL})).toContain(
                `**This merge's page** is written by the next scheduled badge run; from then on it is at ${siblingUrl}.`
            )
        });

        test('a merge in a refused repository such as .github, or from an opted-out/ineligible account, carries no merge-page line and is otherwise unchanged', () => {
            const
                atCutover = pullRequest({mergedAt: '2026-12-14T00:00:00Z'}),
                beforePr  = pullRequest({mergedAt: '2026-12-13T23:59:59Z'}),
                dotGitHub = 'https://github.com/neomjs/.github';

            for (const before of [0, 4, 5]) {
                // `.github` is refused by mergePageFolder() — comment is identical to pre-cutover
                expect(comment(before, {paths: DOCS, pullRequest: atCutover, repoUrl: dotGitHub})).toBe(
                    comment(before, {paths: DOCS, pullRequest: beforePr, repoUrl: dotGitHub})
                );
                expect(comment(before, {paths: DOCS, pullRequest: atCutover, repoUrl: dotGitHub})).not.toContain("This merge's page");

                // Malformed repoUrl with query or extra segments fails closed
                expect(comment(before, {paths: DOCS, pullRequest: atCutover, repoUrl: 'https://github.com/neomjs/neo?tab=1'})).not.toContain("This merge's page");
                expect(comment(before, {paths: DOCS, pullRequest: atCutover, repoUrl: 'https://github.com/neomjs/neo/extra'})).not.toContain("This merge's page");

                // Opt-out, unreadable opt-out and disabled badges suppress the merge-page line just like badges/generate.mjs
                expect(comment(before, {optOut: [4242], pullRequest: atCutover})).not.toContain("This merge's page");
                expect(comment(before, {optOut: null, pullRequest: atCutover})).not.toContain("This merge's page");
                expect(comment(before, {badgesSince: null, pullRequest: atCutover})).not.toContain("This merge's page")
            }

            // A malformed non-null mergePagesSince fails loud instead of silently switching merge pages off
            expect(() => comment(0, {mergePagesSince: 'not-a-timestamp', pullRequest: atCutover})).toThrow(TypeError)
        });
    });

    test.describe('isUnsearchableUserError', () => {
        test('recognizes HTTP 422 search-hidden user errors from message or response errors payload', () => {
            expect(isUnsearchableUserError(Object.assign(new Error('Validation Failed: The listed users cannot be searched'), {status: 422}))).toBe(true);
            expect(isUnsearchableUserError({
                message : 'Validation Failed',
                response: {
                    data  : {errors: [{code: 'invalid', field: 'q', message: 'The listed users cannot be searched because the users do not exist or their profile is hidden.', resource: 'Search'}]},
                    status: 422
                }
            })).toBe(true);
        });

        test('rejects non-422 errors and unrelated 422 validation errors', () => {
            expect(isUnsearchableUserError(null)).toBe(false);
            expect(isUnsearchableUserError(undefined)).toBe(false);
            expect(isUnsearchableUserError(Object.assign(new Error('The listed users cannot be searched'), {status: 500}))).toBe(false);
            expect(isUnsearchableUserError(Object.assign(new Error('The listed users cannot be searched'), {status: 403}))).toBe(false);
            expect(isUnsearchableUserError(Object.assign(new Error('Validation Failed'), {
                response: {data: {errors: [{code: 'invalid', field: 'title', message: 'The listed users cannot be searched', resource: 'Search'}]}},
                status  : 422
            }))).toBe(false);
            expect(isUnsearchableUserError(Object.assign(new Error('Unprocessable Entity'), {status: 422}))).toBe(false)
        });
    });

    test.describe('countMergedPrItems', () => {
        test('counts merged pull requests and enforces strict < mergedBeforeMs', () => {
            const
                cutoff = Date.parse('2026-11-14T10:00:00Z'),
                items  = [
                    {number: 1, pull_request: {merged_at: '2026-11-14T09:59:59Z'}},
                    {number: 2, pull_request: {merged_at: '2026-11-14T10:00:00Z'}},
                    {number: 3, pull_request: {merged_at: '2026-11-14T10:00:01Z'}},
                    {number: 4, pull_request: {merged_at: null}},
                    {number: 5, pull_request: {merged_at: 'not-a-date'}},
                    {number: 6}
                ];

            expect(countMergedPrItems(items)).toBe(3);
            expect(countMergedPrItems(items, {mergedBeforeMs: cutoff})).toBe(1);
            expect(countMergedPrItems(null)).toBe(0);
            expect(countMergedPrItems(undefined)).toBe(0);
            expect(() => countMergedPrItems(items, {mergedBeforeMs: NaN})).toThrow(TypeError);
            expect(() => countMergedPrItems(items, {mergedBeforeMs: '2026-11-14T10:00:00Z'})).toThrow(TypeError)
        });
    });

    test.describe('resolveOrgMergedPrCount', () => {
        const makeSearchHiddenError = () => Object.assign(
            new Error('Validation Failed: The listed users cannot be searched.'),
            {
                response: {
                    data  : {errors: [{code: 'invalid', field: 'q', message: 'The listed users cannot be searched.', resource: 'Search'}]},
                    status: 422
                },
                status: 422
            }
        );

        test('validates login and mergedBeforeMs', async () => {
            const github = {paginate: async () => [], rest: {search: {issuesAndPullRequests: async () => ({data: {incomplete_results: false, total_count: 0}})}}};

            await expect(resolveOrgMergedPrCount({github, login: ''})).rejects.toThrow(TypeError);
            await expect(resolveOrgMergedPrCount({github, login: '   '})).rejects.toThrow(TypeError);
            await expect(resolveOrgMergedPrCount({github, login: null})).rejects.toThrow(TypeError);
            await expect(resolveOrgMergedPrCount({github, login: 'alice', mergedBeforeMs: NaN})).rejects.toThrow(TypeError);
            await expect(resolveOrgMergedPrCount({github, login: 'alice', mergedBeforeMs: Infinity})).rejects.toThrow(TypeError)
        });

        test('uses 1 Search call and 0 repo calls on the happy path', async () => {
            let   listForOrgCalls = 0;
            const queries         = [];
            const github          = {
                paginate: async () => { listForOrgCalls++; return [] },
                rest    : {
                    repos : {listForOrg: Symbol('listForOrg')},
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            queries.push(q);
                            return {data: {incomplete_results: false, total_count: 7}}
                        }
                    }
                }
            };

            await expect(resolveOrgMergedPrCount({github, login: 'alice'})).resolves.toEqual({count: 7, via: 'search'});
            expect(queries).toEqual(['org:neomjs is:public is:pr is:merged author:alice']);
            expect(listForOrgCalls).toBe(0);

            // requireExplicitComplete: true rejects omitted incomplete_results, while default allows it
            const omittedGithub = {
                paginate: async () => [],
                rest    : {search: {issuesAndPullRequests: async () => ({data: {total_count: 3}})}}
            };
            await expect(resolveOrgMergedPrCount({github: omittedGithub, login: 'alice'})).resolves.toEqual({count: 3, via: 'search'});
            await expect(resolveOrgMergedPrCount({github: omittedGithub, login: 'alice', requireExplicitComplete: true})).rejects.toThrow('incomplete or invalid')
        });

        test('falls back to bounded public repo scan on 422, skips private repos, and honors mergedBeforeMs and 410 pulls.list', async () => {
            const
                cutoff        = Date.parse('2026-11-14T10:00:00Z'),
                infoLogs      = [],
                scannedRepos  = [],
                pullsListArgs = [];
            let
                active = 0,
                peak   = 0;

            const closedByRepo = {
                neo: [
                    {number: 10, pull_request: {merged_at: '2026-11-10T10:00:00Z'}},
                    {number: 11, pull_request: {merged_at: '2026-11-14T10:00:00Z'}},
                    {number: 12, pull_request: {merged_at: '2026-11-15T10:00:00Z'}},
                    {number: 13}
                ],
                pages: [
                    {number: 20, pull_request: {merged_at: '2026-11-01T00:00:00Z'}},
                    {number: 21, pull_request: {merged_at: null}}
                ],
                empty: []
            };

            const github = {
                paginate: async (fn, args) => {
                    if (fn === github.rest.repos.listForOrg) {
                        expect(args).toEqual({org: 'neomjs', per_page: 100, type: 'public'});
                        return [
                            {name: 'neo', private: false},
                            {name: 'pages', private: false},
                            {name: 'secret', private: true},
                            {name: 'no-issues', private: false},
                            {name: 'empty', private: false},
                            null
                        ]
                    }
                    if (fn === github.rest.issues.listForRepo) {
                        scannedRepos.push(args.repo);
                        active++;
                        peak = Math.max(peak, active);
                        await Promise.resolve();
                        active--;

                        if (args.repo === 'no-issues') {
                            throw Object.assign(new Error('Issues are disabled for this repo'), {status: 410})
                        }
                        return closedByRepo[args.repo] || []
                    }
                    if (fn === github.rest.pulls.list) {
                        pullsListArgs.push(args);
                        return [
                            {merged_at: '2026-11-12T08:00:00Z', user: {login: 'Beehtrix'}},
                            {merged_at: '2026-11-14T10:00:00Z', user: {login: 'beehtrix'}},
                            {merged_at: '2026-11-11T08:00:00Z', user: {login: 'someone-else'}},
                            {merged_at: null, user: {login: 'beehtrix'}}
                        ]
                    }
                    throw new Error('unexpected paginate target')
                },
                rest: {
                    issues: {listForRepo: Symbol('listForRepo')},
                    pulls : {list: Symbol('pulls.list')},
                    repos : {listForOrg: Symbol('listForOrg')},
                    search: {
                        issuesAndPullRequests: async () => {
                            throw makeSearchHiddenError()
                        }
                    }
                }
            };

            const result = await resolveOrgMergedPrCount({
                concurrency   : 2,
                github,
                logger        : {info: msg => infoLogs.push(msg)},
                login         : 'beehtrix',
                mergedBeforeMs: cutoff
            });

            expect(result).toEqual({count: 3, via: 'repo-scan'});
            expect(scannedRepos).not.toContain('secret');
            expect(scannedRepos.sort()).toEqual(['empty', 'neo', 'no-issues', 'pages']);
            expect(pullsListArgs).toEqual([{owner: 'neomjs', per_page: 100, repo: 'no-issues', state: 'closed'}]);
            expect(peak).toBeLessThanOrEqual(2);
            expect(infoLogs).toEqual(['Search rejected author:beehtrix with 422; falling back to public repository scan across neomjs.'])
        });

        test('rethrows non-422 errors and incomplete results without scanning, and rethrows mid-scan failures', async () => {
            let listForOrgCalls = 0;

            for (const responder of [
                async () => { throw Object.assign(new Error('Forbidden'), {status: 403}) },
                async () => { throw Object.assign(new Error('Server Error'), {status: 500}) },
                async () => ({data: {incomplete_results: true, total_count: 0}})
            ]) {
                const github = {
                    paginate: async () => { listForOrgCalls++; return [] },
                    rest    : {
                        repos : {listForOrg: Symbol('listForOrg')},
                        search: {issuesAndPullRequests: responder}
                    }
                };

                await expect(resolveOrgMergedPrCount({github, login: 'beehtrix'})).rejects.toThrow();
                expect(listForOrgCalls).toBe(0)
            }

            const midScanGithub = {
                paginate: async (fn, args) => {
                    if (fn === midScanGithub.rest.repos.listForOrg) {
                        return [{name: 'neo', private: false}, {name: 'pages', private: false}]
                    }
                    if (fn === midScanGithub.rest.issues.listForRepo) {
                        if (args.repo === 'pages') throw Object.assign(new Error('rate limit'), {status: 502});
                        return [{number: 1, pull_request: {merged_at: '2026-11-10T10:00:00Z'}}]
                    }
                    throw new Error('unexpected paginate')
                },
                rest: {
                    issues: {listForRepo: Symbol('listForRepo')},
                    repos : {listForOrg: Symbol('listForOrg')},
                    search: {issuesAndPullRequests: async () => { throw makeSearchHiddenError() }}
                }
            };

            await expect(resolveOrgMergedPrCount({github: midScanGithub, login: 'beehtrix'})).rejects.toThrow('rate limit')
        });
    });

    test.describe('.github/workflows/merge-comment.yml', () => {
        const
            raw           = fs.readFileSync(path.resolve(process.cwd(), '.github/workflows/merge-comment.yml'), 'utf8'),
            scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
            AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
            runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock);

        /**
         * Runs the workflow's script against a stand-in GitHub, recording every query, post and warning.
         */
        const run = async ({author = {}, comments = [], eventName = 'pull_request_target', folderStatus = 404, incomplete = () => false, inputs, listClosedPulls = () => [], listForOrg = () => [], listForRepo = () => [], optOutText = '[]', paths = ENGINE, permission = 'read', repo = 'neo', searchAuthorError, searchError} = {}) => {
            const
                pr    = pullRequest(author),
                calls = {contents: [], inFlight: 0, info: [], orgScans: [], peakSearches: 0, permissions: [], posted: [], queries: [], repoScans: [], summary: [], warnings: []};

            const github = {
                graphql : async query => {
                    if (typeof query === 'string' && query.includes('ColdReadyCandidates')) {
                        const byNumber = new Map(CANDIDATES.map(item => [item.number, item]));
                        const repoObj  = {isPrivate: false};
                        for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                            const num  = Number(m[2]);
                            const item = byNumber.get(num);
                            repoObj[m[1]] = item ? {
                                assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                                author                        : {__typename: 'User', login: 'neo-gemini-maryam'},
                                authorAssociation             : 'MEMBER',
                                blockedBy                     : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                                blocking                      : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                                body                          : 'Verified cold-ready issue.',
                                closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                createdAt                     : '2026-11-10T10:00:00Z',
                                databaseId                    : 7100000000 + num,
                                labels                        : {nodes: item.labels, pageInfo: {hasNextPage: false}},
                                number                        : num,
                                state                         : 'OPEN',
                                timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                            } : null
                        }
                        return {repository: repoObj}
                    }
                    return {repository: {pullRequest: {closingIssuesReferences: {nodes: [{labels: {nodes: [{name: 'grid'}]}}]}}}}
                },
                paginate: async (fn, args) => {
                    if (fn === github.rest.issues.listComments) return comments;
                    if (fn === github.rest.repos.listForOrg) { calls.orgScans.push(args); return listForOrg(args) }
                    if (fn === github.rest.issues.listForRepo) { calls.repoScans.push(args); return listForRepo(args) }
                    if (fn === github.rest.pulls.list) return listClosedPulls(args);
                    throw new Error('unexpected paginate target')
                },
                rest    : {
                    issues: {
                        createComment: async args => { calls.posted.push(args); return {data: {}} },
                        listComments : Symbol('listComments'),
                        listForRepo  : Symbol('listForRepo')
                    },
                    pulls : {
                        get      : async () => ({data: pr}),
                        list     : Symbol('pulls.list'),
                        listFiles: async () => ({data: paths.map(filename => ({filename}))})
                    },
                    repos : {
                        // The author can read unless the arm passes a permission, and null answers Not Found
                        getCollaboratorPermissionLevel: async ({username}) => {
                            calls.permissions.push({searchesBefore: calls.queries.length, username});

                            if (permission === null) throw Object.assign(new Error('Not Found'), {status: 404});

                            return {data: {permission}}
                        },
                        getContent: async ({owner, repo, path: file, ref}) => {
                            const policyPayloads = {
                                'contributors/paused.json': '[]',
                                'contributors/policy.json': JSON.stringify({
                                    schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
                                    maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
                                    offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
                                }),
                                'contributors/regulars.json': '[]'
                            };
                            if (Object.hasOwn(policyPayloads, file)) {
                                return {data: {content: Buffer.from(policyPayloads[file]).toString('base64'), encoding: 'base64'}}
                            }
                            calls.contents.push(`${owner}/${repo}@${ref}:${file}`);

                            if (file === 'badges/optout.json') {
                                if (optOutText === null) throw Object.assign(new Error('Not Found'), {status: 404});
                                return {data: {content: Buffer.from(optOutText).toString('base64'), encoding: 'base64'}}
                            }
                            if (file !== `badges/${badgeFolder(pr.user.login, pr.user.id)}`) throw new Error(`Unexpected path: ${file}`);
                            if (folderStatus === 200) return {data: [{name: 'index.html', type: 'file'}]};
                            throw Object.assign(new Error(`Folder read returned ${folderStatus}`), {status: folderStatus})
                        },
                        listForOrg: Symbol('listForOrg')
                    },
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            calls.queries.push(q);
                            calls.peakSearches = Math.max(calls.peakSearches, ++calls.inFlight);
                            // One microtask is enough for a concurrent caller to start its next search here
                            await null;
                            calls.inFlight--;

                            if (searchError) throw new Error(searchError);
                            if (q.startsWith('org:') && searchAuthorError) throw searchAuthorError;

                            const partial = incomplete(q) ? {incomplete_results: true} : {};

                            return q.startsWith('org:')
                                ? {data: {incomplete_results: false, items: [], total_count: 0, ...partial}}
                                : {data: {incomplete_results: false, items: q.includes('good first issue') ? [CANDIDATES[0]] : q.includes('help wanted') ? [CANDIDATES[1]] : [], ...partial}}
                        }
                    }
                }
            };

            const summary = {
                addCodeBlock: text => { calls.summary.push(text); return summary },
                addHeading  : () => summary,
                write       : async () => summary
            };

            await runStep(
                github,
                {eventName, payload: {inputs, pull_request: pr}, repo: {owner: 'neomjs', repo}},
                {info: message => calls.info.push(message), summary, warning: message => calls.warnings.push(message)}
            );

            return calls
        };

        /**
         * Runs `fn` in a workspace whose module has the badges switched off, so the script takes that path.
         */
        const switchedOff = async fn => {
            const
                dir    = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-comment-')),
                util   = path.join(dir, 'buildScripts/util'),
                source = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorStanding.mjs'), 'utf8'),
                off    = source.replace(`export const BADGES_SINCE = '${BADGES_SINCE}';`, 'export const BADGES_SINCE = null;');

            expect(off).not.toBe(source);
            fs.mkdirSync(util, {recursive: true});
            fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimResponse.mjs'), path.join(util, 'claimResponse.mjs'));
            fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorPolicy.mjs'), path.join(util, 'contributorPolicy.mjs'));
            fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorThroughput.mjs'), path.join(util, 'contributorThroughput.mjs'));
            fs.writeFileSync(path.join(util, 'contributorStanding.mjs'), off);

            process.env.GITHUB_WORKSPACE = dir;

            try {
                return await fn()
            } finally {
                process.env.GITHUB_WORKSPACE = process.cwd();
                fs.rmSync(dir, {force: true, recursive: true})
            }
        };

        let fetchOutcome, workspace;

        test.beforeAll(() => {
            fetchOutcome                 = process.env.FETCH_OUTCOME;
            workspace                    = process.env.GITHUB_WORKSPACE;
            process.env.FETCH_OUTCOME    = 'success';
            process.env.GITHUB_WORKSPACE = process.cwd()
        });

        test.afterAll(() => {
            process.env.GITHUB_WORKSPACE = workspace;

            // Assigning undefined would store the string "undefined"
            if (fetchOutcome === undefined) {
                delete process.env.FETCH_OUTCOME
            } else {
                process.env.FETCH_OUTCOME = fetchOutcome
            }
        });

        test('it fetches only the four modules, from neomjs/neo at its own commit, and reads the payload in script only', () => {
            const shell = raw.split('run: |\n')[1].split('\n\n')[0];

            expect(raw).toMatch(/\non:\n  pull_request_target:\n    types: \[closed\]\n  workflow_call:\n  workflow_dispatch:/);
            expect(raw).not.toContain('actions/checkout');
            expect(raw).toContain('WORKFLOW_SHA: ${{ job.workflow_sha }}');
            expect(shell).toMatch(/\[\[ ! "\$WORKFLOW_SHA" =~ \^\[0-9a-f\]\{40\}\$ \]\]/);
            expect(shell).toMatch(/for module in claimResponse\.mjs contributorStanding\.mjs contributorPolicy\.mjs contributorThroughput\.mjs; do\n +gh api -H 'Accept: application\/vnd\.github\.raw' \\\n +"repos\/neomjs\/neo\/contents\/buildScripts\/util\/\$\{module\}\?ref=\$\{WORKFLOW_SHA\}"/);
            // The one shell step expands no expression: event data never reaches a shell
            expect(raw.match(/^\s+run:/gm)).toHaveLength(1);
            expect(shell).not.toContain('${{');
            expect(raw).not.toMatch(/^\s+ref:/m);
            expect(raw).toMatch(COMMENT_PERMISSIONS)
        });

        test('a sibling\'s call comments on its own pull request with its own next issues and invitation, from the same org-wide count and badge reads', async () => {
            const [calls, engine] = [await run({paths: FLEET, repo: 'neo-agent-institution'}), await run()];

            expect(calls.queries).toEqual([
                'org:neomjs is:public is:pr is:merged author:Outside-Dev merged:<2026-11-14T10:00:00Z',
                'repo:neomjs/neo-agent-institution is:issue is:open label:"good first issue" no:assignee -is:blocked',
                'repo:neomjs/neo-agent-institution is:issue is:open label:"help wanted" no:assignee -is:blocked',
                'repo:neomjs/neo-agent-institution is:issue is:open label:"help appreciated" no:assignee -is:blocked'
            ]);
            expect(calls.contents).toEqual(['neomjs/pages@main:badges/optout.json', 'neomjs/pages@main:badges/outside-dev-4242']);
            expect(calls.posted).toHaveLength(1);
            expect(calls.posted[0]).toMatchObject({issue_number: 20999, owner: 'neomjs', repo: 'neo-agent-institution'});
            expect(calls.posted[0].body).toBe(comment(0, {paths: FLEET, repoUrl: INSTITUTION_URL}));
            // The words a Fleet author reads at a first merge, pinned apart from the renderer, against an Engine control
            expect(calls.posted[0].body).toContain('**Take it with you:**');
            expect(calls.posted[0].body).not.toContain(INVITATIONS.engine);
            expect(calls.posted[0].body).toContain(PORTFOLIO_INVITATION);
            expect(engine.posted[0].body).toContain('`npx neo-app@latest`');
            expect(engine.posted[0].body).toContain('https://neomjs.com/examples');
            expect(engine.posted[0].body).toContain('https://github.com/neomjs/create-app#coding-agents');
            expect(calls.warnings).toEqual([])
        });

        test('the team is whoever can write here: its author gets nothing and costs no search, at a merge and on a dispatch with post', async () => {
            for (const permission of TEAM_PERMISSIONS) {
                for (const calls of [await run({permission}), await run({eventName: 'workflow_dispatch', inputs: {pr: '20999', post: 'true'}, permission})]) {
                    expect(calls.permissions).toEqual([{searchesBefore: 0, username: 'Outside-Dev'}]);
                    expect(calls.queries).toEqual([]);
                    expect(calls.posted).toEqual([]);
                    expect(calls.summary).toEqual([]);
                    expect(calls.warnings).toEqual([])
                }
            }
        });

        test('an outside author is asked about once, before the first search, and a bot or a team association not at all', async () => {
            const outside = await run();

            expect(outside.permissions).toEqual([{searchesBefore: 0, username: 'Outside-Dev'}]);
            expect(outside.posted).toHaveLength(1);

            for (const calls of [await run({author: {type: 'Bot'}}), await run({author: {association: 'MEMBER'}})]) {
                expect(calls.permissions).toEqual([]);
                expect(calls.queries).toEqual([]);
                expect(calls.posted).toEqual([]);
                expect(calls.warnings).toEqual([])
            }
        });

        test('a permission that cannot be read, or that names none, warns and posts nothing', async () => {
            const [missing, unnamed] = [await run({permission: null}), await run({permission: 'owner'})];

            expect(missing.warnings).toEqual(['No merge comment: Not Found']);
            expect(unnamed.warnings).toEqual(['No merge comment: "owner" names no repository permission']);

            for (const calls of [missing, unnamed]) {
                expect(calls.queries).toEqual([]);
                expect(calls.posted).toEqual([]);
                expect(calls.summary).toEqual([])
            }
        });

        test('a merged outside pull request is commented on once, from a count that never waits for the index', async () => {
            const calls = await run();

            expect(calls.queries).toEqual([
                'org:neomjs is:public is:pr is:merged author:Outside-Dev merged:<2026-11-14T10:00:00Z',
                'repo:neomjs/neo is:issue is:open label:"good first issue" no:assignee -is:blocked',
                'repo:neomjs/neo is:issue is:open label:"help wanted" no:assignee -is:blocked',
                'repo:neomjs/neo is:issue is:open label:"help appreciated" no:assignee -is:blocked'
            ]);
            // A plus sign reaches the search as a space: an offset of `+00:00` became the search term `00:00`
            expect(calls.queries.filter(query => query.includes('+'))).toEqual([]);
            expect(calls.info).toContain('Outside-Dev had 0 merged before #20999.');
            // GitHub's secondary rate limit refuses bursts of searches
            expect(calls.peakSearches).toBe(1);
            expect(calls.posted).toHaveLength(1);
            expect(calls.posted[0]).toMatchObject({issue_number: 20999, owner: 'neomjs', repo: 'neo'});
            expect(calls.posted[0].body).toBe(comment(0));
            expect(calls.warnings).toEqual([])
        });

        test('a re-run finds the bot-authored marker and posts nothing', async () => {
            const calls = await run({comments: [{body: mergeMarker(20999), user: {login: 'github-actions[bot]', type: 'Bot'}}]});

            expect(calls.posted).toEqual([]);
            expect(calls.warnings).toEqual([])
        });

        test('a failed query warns and ends green without posting', async () => {
            const calls = await run({searchError: 'secondary rate limit'});

            expect(calls.posted).toEqual([]);
            expect(calls.warnings).toEqual(['No merge comment: secondary rate limit'])
        });

        test('an incomplete search answer is no answer: a warning and no comment, for the count and for the candidates', async () => {
            for (const calls of [await run({incomplete: q => q.startsWith('org:')}), await run({incomplete: q => q.includes('help wanted')})]) {
                expect(calls.posted).toEqual([]);
                expect(calls.warnings).toEqual([expect.stringMatching(/^No merge comment: the search answered incompletely/)])
            }
        });

        test('modules that fail to load warn and post nothing, and a failed fetch does not fail the job', async () => {
            const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-comment-'));

            process.env.GITHUB_WORKSPACE = empty;

            try {
                const calls = await run();

                expect(calls.posted).toEqual([]);
                expect(calls.warnings).toEqual([expect.stringMatching(/^No merge comment: /)])
            } finally {
                process.env.GITHUB_WORKSPACE = process.cwd();
                fs.rmSync(empty, {force: true, recursive: true})
            }

            expect(raw).toMatch(/id: fetch\n(?: +#.*\n)* +continue-on-error: true\n/)
        });

        test('a fetch that failed after writing both modules warns and posts nothing: the step\'s outcome decides, not the files', async () => {
            expect(raw).toMatch(/- name: Fetch the comment modules\n {8}id: fetch\n/);
            expect(raw).toContain('FETCH_OUTCOME: ${{ steps.fetch.outcome }}');

            process.env.FETCH_OUTCOME = 'failure';

            try {
                const calls = await run();

                expect(calls.queries).toEqual([]);
                expect(calls.posted).toEqual([]);
                expect(calls.warnings).toEqual(['No merge comment: the module fetch ended failure'])
            } finally {
                process.env.FETCH_OUTCOME = 'success'
            }
        });

        test('the folder read follows the opt-out read; a missing folder and a failed read still allow the comment', async () => {
            for (const status of [200, 404, 500]) {
                const result = await run({folderStatus: status});
                expect(result.contents).toEqual(['neomjs/pages@main:badges/optout.json', 'neomjs/pages@main:badges/outside-dev-4242']);
                expect(result.posted).toHaveLength(1);
                expect(result.posted[0].body).toBe(comment(0, {folderWritten: status === 200}));
                expect(result.warnings).toHaveLength(status === 500 ? 1 : 0)
            }
        });

        test('a refused folder name warns and still posts standing without a badge or a folder request', async () => {
            const calls = await run({author: {login: '-outside'}});
            expect(calls.contents).toEqual(['neomjs/pages@main:badges/optout.json']);
            expect(calls.posted).toHaveLength(1);
            expect(calls.posted[0].body).toContain('**Standing:** Contributor (1 merged).');
            expect(calls.posted[0].body).not.toContain('badge');
            expect(calls.warnings).toHaveLength(1)
        });

        test('a listed account, an unreadable opt-out list and disabled badges all skip the folder read', async () => {
            const [listed, missing, garbled] = [await run({optOutText: '[4242]'}), await run({optOutText: null}), await run({optOutText: '["4242"]'})];
            expect(listed.contents).toEqual(['neomjs/pages@main:badges/optout.json']);
            expect(listed.posted[0].body).toBe(comment(0, {optOut: [4242]}));
            expect(listed.posted[0].body).not.toContain('badge');
            expect(listed.warnings).toEqual([]);

            for (const unreadable of [missing, garbled]) {
                expect(unreadable.contents).toEqual(['neomjs/pages@main:badges/optout.json']);
                expect(unreadable.posted[0].body).toBe(comment(0, {optOut: null}));
                expect(unreadable.warnings).toEqual(['No badge in the merge comment: the opt-out list of neomjs/pages is unreadable.'])
            }

            const off = await switchedOff(() => run());

            expect(off.contents).toEqual([]);
            expect(off.posted[0].body).toBe(comment(0, {badgesSince: null}));
            expect(off.warnings).toEqual([])
        });

        test('a dispatch renders into the job summary and posts only with post', async () => {
            const dryRun = await run({eventName: 'workflow_dispatch', inputs: {pr: '20999', post: 'false'}});

            expect(dryRun.posted).toEqual([]);
            expect(dryRun.summary).toEqual([comment(0)]);

            const posted = await run({eventName: 'workflow_dispatch', inputs: {pr: '20999', post: 'true'}});

            expect(posted.posted).toHaveLength(1)
        });

        test('422 Search fallback resolves mergedBefore=0 and mergedBefore=1 strictly before mergedAt, and fallback failure warns without posting', async () => {
            const
                mergedAt = '2026-11-14T10:00:00Z',
                author   = {id: 990001, login: 'Beehtrix', mergedAt, number: 22972},
                error422 = Object.assign(new Error('Validation Failed: The listed users cannot be searched.'), {status: 422});

            const firstMerge = await run({
                author,
                listForOrg       : async () => [{name: 'neo', private: false}],
                listForRepo      : async () => [{number: 22972, pull_request: {merged_at: mergedAt}}],
                searchAuthorError: error422
            });

            expect(firstMerge.warnings).toEqual([]);
            expect(firstMerge.info).toContain('Beehtrix had 0 merged before #22972.');
            expect(firstMerge.posted).toHaveLength(1);
            expect(firstMerge.posted[0].body).toBe(comment(0, {pullRequest: pullRequest(author)}));

            const secondMerge = await run({
                author,
                listForOrg : async () => [{name: 'neo', private: false}, {name: 'pages', private: false}],
                listForRepo: async ({repo}) => repo === 'neo'
                    ? [{number: 22970, pull_request: {merged_at: '2026-11-10T10:00:00Z'}}, {number: 22972, pull_request: {merged_at: mergedAt}}]
                    : [],
                searchAuthorError: error422
            });

            expect(secondMerge.warnings).toEqual([]);
            expect(secondMerge.info).toContain('Beehtrix had 1 merged before #22972.');
            expect(secondMerge.posted).toHaveLength(1);
            expect(secondMerge.posted[0].body).toBe(comment(1, {pullRequest: pullRequest(author)}));

            const failedFallback = await run({
                author,
                listForOrg       : async () => { throw Object.assign(new Error('org list unavailable'), {status: 503}) },
                searchAuthorError: error422
            });

            expect(failedFallback.posted).toEqual([]);
            expect(failedFallback.warnings).toEqual(['No merge comment: org list unavailable'])
        });

        test('post-cutover merges hand over the merge page URL in neo and sibling repos, and omit it in .github', async () => {
            const postCutover = {mergedAt: '2026-12-14T00:00:00Z'};

            const [neoRun, instRun, dotGitHubRun] = await Promise.all([
                run({author: postCutover, repo: 'neo'}),
                run({author: postCutover, paths: FLEET, repo: 'neo-agent-institution'}),
                run({author: postCutover, paths: DOCS, repo: '.github'})
            ]);

            expect(neoRun.warnings).toEqual([]);
            expect(neoRun.posted[0].body).toContain(
                "**This merge's page** is written by the next scheduled badge run; from then on it is at https://neomjs.com/badges/outside-dev-4242/neo-20999/."
            );

            expect(instRun.warnings).toEqual([]);
            expect(instRun.posted[0].body).toContain(
                "**This merge's page** is written by the next scheduled badge run; from then on it is at https://neomjs.com/badges/outside-dev-4242/neo-agent-institution-20999/."
            );

            expect(dotGitHubRun.warnings).toEqual([]);
            expect(dotGitHubRun.posted).toHaveLength(1);
            expect(dotGitHubRun.posted[0].body).not.toContain("This merge's page");
            expect(dotGitHubRun.posted[0].body).toContain('**Standing:** Contributor (1 merged).')
        });
    });
});
