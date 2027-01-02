import {setup}        from '../../../setup.mjs';
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

await import('../../../../../src/Neo.mjs');

setup();

const {default: LockfileNormalizer} = await import(
    '../../../../../examples/worker/dependencyGalaxy/LockfileNormalizer.mjs'
);

const expectedEdges = [
    ['', 'fixture-a', 'node_modules/fixture-a'],
    ['', 'fixture-b', 'node_modules/fixture-b'],
    ['', 'fixture-leaf', 'node_modules/fixture-leaf'],
    ['node_modules/fixture-a', 'fixture-b', 'node_modules/fixture-b'],
    ['node_modules/fixture-a', 'fixture-leaf', 'node_modules/fixture-leaf'],
    ['node_modules/fixture-b', 'fixture-leaf', 'node_modules/fixture-leaf']
];

test.describe('Dependency Galaxy lockfile normalizer', () => {
    for (const version of [2, 3]) {
        test(`resolves workspace links in lockfile v${version}`, () => {
            const lock = JSON.parse(readFileSync(
                new URL(`./fixtures/workspace-v${version}.json`, import.meta.url),
                'utf8'
            ));

            const normalizer = Neo.create(LockfileNormalizer);

            try {
                const result = normalizer.normalize(lock);

                expect(result.data.filter(record => record.location)).toHaveLength(3);

                expect(result.edges.map(edge => [
                    edge.source,
                    edge.name,
                    edge.target
                ]).sort()).toEqual(expectedEdges.slice().sort());
            } finally {
                normalizer.destroy()
            }
        });
    }
});

const readFixture = name => JSON.parse(readFileSync(
    new URL(`./fixtures/${name}.json`, import.meta.url),
    'utf8'
));

const packageIdentities = result => result.data
    .filter(record => record.location)
    .map(record => [record.location, record.version])
    .sort();

const dependencyEdges = result => result.edges
    .map(edge => [edge.source, edge.name, edge.target])
    .sort();

for (const name of ['engine', 'skills', 'create-app']) {
    test(`matches the npm ${name} dependency graph`, () => {
        const normalizer = Neo.create(LockfileNormalizer);

        try {
            const result   = normalizer.normalize(readFixture(`${name}-lock`)),
                  expected = readFixture(`${name}-expected`);

            expect(expected.nodes.length).toBeGreaterThan(0);
            expect(packageIdentities(result)).toEqual(expected.nodes.slice().sort());
            expect(dependencyEdges(result)).toEqual(expected.edges.slice().sort());
        } finally {
            normalizer.destroy()
        }
    });
}

test('detects a missing edge even when every package remains', () => {
    const normalizer = Neo.create(LockfileNormalizer);

    try {
        const lock     = readFixture('engine-lock'),
              expected = readFixture('engine-expected');

        expect(lock.packages['node_modules/autoprefixer']
            .dependencies.browserslist).toBeDefined();

        delete lock.packages['node_modules/autoprefixer']
            .dependencies.browserslist;

        const result = normalizer.normalize(lock),
              edges  = dependencyEdges(result);

        expect(packageIdentities(result)).toEqual(expected.nodes.slice().sort());
        expect(edges).toHaveLength(expected.edges.length - 1);
        expect(edges).not.toEqual(expected.edges.slice().sort());

        expect(edges).toEqual(expected.edges.filter(edge =>
            !(edge[0] === 'node_modules/autoprefixer' &&
              edge[1] === 'browserslist')
        ).sort());
    } finally {
        normalizer.destroy()
    }
});

for (const version of [2, 3]) {
    test(`resolves duplicate versions in lockfile v${version}`, () => {
        const normalizer = Neo.create(LockfileNormalizer);

        try {
            const result     = normalizer.normalize(readFixture(`duplicates-v${version}`)),
                  expected   = readFixture(`duplicates-v${version}-expected`),
                  byLocation = new Map(result.data.map(record => [
                      record.location, record
                  ]));

            expect(packageIdentities(result)).toEqual(expected.nodes.slice().sort());
            expect(dependencyEdges(result)).toEqual(expected.edges.slice().sort());

            const rootLeaf   = byLocation.get('node_modules/fixture-leaf'),
                  nestedLeaf = byLocation.get('packages/a/node_modules/fixture-leaf');

            expect(rootLeaf.version).toBe('1.0.0');
            expect(nestedLeaf.version).toBe('2.0.0');

            expect(rootLeaf.duplicate).toBe(true);
            expect(nestedLeaf.duplicate).toBe(true);

            expect(byLocation.get('').depth).toBe(0);
            expect(rootLeaf.depth).toBe(1);
            expect(nestedLeaf.depth).toBe(2);

            expect(rootLeaf.dependents).toBe(2);
            expect(nestedLeaf.dependents).toBe(1);
        } finally {
            normalizer.destroy()
        }
    });
}

test('rejects invalid or unsupported lockfiles', () => {
    const normalizer = Neo.create(LockfileNormalizer);

    try {
        for (const lock of [
            null,
            {},
            {lockfileVersion: 1, packages: {'': {}}},
            {lockfileVersion: 3, packages: []},
            {lockfileVersion: 3, packages: {'': null}},
            {lockfileVersion: 3, packages: {}}
        ]) {
            expect(() => normalizer.normalize(lock))
                .toThrow('Expected an npm version 2 or 3 package-lock.json file.')
        }
    } finally {
        normalizer.destroy()
    }
});

test('distinguishes workspace paths from unrelated local links', () => {
    const normalizer = Neo.create(LockfileNormalizer);

    try {
        expect(normalizer.isWorkspace('packages/a', ['packages/*'])).toBe(true);
        expect(normalizer.isWorkspace('vendor/leaf', ['packages/*'])).toBe(false);
        expect(normalizer.isWorkspace('packages/a/b', ['packages/*'])).toBe(false);
        expect(normalizer.isWorkspace('packages/a/b', ['packages/**'])).toBe(true);
        expect(normalizer.isWorkspace('packages/a', ['packages/a'])).toBe(true);
        expect(normalizer.isWorkspace('packages/a', undefined)).toBe(false);
    } finally {
        normalizer.destroy()
    }
});
