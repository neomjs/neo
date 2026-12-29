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
    test('parses minute, second, numeric and numeric-string durations', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            timer.duration = '2m';
            expect(timer.duration).toBe(120000);

            timer.duration = '30s';
            expect(timer.duration).toBe(30000);

            timer.duration = 45000;
            expect(timer.duration).toBe(45000);

            timer.duration = '5000';
            expect(timer.duration).toBe(5000);
            expect(typeof timer.duration).toBe('number')
        } finally {
            timer.destroy()
        }
    });

    test('preserves previous duration, input value and full CSS property on invalid inputs', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            const input = findNode(timer.vdom, node => node.tag === 'input');

            timer.duration = '30s';
            expect(timer.duration).toBe(30000);
            expect(input.value).toBe('30s');
            expect(timer.style['--neo-timer-full']).toBe('30000!important');

            for (const invalid of [undefined, null, '', '   ', 'abc', 'xm', 'xs', 'm', 's', NaN, Infinity, -5, '-10s', 0, '0s']) {
                timer.duration = invalid;
                expect(timer.duration).toBe(30000);
                expect(input.value).toBe('30s');
                expect(timer.style['--neo-timer-full']).toBe('30000!important')
            }
        } finally {
            timer.destroy()
        }
    });

    test('Enter and focusout before any user input keep duration and input unchanged', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            const input = findNode(timer.vdom, node => node.tag === 'input');

            timer.duration = '2m';
            timer.onTimerInput({});
            expect(timer.duration).toBe(120000);
            expect(input.value).toBe('2m');

            timer.onFieldKeyDown({key: 'Enter'});
            expect(timer.duration).toBe(120000);
            expect(input.value).toBe('2m');
            expect(timer.timer.intervalId).toBeTruthy()
        } finally {
            timer.destroy()
        }
    });

    test('resetTimer clears currentSecond so restart updates immediately on the first tick', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            timer.timer.currentSecond = 15;
            timer.resetTimer();
            expect(timer.timer.currentSecond).toBeNull()
        } finally {
            timer.destroy()
        }
    });

    test('onTimerClick refuses to start with non-finite or non-positive duration', () => {
        const timer = Neo.create(Timer, {appName});

        try {
            timer._duration = NaN;
            timer.onTimerClick();
            expect(timer.timer.intervalId).toBeNull();

            timer._duration = 0;
            timer.onTimerClick();
            expect(timer.timer.intervalId).toBeNull()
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
