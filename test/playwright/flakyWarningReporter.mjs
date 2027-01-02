import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const ansiPattern = /\u001B\[[0-?]*[ -/]*[@-~]/g;

/**
 * @summary Escapes untrusted test text before emitting a GitHub Actions workflow command value.
 * @param {String} value
 * @returns {String}
 */
export function escapeCommandData(value) {
    return String(value)
        .replaceAll('%', '%25')
        .replaceAll('\r', '%0D')
        .replaceAll('\n', '%0A')
}

/**
 * @summary Escapes untrusted text for a GitHub Actions workflow command property (`file`, `title`).
 * @param {String} value
 * @returns {String}
 */
export function escapeCommandProperty(value) {
    return escapeCommandData(value)
        .replaceAll(':', '%3A')
        .replaceAll(',', '%2C')
}

/**
 * @summary Resolves an absolute spec file path into a repo-relative POSIX path for GitHub annotations.
 * @param {String} file
 * @param {String} rootDir
 * @returns {String}
 */
export function relativeSpecFile(file, rootDir) {
    if (!file) {
        return ''
    }

    const resolveReal = target => {
        try {
            return fs.realpathSync(target)
        } catch {
            return target
        }
    };

    const relative = path.isAbsolute(file)
        ? path.relative(resolveReal(rootDir), resolveReal(file))
        : file;

    return relative.replaceAll('\\', '/')
}

/**
 * @summary Extracts a single-line ANSI-free summary of the first attempt's failure message.
 * @param {Object} test Playwright `TestCase`
 * @returns {String}
 */
export function extractFirstFailure(test) {
    const firstResult = test?.results?.[0],
          rawError    = firstResult?.error?.message || firstResult?.errors?.[0]?.message || firstResult?.status || '';

    const firstLine = String(rawError)
        .replace(ansiPattern, '')
        .split(/\r?\n/)
        .map(line => line.trim())
        .find(Boolean) || '';

    return firstLine.length > 180 ? `${firstLine.slice(0, 177)}...` : firstLine
}

/**
 * @summary Extracts the human-readable suite + test title from a Playwright `TestCase`.
 * @param {Object} test Playwright `TestCase`
 * @returns {String}
 */
export function formatTestTitle(test) {
    const parts = typeof test?.titlePath === 'function' ? test.titlePath() : [test?.title];

    // Playwright's titlePath() starts with [rootTitle(''), projectName, filePath, ...describes, testTitle].
    const trimmed = parts.length >= 4 && parts[0] === '' ? parts.slice(3) : parts.filter(Boolean);

    return trimmed.join(' › ') || String(test?.title || 'unnamed test')
}

/**
 * @summary Renders one GitHub Actions warning annotation line for a test that passed only on retry.
 * @param {Object} entry
 * @param {String} entry.file
 * @param {String} [entry.firstError='']
 * @param {Number} entry.line
 * @param {Number} entry.retries
 * @param {String} entry.title
 * @returns {String}
 */
export function formatFlakyWarning({file, firstError = '', line, retries, title}) {
    const safeFile  = escapeCommandProperty(file),
          safeTitle = escapeCommandProperty('Flaky test passed on retry'),
          lineNo    = Number.isInteger(line) && line > 0 ? line : 1,
          detail    = firstError ? ` — first attempt: ${firstError}` : '',
          message   = `${title} (${file}:${lineNo}) failed on attempt 1 and passed on retry ${retries}${detail}`;

    return `::warning file=${safeFile},line=${lineNo},title=${safeTitle}::${escapeCommandData(message)}`
}

/**
 * @summary Renders a Markdown summary section for `$GITHUB_STEP_SUMMARY` naming every retried flaky test.
 * @param {Object[]} entries
 * @param {Object}   [options]
 * @param {String}   [options.suiteLabel='']
 * @returns {String}
 */
export function formatFlakySummary(entries, {suiteLabel = ''} = {}) {
    if (!entries.length) {
        return ''
    }

    const
        heading = suiteLabel ? `### Flaky tests passed on retry (${suiteLabel})` : '### Flaky tests passed on retry',
        lines   = [
            '',
            heading,
            '',
            '| Test | File | Retry | First failure |',
            '|---|---|---|---|'
        ],
        cell    = value => String(value)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('|', '&#124;')
            .replaceAll('\r', ' ')
            .replaceAll('\n', ' ');

    for (const entry of entries) {
        const location = entry.line ? `${entry.file}:${entry.line}` : entry.file;
        lines.push(`| ${cell(entry.title)} | \`${cell(location)}\` | ${entry.retries} | ${cell(entry.firstError || 'failed')} |`)
    }

    return `${lines.join('\n')}\n`
}

/**
 * @summary Playwright reporter that surfaces flaky retries as GitHub Actions PR warnings and step summary rows.
 *
 * A test that fails on attempt 0 and passes on retry (`test.outcome() === 'flaky'`) leaves the run green
 * while still emitting an inline `::warning` annotation and a `$GITHUB_STEP_SUMMARY` table entry so flaky
 * specs remain visible and countable rather than disappearing behind silent retries. Tests that pass cleanly
 * on attempt 0 emit nothing; tests that fail every attempt leave the run red without a flaky warning.
 */
export default class FlakyWarningReporter {
    /**
     * @param {Object}   [options]
     * @param {String}   [options.rootDir]     Repository root used to format relative annotation paths.
     * @param {String}   [options.suiteLabel]  Optional suite label appended to the summary heading.
     * @param {String}   [options.summaryFile] Override for `$GITHUB_STEP_SUMMARY` (primarily for unit tests).
     * @param {Function} [options.writeLine]   Line sink for `::warning` output (defaults to `console.log`).
     */
    constructor(options = {}) {
        const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

        this.rootDir     = options.rootDir || defaultRoot;
        this.suiteLabel  = options.suiteLabel || '';
        this.summaryFile = options.summaryFile !== undefined ? options.summaryFile : (process.env.GITHUB_STEP_SUMMARY || '');
        this.writeLine   = options.writeLine || (line => console.log(line));
        this.flaky       = new Map()
    }

    /**
     * @summary Records a test once it has failed on an earlier attempt and passed on retry.
     * @param {Object} test   Playwright `TestCase`
     * @param {Object} result Playwright `TestResult`
     * @returns {void}
     */
    onTestEnd(test, result) {
        if (!result || result.retry < 1) {
            return
        }

        if (typeof test?.outcome !== 'function' || test.outcome() !== 'flaky') {
            return
        }

        const key = test.id || `${test.location?.file}:${test.location?.line}:${formatTestTitle(test)}`;

        this.flaky.set(key, {
            file      : relativeSpecFile(test.location?.file || '', this.rootDir),
            firstError: extractFirstFailure(test),
            line      : Number(test.location?.line) || 1,
            retries   : result.retry,
            title     : formatTestTitle(test)
        })
    }

    /**
     * @summary Emits PR warning annotations and appends the step-summary table for any retried flaky tests.
     * @returns {void}
     */
    onEnd() {
        if (this.flaky.size === 0) {
            return
        }

        const entries = [...this.flaky.values()];

        for (const entry of entries) {
            this.writeLine(formatFlakyWarning(entry))
        }

        if (this.summaryFile) {
            fs.appendFileSync(this.summaryFile, formatFlakySummary(entries, {suiteLabel: this.suiteLabel}), 'utf8')
        }
    }
}
