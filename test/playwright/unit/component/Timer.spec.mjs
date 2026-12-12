import {setup} from '../../setup.mjs';

const appName = 'TimerUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Timer          from '../../../../src/component/Timer.mjs';

function findNode(node, predicate) {
    if (!node || typeof node !== 'object') {
        return null
    }

    if (predicate(node)) {
        return node
    }

    for (const child of node.cn || []) {
        const found = findNode(child, predicate);

        if (found) {
            return found
        }
    }

    return null
}

test.describe('Neo.component.Timer', () => {
    test('parses minute, second and numeric durations', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            timer.duration = '2m';
            expect(timer.duration).toBe(120000);

            timer.duration = '30s';
            expect(timer.duration).toBe(30000);

            timer.duration = 45000;
            expect(timer.duration).toBe(45000)
        } finally {
            timer.destroy()
        }
    });

    test('keeps running state on timer.running across toggle and reset', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            const flipCard = findNode(timer.vdom, node => (node.cls || []).includes('flip-card'));

            timer.toggleTimer(true);
            expect(timer.timer.running).toBe(true);
            expect(flipCard.cls).toContain('turn');

            timer.toggleTimer(false);
            expect(timer.timer.running).toBe(false);
            expect(flipCard.cls).not.toContain('turn');

            timer.timer.running = true;
            timer.resetTimer();
            expect(timer.timer.running).toBe(false)
        } finally {
            timer.destroy()
        }
    });

    test('destroying a running timer clears its interval', () => {
        const timer = Neo.create(Timer, {appName});

        timer.timer.running    = true;
        timer.timer.intervalId = setInterval(() => {}, 100);

        timer.destroy();

        expect(timer.timer.intervalId).toBeUndefined();
        expect(timer.timer.running).toBe(false)
    });

    test('exposes accessible names for the duration input and play button', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            const
                input  = findNode(timer.vdom, node => node.tag === 'input'),
                button = findNode(timer.vdom, node => node.tag === 'button');

            expect(input['aria-label']).toBe('Timer duration');
            expect(button['aria-label']).toBe('Start timer');
            expect(button.type).toBe('button')
        } finally {
            timer.destroy()
        }
    });
});
