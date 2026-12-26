import matter from 'gray-matter';
import semver from 'semver';

/**
 * @module buildScripts.release.releaseNoteFrontmatter
 * @summary Stamps an authored release note with the frontmatter the Portal's release index dates it by, and splits
 * a note into the title and body its GitHub Release receives.
 *
 * Archived notes carry their GitHub Release's metadata as frontmatter, and `buildScripts/docs/index/release.mjs`
 * dates each release by its `publishedAt`. A note is authored without it in `.github/RELEASE_NOTES`, and nothing
 * re-materializes it from GitHub before the release. So `publish.mjs` stamps the note before `prepare.mjs` rebuilds
 * that index, and later hands GitHub the note without the block.
 */

/**
 * @summary The note's title and its body without frontmatter or title.
 *
 * gray-matter ends the frontmatter at a delimiter on its own line, so a title that contains `---` stays the title.
 * @param {String} content A release note, stamped or not
 * @returns {{body: String, title: String|null}}
 */
export function getReleaseNoteParts(content) {
    const
        body  = matter(content).content,
        title = body.match(/^#\s+(.+)$/m)?.[1].trim() || null;

    return {
        body: title ? body.replace(/^#\s+.+$/m, '').trim() : body,
        title
    }
}

/**
 * @summary Builds the GitHub release text. Before the squash exists, a full-width SHA reserves its exact space.
 * @param {String} body             The body from getReleaseNoteParts.
 * @param {Object} options          Commit link details.
 * @param {String} options.repo     GitHub owner and repository.
 * @param {String} [options.commit] The squash commit on main.
 * @returns {String}
 */
export function getReleaseBody(body, {commit = '0'.repeat(40), repo}) {
    return `${body}\n\nAll changes delivered in 1 atomic commit: [${commit.slice(0, 7)}](https://github.com/${repo}/commit/${commit})\n`
}

/**
 * @summary Reports how far the complete release text exceeds GitHub's character limit.
 * @param {String} body The result of getReleaseBody.
 * @returns {String[]}
 */
export function getReleaseLengthProblems(body) {
    const {length} = body,
          limit    = 125_000;

    return length > limit ? [`GitHub release body is ${length} characters (limit ${limit}, over by ${length - limit}).`] : []
}

/**
 * @summary Returns the note with its release frontmatter prepended, or unchanged when it already has frontmatter.
 *
 * Leaving an existing block alone keeps a re-run of the release from moving the date. The `name` is the title
 * {@link getReleaseNoteParts} gives the GitHub Release.
 * @param {String} content The authored note
 * @param {Object} release
 * @param {Date}   release.publishedAt
 * @param {String} release.version The version `gh release create` tags, e.g. `13.2.0`
 * @returns {String}
 */
export function stampReleaseNote(content, {publishedAt, version}) {
    if (matter.test(content)) {
        return content
    }

    return matter.stringify(content, {
        tagName     : version,
        name        : getReleaseNoteParts(content).title || `v${version}`,
        publishedAt : publishedAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        isPrerelease: semver.prerelease(version) !== null,
        isDraft     : false
    })
}

/**
 * @summary Records the source paths that share this note's published date in the generated SEO catalog.
 * @param {String} content The stamped release note
 * @param {String[]} paths Repository-relative source paths included in the cut
 * @returns {String}
 */
export function stampReleaseSeoSources(content, paths) {
    const note = matter(content);

    return matter.stringify(note.content, {...note.data, seoSourcePaths: [...new Set(paths)].sort()})
}

/**
 * @summary Reads the cut date and its source paths from a release note's SEO stamp.
 * @param {String} content
 * @returns {{date: String, paths: String[]}|null}
 */
export function readReleaseSeoStamp(content) {
    try {
        const {publishedAt, seoSourcePaths} = matter(content).data,
              date                          = Date.parse(publishedAt);

        if (Number.isNaN(date) || !Array.isArray(seoSourcePaths) || !seoSourcePaths.length ||
            seoSourcePaths.some(file => typeof file !== 'string' || !file)) return null;

        return {date: new Date(date).toISOString().slice(0, 10), paths: [...new Set(seoSourcePaths)].sort()}
    } catch {
        return null
    }
}

/**
 * @summary Verifies that outside contributors linked by `@handle` have a bare `@handle` mention, and that team members linked by name do not.
 *
 * GitHub's Release Contributors widget (`mentions_count`) only extracts bare `@username` mentions from the
 * release body and ignores Markdown links. Contributors are linked as `[@username](https://github.com/username)`
 * and need a bare `@handle`; team members are linked by name as `[Name](https://github.com/username)` and must
 * not have a bare `@handle` or GitHub lists them among the contributors.
 * @param {String} content Authored or stamped release note markdown
 * @returns {String[]} Actionable problems; empty when every mention follows the convention
 */
export function getReleaseMentionProblems(content) {
    const
        body       = matter(content).content,
        // Strip fenced code blocks and inline code spans so code examples never trigger or satisfy mentions
        withoutCode = body
            .replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, '$1')
            .replace(/(`+)(?:(?!\1)[^\n])*\1/g, ''),
        linkedHandles = new Map(),
        namedHandles  = new Map(),
        linkPattern   = /\[([^\]]+)\]\(https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/?\)/gi;

    for (const match of withoutCode.matchAll(linkPattern)) {
        const
            [, label, urlHandle] = match,
            lower                = urlHandle.toLowerCase();

        if (label.toLowerCase() === `@${lower}`) {
            if (!linkedHandles.has(lower)) {
                linkedHandles.set(lower, label.slice(1))
            }
            namedHandles.delete(lower)
        } else if (!linkedHandles.has(lower) && !namedHandles.has(lower)) {
            namedHandles.set(lower, urlHandle)
        }
    }

    if (!linkedHandles.size && !namedHandles.size) return [];

    // Strip Markdown links and bare URLs so only true bare @mentions remain
    const
        proseOnly   = withoutCode.replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/https?:\/\/\S+/g, ''),
        bareHandles = new Set(),
        barePattern = /(?:^|[^A-Za-z0-9_./\[-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?![A-Za-z0-9_-])/g;

    for (const match of proseOnly.matchAll(barePattern)) {
        bareHandles.add(match[1].toLowerCase())
    }

    const
        problems = [],
        missing  = [...linkedHandles.entries()]
            .filter(([lower]) => !bareHandles.has(lower))
            .map(([, handle]) => `@${handle}`)
            .sort((a, b) => a.localeCompare(b, undefined, {sensitivity: 'base'})),
        teamBare = [...namedHandles.entries()]
            .filter(([lower]) => bareHandles.has(lower))
            .map(([, handle]) => `@${handle}`)
            .sort((a, b) => a.localeCompare(b, undefined, {sensitivity: 'base'}));

    if (missing.length) {
        problems.push(`Linked GitHub profile(s) lack a bare @handle mention (GitHub Release Contributors ignores [@handle](url) links): ${missing.join(', ')}`)
    }

    if (teamBare.length) {
        problems.push(`Linked by name, so one of the team, but their bare @handle puts them among the contributors on GitHub: ${teamBare.join(', ')}`)
    }

    return problems
}
