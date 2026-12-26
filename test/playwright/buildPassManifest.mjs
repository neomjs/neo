#!/usr/bin/env node
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path                                                              from 'node:path';
import isEntryModule                                                     from '../../buildScripts/util/isEntryModule.mjs';

/**
 * @module test/playwright/buildPassManifest
 * @summary Distills passed test surfaces from Playwright JSON reports into a compact execution-bound
 * pass-manifest JSON artifact for green CI runs.
 */

const UNIT_MARKER = 'test/playwright/unit/';

/**
 * @summary Checks whether a value is a positive safe integer.
 * @param {Number} value
 * @returns {Boolean}
 */
function isPositiveInt(value) {
    return Number.isSafeInteger(value) && value > 0
}

/**
 * @summary Normalizes a Playwright report file path relative to the repository's unit-spec root.
 * @param {String} file
 * @returns {String}
 */
function specPath(file) {
    const normalized = String(file || '').replaceAll('\\', '/');

    if (!normalized) return '';
    if (normalized.includes(UNIT_MARKER)) return normalized.slice(normalized.indexOf(UNIT_MARKER));
    if (normalized.startsWith('/')) return normalized;
    return `${UNIT_MARKER}${normalized}`
}

/**
 * @summary Walks one parsed Playwright JSON report and adds passed non-skipped test surfaces.
 * @param {Object}      report
 * @param {Set<String>} passes
 */
function collectReportPasses(report, passes) {
    if (!report || !Array.isArray(report.suites)) {
        throw new Error('Expected a Playwright JSON report with a suites array')
    }

    const walk = (suite, parents = [], isFile = false) => {
        // File suites contribute a path, not a title; nested describes contribute their titles.
        const titles = isFile ? [] : [...parents, suite.title];

        for (const spec of suite.specs || []) {
            for (const test of spec.tests || []) {
                const statuses = (test.results || []).map(result => result.status),
                      expected = test.expectedStatus || 'passed',
                      passed   = expected !== 'skipped' && test.status === 'expected' && statuses.includes('passed');

                if (!passed) continue;

                const file      = specPath(spec.file || suite.file),
                      titlePath = [...titles, spec.title].map(part => String(part || '').trim()).filter(Boolean);

                if (file && titlePath.length > 0) {
                    passes.add([file, ...titlePath].join(' › '))
                }
            }
        }

        for (const child of suite.suites || []) {
            walk(child, titles)
        }
    };

    for (const suite of report.suites) {
        walk(suite, [], true)
    }
}

/**
 * @summary Extracts sorted, deduplicated `<spec path> › <title path>` strings for passed tests.
 * @param {Object[]} reports
 * @returns {String[]}
 */
export function collectPassedSurfaces(reports) {
    if (!Array.isArray(reports) || reports.length === 0) {
        throw new Error('Expected at least one Playwright JSON report')
    }

    const passes = new Set();

    for (const report of reports) {
        collectReportPasses(report, passes)
    }

    return [...passes].sort()
}

/**
 * @summary Builds an execution-bound pass-manifest v1 payload from parsed Playwright reports.
 * @param {Object}   options
 * @param {Number}   options.runId
 * @param {Number}   options.jobId
 * @param {Number}   options.runAttempt
 * @param {String}   [options.jobName='unit']
 * @param {Object[]} options.reports
 * @returns {Object}
 */
export function buildPassManifest({runId, jobId, runAttempt, jobName = 'unit', reports}) {
    const parsedRunId      = Number(runId),
          parsedJobId      = Number(jobId),
          parsedRunAttempt = Number(runAttempt),
          trimmedJobName   = typeof jobName === 'string' ? jobName.trim() : '';

    if (!isPositiveInt(parsedRunId)) {
        throw new RangeError(`buildPassManifest: runId must be a positive integer, got ${runId}`)
    }
    if (!isPositiveInt(parsedJobId)) {
        throw new RangeError(`buildPassManifest: jobId must be a positive integer, got ${jobId}`)
    }
    if (!isPositiveInt(parsedRunAttempt)) {
        throw new RangeError(`buildPassManifest: runAttempt must be a positive integer, got ${runAttempt}`)
    }
    if (!trimmedJobName) {
        throw new TypeError('buildPassManifest: jobName must be a non-empty string')
    }

    return {
        version   : 1,
        runId     : parsedRunId,
        jobId     : parsedJobId,
        runAttempt: parsedRunAttempt,
        jobName   : trimmedJobName,
        surfaces  : collectPassedSurfaces(reports)
    }
}

/**
 * @summary Discovers `results.json` report files in deterministic order beneath a family directory.
 * @param {String} rootDir
 * @returns {String[]}
 */
export function findResultFiles(rootDir) {
    if (!existsSync(rootDir)) return [];

    return readdirSync(rootDir, {withFileTypes: true})
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
        .map(name => path.join(rootDir, name, 'results.json'))
        .filter(filePath => existsSync(filePath))
}

/**
 * @summary Parses CLI flags (`--run-id`, `--job-id`, `--run-attempt`, `--job-name`, `--root`, `--report`, `--out`).
 * @param {String[]} argv
 * @returns {Object}
 */
function parseArgs(argv) {
    const opts = {reports: [], jobName: 'unit'};

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];

        switch (arg) {
            case '--run-id':
                opts.runId = argv[++i];
                break;
            case '--job-id':
                opts.jobId = argv[++i];
                break;
            case '--run-attempt':
                opts.runAttempt = argv[++i];
                break;
            case '--job-name':
                opts.jobName = argv[++i];
                break;
            case '--root':
                opts.root = argv[++i];
                break;
            case '--report':
                opts.reports.push(argv[++i]);
                break;
            case '--out':
                opts.out = argv[++i];
                break;
            default:
                throw new Error(`Unknown argument: ${arg}`)
        }
    }

    return opts
}

if (isEntryModule(import.meta.url)) {
    const opts        = parseArgs(process.argv.slice(2)),
          reportPaths = opts.root ? [...opts.reports, ...findResultFiles(opts.root)] : opts.reports;

    if (reportPaths.length === 0) {
        throw new Error('No Playwright results.json files found to build pass manifest')
    }
    if (!opts.out) {
        throw new Error('Missing required --out path')
    }

    const reports  = reportPaths.map(filePath => JSON.parse(readFileSync(filePath, 'utf8'))),
          manifest = buildPassManifest({
              runId     : opts.runId,
              jobId     : opts.jobId,
              runAttempt: opts.runAttempt,
              jobName   : opts.jobName,
              reports
          }),
          outDir   = path.dirname(opts.out);

    mkdirSync(outDir, {recursive: true});
    writeFileSync(opts.out, JSON.stringify(manifest), 'utf8');
    console.log(`Wrote pass manifest (${manifest.surfaces.length} passed surfaces) to ${opts.out}`)
}
