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

            timer.toggleTimer(true);
            timer.resetTimer();
            expect(timer.timer.running).toBe(false);
            expect(flipCard.cls).not.toContain('turn')
        } finally {
            timer.destroy()
        }
    });

    test('timer state is per-instance, not shared across timers', () => {
        const
            t1 = Neo.create(Timer, {appName}),
            t2 = Neo.create(Timer, {appName});

        try {
            expect(t1.timer).not.toBe(t2.timer)
        } finally {
            t1.destroy();
            t2.destroy()
        }
    });

    test('destroying a running timer clears its interval', async () => {
        const timer = Neo.create(Timer, {appName});

        timer.duration = '10m';
        timer.onTimerClick();

        expect(timer.timer.intervalId).toBeTruthy();

        let   ticks               = 0;
        const originalUpdateTimer = timer.updateTimer.bind(timer);
        timer.updateTimer = (...args) => { ticks++; return originalUpdateTimer(...args) };

        timer.destroy();

        await new Promise(resolve => setTimeout(resolve, 350));

        expect(ticks).toBe(0)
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

test('a saved timer says the duration as somebody wrote it, and shows it again', () => {
    const timer = Neo.create(Timer, {appName, dimensions: '8rem', duration: '20s', flag: 'timer-to-config'});
    let copy;

    try {
        expect(timer.toConfig()).toEqual({
            className : 'Neo.component.Timer',
            dimensions: '8rem',
            duration  : '20s',
            flag      : 'timer-to-config'
        });

        copy = Neo.create(Timer, {appName, ...timer.toConfig()});
        expect(findNode(copy.vdom, node => node.tag === 'input').value).toBe('20s');

        timer.duration = 45000;
        expect(timer.toConfig().duration).toBe(45000);

        timer.duration = '2m';
        expect(timer.toConfig().duration).toBe('2m')
    } finally {
        copy?.destroy();
        timer.destroy()
    }
});

test('a saved timer says the style somebody wrote, and nothing it wrote itself', () => {
    const
        running = Neo.create(Timer, {appName, duration: '20s'}),
        styled  = Neo.create(Timer, {appName, duration: '20s', style: {margin: '4px', '--neo-timer-ring': 'red'}});

    try {
        running.updateProperties({current: 12000});
        expect(running.toConfig()).toEqual({className: 'Neo.component.Timer', duration: '20s'});

        expect(styled.toConfig().style).toEqual({margin: '4px', '--neo-timer-ring': 'red'})
    } finally {
        running.destroy();
        styled.destroy()
    }
});
