import {test, expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import matter         from 'gray-matter';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';
import {
    getReleaseBody,
    getReleaseLengthProblems,
    getReleaseMentionProblems,
    getReleaseNoteParts,
    stampReleaseNote
} from '../../../../../buildScripts/release/releaseNoteFrontmatter.mjs';
import {getCommittedReleaseBookProblems, getReleaseBookProblems} from '../../../../../buildScripts/release/releaseBook.mjs';

/**
 * @summary Pins the frontmatter `publish.mjs` stamps into an authored release note: the fields the release
 * index dates a release by, in the shape the archived notes carry, and the title and body GitHub receives.
 */

const
    note        = '# Neo.mjs v13.2.0 Release Notes\n\nThe body.\n',
    publishedAt = new Date('2026-10-05T12:40:00.123Z');

test.describe('stampReleaseNote (#19409)', () => {
    test('prepends the GitHub Release frontmatter and keeps the note itself', () => {
        const {content, data} = matter(stampReleaseNote(note, {publishedAt, version: '13.2.0'}));

        expect(data).toEqual({
            tagName     : '13.2.0',
            name        : 'Neo.mjs v13.2.0 Release Notes',
            publishedAt : '2026-10-05T12:40:00Z',
            isPrerelease: false,
            isDraft     : false
        });
        expect(content).toBe(note)
    });

    // The frontmatter of an archived note (v13.1.0, as the corpus holds it): the shape a stamp must produce.
    test('carries the keys an archived note carries', () => {
        const archived = matter([
            '---',
            'tagName: 13.1.0',
            'name: Neo.mjs v13.1.0 Release Notes',
            "publishedAt: '2026-07-03T21:40:28Z'",
            'isPrerelease: false',
            'isDraft: false',
            '---',
            '# Neo.mjs v13.1.0 Release Notes'
        ].join('\n')).data;

        expect(Object.keys(matter(stampReleaseNote(note, {publishedAt, version: '13.2.0'})).data)).toEqual(Object.keys(archived))
    });

    test('marks a SemVer prerelease as one, and build metadata as none', () => {
        const isPrerelease = version => matter(stampReleaseNote(note, {publishedAt, version})).data.isPrerelease;

        expect([isPrerelease('13.2.0-beta.1'), isPrerelease('13.2.0+build-1'), isPrerelease('13.2.0')]).toEqual([true, false, false])
    });

    test('returns a note that already has frontmatter unchanged, so a re-run keeps its date', () => {
        const stamped = stampReleaseNote(note, {publishedAt, version: '13.2.0'});

        expect(stampReleaseNote(stamped, {publishedAt: new Date('2027-01-01T00:00:00Z'), version: '13.2.0'})).toBe(stamped)
    });

    test('hands the GitHub Release the authored title and body, without the stamp', () => {
        expect(getReleaseNoteParts(stampReleaseNote(note, {publishedAt, version: '13.2.0'}))).toEqual({
            body : 'The body.',
            title: 'Neo.mjs v13.2.0 Release Notes'
        })
    });

    test('keeps a title that contains --- as the title, and the stamp out of the body', () => {
        const stamped = stampReleaseNote('# Release --- maintenance\n\nThe body.\n', {publishedAt, version: '13.2.1'});

        expect(matter(stamped).data.name).toBe('Release --- maintenance');
        expect(getReleaseNoteParts(stamped)).toEqual({body: 'The body.', title: 'Release --- maintenance'})
    });

    test('preserves a marked gallery-book linked cover and standalone destination through release publishing (#23174)', () => {
        const cover       = 'https://raw.githubusercontent.com/neomjs/neo/dev/resources/gallery-books/preview-01/images/cover.jpg',
              destination = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01',
              illustrated = [
                  '# Neo.mjs v14.2.0 Release Notes',
                  '',
                  '<!-- neo-gallery-book: preview-01 -->',
                  '',
                  `[![Theme studies](${cover})](${destination})`,
                  '',
                  `[Open the illustrated release](${destination})`,
                  ''
              ].join('\n'),
              stamped     = stampReleaseNote(illustrated, {publishedAt, version: '14.2.0'}),
              {body, title} = getReleaseNoteParts(stamped);

        expect(title).toBe('Neo.mjs v14.2.0 Release Notes');
        expect(matter(stamped).content).toBe(illustrated);
        expect(body).toContain('<!-- neo-gallery-book: preview-01 -->');
        expect(body).toContain(`[![Theme studies](${cover})](${destination})`);
        expect(body).toContain(`[Open the illustrated release](${destination})`)
    })
});

test.describe('release book admission (#23638)', () => {
    test('validates versioned books and refuses misleading or unavailable content', () => {
        const root     = fs.mkdtempSync(path.join(os.tmpdir(), 'release-book-test-')),
              git      = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim(),
              editions = [
                  ['14.2.0', 'engine-14-2'],
                  ['14.2.1', 'engine-14-2-1'],
                  ['14.2.0-1', 'engine-14-2-pre-1'],
                  ['14.2.0-rc.1', 'engine-14-2-pre-rc-1'],
                  ['14.2.0-rc-1', 'engine-14-2-variant-72632d31']
              ];
        try {
            git('init');
            for (const [version, slug] of editions) {
                const dir = path.join(root, 'resources/gallery-books', slug);
                fs.mkdirSync(path.join(dir, 'images'), {recursive: true});
                fs.writeFileSync(path.join(dir, 'images/cover.jpg'), `cover for ${version}`);
                fs.writeFileSync(path.join(dir, 'images/page.jpg'), `page for ${version}`);
                fs.writeFileSync(path.join(dir, 'edition.json'), JSON.stringify({
                    id   : slug, releaseVersion: version, cover: {image: 'images/cover.jpg'},
                    pages: [{id: 'page', image: 'images/page.jpg'}]
                }))
            }
            git('add', 'resources');
            git('-c', 'user.name=Release Test', '-c', 'user.email=release-test@example.invalid', 'commit', '-m', 'fixture');
            const sha     = git('rev-parse', 'HEAD'),
                  noteFor = slug => `<!-- neo-gallery-book: ${slug} -->\n\n[![Cover](https://raw.githubusercontent.com/neomjs/neo/${sha}/resources/gallery-books/${slug}/images/cover.jpg)](https://neomjs.com/examples/component/galleryBook/index.html?edition=${slug})`,
                  check   = (note, version = '14.2.0') => getReleaseBookProblems(note, version, root, root),
                  note    = noteFor('engine-14-2');

            for (const [version, slug] of editions) expect(check(noteFor(slug), version)).toEqual([]);
            expect(check('# Old release', '14.1.9')).toEqual([]);
            expect(check(note.replace('<!-- neo-gallery-book: engine-14-2 -->', ''))).not.toEqual([]);
            expect(check('\`\`\`md\n' + note + '\n\`\`\`')).not.toEqual([]);
            expect(check(note.replace('edition=engine-14-2)', 'edition=working-light)'))).not.toEqual([]);
            expect(check(note.replace(sha, '0123456789012345678901234567890123456789'))).not.toEqual([]);
            expect(check(note, '14.2.1')).not.toEqual([]);
            expect(check(noteFor('engine-14-2-1'), '14.2.0-1')).not.toEqual([]);

            const dir = path.join(root, 'resources/gallery-books/engine-14-2');
            fs.writeFileSync(path.join(dir, 'images/cover.jpg'), 'changed cover');
            expect(check(note).join(' ')).toContain('cover does not match the pinned Git object');
            expect(getCommittedReleaseBookProblems(note, '14.2.0', sha, root)).toEqual([]);
            expect(getCommittedReleaseBookProblems(note.replace(sha, '0123456789012345678901234567890123456789'), '14.2.0', sha, root).join(' ')).toContain('fetch the pinned commit');
            fs.writeFileSync(path.join(dir, 'edition.json'), JSON.stringify({id: 'wrong', releaseVersion: '14.2.0', pages: [null]}));
            expect(check(note)).not.toEqual([]);
            fs.rmSync(path.join(dir, 'edition.json'));
            expect(check(note)).not.toEqual([])
        } finally {
            fs.rmSync(root, {recursive: true, force: true})
        }
    })
});

test('GitHub release length includes the commit line but excludes frontmatter and title (#25020)', () => {
    const repo    = 'neomjs/neo',
          commit  = 'abcd1234'.repeat(5),
          suffix  = `\n\nAll changes delivered in 1 atomic commit: [abcd123](https://github.com/neomjs/neo/commit/${commit})\n`,
          content = '🚀'.padEnd(125_000 - suffix.length, 'x'),
          stamped = stampReleaseNote(`# Release\n\n${content}\n`, {publishedAt, version: '14.3.0'}),
          {body}  = getReleaseNoteParts(stamped),
          preview = getReleaseBody(body, {repo}),
          over    = getReleaseBody(body + 'x', {repo});

    expect(getReleaseBody(body, {commit, repo})).toBe(content + suffix);
    expect(preview).toHaveLength(125_000);
    expect(getReleaseLengthProblems(preview)).toEqual([]);
    expect(over).toHaveLength(125_001);
    expect(getReleaseLengthProblems(over)).toEqual(['GitHub release body is 125001 characters (limit 125000, over by 1).'])
});

test.describe('release contributor mentions (#23828)', () => {
    test('flags linked GitHub profiles lacking a bare @handle mention and passes when covered', () => {
        const linkedOnly = [
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '- [@Alice-Dev](https://github.com/Alice-Dev) fixed a bug.',
            '- [@Bob](https://github.com/Bob/) added a demo.',
            '- **@Carol** also landed a fix.'
        ].join('\n');

        expect(getReleaseMentionProblems(linkedOnly)).toEqual([
            'Linked GitHub profile(s) lack a bare @handle mention (GitHub Release Contributors ignores [@handle](url) links): @Alice-Dev, @Bob'
        ]);

        const covered = [
            linkedOnly,
            '',
            '## Full changelog',
            '<details>',
            '- [Fix](https://github.com/neomjs/neo/pull/1) @alice-dev',
            '- [Demo](https://github.com/neomjs/neo/pull/2) (@Bob)',
            '</details>'
        ].join('\n');

        expect(getReleaseMentionProblems(covered)).toEqual([])
    });

    test('ignores code blocks, inline code, emails, package specs, and notes without profile links', () => {
        expect(getReleaseMentionProblems('# Neo.mjs v14.3.0 Release Notes\n\nNo profile links.\n')).toEqual([]);

        const withCodeAndUrls = [
            '---',
            'tagName: 14.3.0',
            '---',
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '```md',
            '- [@CodeOnly](https://github.com/CodeOnly)',
            '```',
            'Inline `[@InlineOnly](https://github.com/InlineOnly)` and `neo.mjs@14.3.0`.',
            '',
            '- [@Dan](https://github.com/Dan) shipped a fix.',
            'Email dan@Dan.invalid and URL https://example.com/@Dan do not count as bare mentions.'
        ].join('\n');

        expect(getReleaseMentionProblems(withCodeAndUrls)).toEqual([
            'Linked GitHub profile(s) lack a bare @handle mention (GitHub Release Contributors ignores [@handle](url) links): @Dan'
        ]);

        const codeFakeBare = [
            '# Neo.mjs v14.3.0 Release Notes',
            '- [@Eve](https://github.com/Eve) shipped a fix.',
            'Inline `@Eve` and fenced:',
            '```',
            '@Eve',
            '```'
        ].join('\n');

        expect(getReleaseMentionProblems(codeFakeBare)).toEqual([
            'Linked GitHub profile(s) lack a bare @handle mention (GitHub Release Contributors ignores [@handle](url) links): @Eve'
        ])
    });

    test('flags team members linked by name who also have a bare @handle mention (#25040)', () => {
        const teamBare = [
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '- [Ada](https://github.com/neo-opus-ada) landed a fix.',
            '',
            '## Full changelog',
            '- [Fix](https://github.com/neomjs/neo/pull/1) @Neo-Opus-Ada'
        ].join('\n');

        expect(getReleaseMentionProblems(teamBare)).toEqual([
            'Linked by name, so one of the team, but their bare @handle puts them among the contributors on GitHub: @neo-opus-ada'
        ]);

        const teamClean = [
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '- [Ada](https://github.com/neo-opus-ada) landed a fix.'
        ].join('\n');

        expect(getReleaseMentionProblems(teamClean)).toEqual([]);

        const contributorBoth = [
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '- [Alice](https://github.com/Alice-Dev) and [@Alice-Dev](https://github.com/Alice-Dev) shipped a fix.',
            '',
            '- [Fix](https://github.com/neomjs/neo/pull/2) @alice-dev'
        ].join('\n');

        expect(getReleaseMentionProblems(contributorBoth)).toEqual([])
    })
});
