import {test, expect} from '@playwright/test';
import '../../../setup.mjs';
await import('../../../../../src/Neo.mjs');
const {default: DependencyPaths} = await import('../../../../../examples/worker/dependencyGalaxy/DependencyPaths.mjs');

const edges = [
    {source: '', target: 'a'},
    {source: '', target: 'b'},
    {source: 'a', target: 'leaf'},
    {source: 'b', target: 'leaf'},
    {source: 'leaf', target: 'a'}
];

test('finds multiple directed paths without cycles', () => {
    const paths = DependencyPaths.findPaths({edges, target: 'leaf'});

    expect(paths).toHaveLength(2);
    expect(paths).toContainEqual(['', 'a', 'leaf']);
    expect(paths).toContainEqual(['', 'b', 'leaf']);
});

test('returns no paths for an unreachable package', () => {
    expect(DependencyPaths.findPaths({edges, target: 'missing'})).toEqual([]);
});

test('respects the path limit', () => {
    expect(DependencyPaths.findPaths({edges, target: 'leaf', limit: 1})).toHaveLength(1);
});

test('finds the root path', () => {
    expect(DependencyPaths.findPaths({edges, target: ''})).toEqual([['']]);
});

test('returns the shortest path when a longer path appears first', () => {
    const edges = [
        {source: '', target: 'a'},
        {source: 'a', target: 'b'},
        {source: '', target: 'leaf'},
        {source: 'b', target: 'leaf'}
    ];

    expect(DependencyPaths.findPaths({
        edges,
        target: 'leaf',
        limit : 1
    })).toEqual([['', 'leaf']]);
});
