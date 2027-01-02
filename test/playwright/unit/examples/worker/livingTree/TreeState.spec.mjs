/**
 * @file test/playwright/unit/examples/worker/livingTree/TreeState.spec.mjs
 * @summary Holds what all windows of the Living Tree share: the rows of the history, and one time, which the count, the open ones, the
 * day, the marks, the chosen light and the growing follow.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeStateTest'}});

import {expect, test}                            from '@playwright/test';
import Neo                                       from '../../../../../../src/Neo.mjs';
import * as core                                 from '../../../../../../src/core/_export.mjs';
import {emptyTree, feed, history, openTreeState} from './fixtures/history.mjs';

const
    TreeState = await openTreeState(),
    {tickets} = TreeState.stores,
    github    = 'https://github.com/neomjs/neo',
    says      = (...names) => names.map(name => TreeState.getData(name));

test.describe('Neo.examples.worker.livingTree.TreeState', () => {
    let prefersReducedMotion;

    test.beforeEach(() => {
        ({prefersReducedMotion} = Neo.config);
        Neo.config.prefersReducedMotion = false;
        feed(tickets, history)
    });

    test.afterEach(() => {
        emptyTree(TreeState);
        Neo.config.prefersReducedMotion = prefersReducedMotion
    });

    test('turns the columns into rows', () => {
        expect(tickets.items.map(({author, closed, id, opened, state, subs}) => [id, opened, closed, state, subs, author])).toEqual([
            [4,  0,    0,    'I', 0, 'tobiu'],
            [5,  0,    400,  'M', 0, 'alice'],
            [8,  365,  null, 'i', 5, 'tobiu'],
            [9,  800,  null, 'p', 0, 'bob'],
            [10, 1207, 1207, 'M', 0, 'neo-opus-ada'],
            [11, 1207, 1208, 'I', 0, 'alice'],
            [12, 1207, 1207, 'M', 0, 'bob'],
            [13, 1207, 1207, 'M', 0, 'tobiu'],
            [14, 1260, 1263, 'P', 0, 'neo-gpt-emmy'],
            [15, 1320, 1320, 'M', 0, 'neo-opus-ada'],
            [16, 1320, null, 'i', 0, 'neo-opus-ada'],
            [17, 1440, 1440, 'M', 0, 'dependabot']
        ])
    });

    test('tells of the same day with timeOf() and dayAt()', () => {
        for (const {opened} of tickets.items) {
            expect(tickets.dayAt(tickets.timeOf(opened))).toBe(opened)
        }

        // A day without rows has the time of the last row before it
        expect([-1, 0, 500, 800, 5000].map(day => tickets.timeOf(day))).toEqual([0, 2 / 12, 3 / 12, 4 / 12, 1]);
        expect([tickets.dayAt(0), tickets.dayAt(tickets.timeOf(500))]).toEqual([0, 365])
    });

    test('counts the lights of a time, and those that were not done yet on its day', () => {
        const at = time => {
            TreeState.setData('time', time);
            return says('count', 'open', 'dateText')
        };

        expect([0, 2 / 12, .5, 8 / 12, 1].map(at)).toEqual([
            [0,  0, '1 January 2023'],
            [2,  1, '1 January 2023'],
            [6,  4, '22 April 2026'],
            [8,  2, '22 April 2026'],
            [12, 3, '11 December 2026']
        ]);
        expect(says('isLoaded', 'countText', 'openText')).toEqual([true, '12', '3'])
    });

    test('marks every second year up to the fork, and then every second month', () => {
        expect(TreeState.getData('marks')).toEqual([
            {label: '2024', value: 2 / 12},
            {label: '2026', value: 4 / 12},
            {label: 'Jun',  value: 8 / 12},
            {label: 'Aug',  value: 9 / 12},
            {label: 'Oct',  value: 11 / 12},
            {label: 'Dec',  value: 11 / 12}
        ])
    });

    test('puts the chosen light into words', () => {
        TreeState.setData('time', 1);

        const words = index => {
            TreeState.setData('chosen', index);
            const {isOpen, openedText, stateText, title, url} = TreeState.getData('ticket');
            return [title, openedText, stateText, url, isOpen]
        };

        expect(words(4)).toEqual(['Pull request #10', 'Opened by Ada, an AI maintainer, on 22 April 2026', 'Merged on the same day', `${github}/pull/10`, false]);
        expect(words(5)).toEqual(['Ticket #11', 'Opened by alice on 22 April 2026', 'Closed after 1 day', `${github}/issues/11`, false]);
        expect(words(8)).toEqual(['Pull request #14', 'Opened by Emmy, an AI maintainer, on 14 June 2026', 'Closed without a merge after 3 days', `${github}/pull/14`, false]);
        expect(words(1)).toEqual(['Pull request #5', 'Opened by alice on 1 January 2023', 'Merged after 400 days', `${github}/pull/5`, false]);
        expect(words(2)).toEqual(['Ticket #8, split into 5', 'Opened by tobiu on 1 January 2024', 'Still open', `${github}/issues/8`, true]);
        expect(words(3)).toEqual(['Pull request #9', 'Opened by bob on 11 March 2025', 'Still open', `${github}/pull/9`, true]);

        TreeState.setData('chosen', null);
        expect(TreeState.getData('ticket.id')).toBeNull()
    });

    test('steps through the born lights, and starts at the last one', () => {
        const step = by => {
            TreeState.step(by);
            return TreeState.getData('chosen')
        };

        expect(step(1)).toBeNull();

        TreeState.setData('time', .5);
        expect([1, 1, -1, -10, -1, 2].map(step)).toEqual([5, 5, 4, 0, 0, 2]);

        TreeState.setData('chosen', null);
        expect(step(-1)).toBe(5)
    });

    test('lets the chosen light go with a time before its birth', () => {
        TreeState.setData('time', 1);
        TreeState.setData('chosen', 5);

        TreeState.setData('time', .5);
        expect(says('chosen', 'ticket.id')).toEqual([5, 11]);

        TreeState.setData('time', 5 / 12);
        expect(says('chosen', 'ticket.id')).toEqual([null, null])
    });

    test('shows the whole tree to who wants no motion', () => {
        Neo.config.prefersReducedMotion = true;

        TreeState.setData('time', .5);
        TreeState.setData('chosen', 3);
        TreeState.grow();

        expect(says('time', 'isGrowing', 'chosen', 'count')).toEqual([1, false, null, 12])
    });

    test('grows from the seed, and counts a long wait as a short one', () => {
        const {clock, pace} = TreeState,
              frames        = [];

        TreeState.clock = {cancel: () => frames.push('cancel'), request: () => frames.push('request')};

        try {
            TreeState.setData('time', 1);
            TreeState.setData('chosen', 3);
            TreeState.grow();
            expect(says('time', 'isGrowing', 'chosen')).toEqual([0, true, null]);
            expect(frames.at(-1)).toBe('request');

            TreeState.onFrame(1000);
            TreeState.onFrame(1050);
            expect(TreeState.getData('time')).toBeCloseTo(50 / pace, 12);

            TreeState.onFrame(61050);
            expect(TreeState.getData('time')).toBeCloseTo(150 / pace, 12);

            // Who sets another time leads, and the tree holds
            TreeState.setData('time', .5);
            expect(says('isGrowing', 'time')).toEqual([false, .5]);
            expect(frames.at(-1)).toBe('cancel');

            // A tree that isn't grown up goes on where it stands, and stops at its end
            TreeState.setData('time', .999);
            TreeState.grow();
            TreeState.onFrame(2000);
            TreeState.onFrame(2100);
            expect(says('time', 'isGrowing', 'count')).toEqual([1, false, 12])
        } finally {
            TreeState.clock = clock
        }
    })
});
