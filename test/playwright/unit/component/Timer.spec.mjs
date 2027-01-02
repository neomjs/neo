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

function getInput(timer) {
    return findNode(timer.vdom, node => node.tag === 'input')
}

function getRunner(timer) {
    return findNode(timer.vdom, node => node.cls === 'runner')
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

    test('parses numeric strings and keeps invalid durations from replacing the current value', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            expect(timer.duration).toBe(120000);

            timer.duration = '5000';
            expect(timer.duration).toBe(5000);
            expect(getInput(timer).value).toBe('5000');
            expect(timer.style['--neo-timer-full']).toBe('5000!important');

            for (const invalid of ['abc', 'xm', '', '   ', -100, NaN, null]) {
                timer.duration = invalid;
                expect(timer.duration).toBe(5000);
                expect(getInput(timer).value).toBe('5000');
                expect(timer.style['--neo-timer-full']).toBe('5000!important');
            }

            timer.duration = '1.5m';
            expect(timer.duration).toBe(90000);
            expect(getInput(timer).value).toBe('1.5m');
            expect(timer.style['--neo-timer-full']).toBe('90000!important');

            timer.duration = '1' + '0'.repeat(305) + 'm';
            expect(timer.duration).toBe(90000);
            expect(getInput(timer).value).toBe('1.5m');
            expect(Number.isFinite(timer.duration)).toBe(true);

            timer.duration = undefined;
            expect(timer.duration).toBe(90000);
            expect(getInput(timer).value).toBe('1.5m')
        } finally {
            timer.destroy()
        }
    });

    test('falls back to the default duration when construction gets an invalid value', () => {
        const timer = Neo.create(Timer, {appName, duration: 'abc'});

        try {
            expect(timer.duration).toBe(600000);
            expect(getInput(timer).value).toBe('10m');
            expect(timer.style['--neo-timer-full']).toBe('600000!important')
        } finally {
            timer.destroy()
        }
    });

    test('falls back to the default display when a subclass default is invalid', () => {
        class InvalidDefaultTimer extends Timer {
            static config = {
                ...Timer.config,
                duration: 'not-a-duration'
            }
        }

        const timer = Neo.create(InvalidDefaultTimer, {appName});

        try {
            expect(timer.duration).toBe(600000);
            expect(getInput(timer).value).toBe('10m');
            expect(timer.style['--neo-timer-full']).toBe('600000!important')
        } finally {
            timer.destroy()
        }
    });

    test('Enter and focusout without input preserve duration and input', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            timer.onFieldKeyDown({key: 'Enter'});
            expect(timer.duration).toBe(120000);
            expect(getInput(timer).value).toBe('2m');
            timer.resetTimer();

            timer.onTimerInput({});
            expect(timer.duration).toBe(120000);
            expect(getInput(timer).value).toBe('2m')
        } finally {
            timer.destroy()
        }
    });

    test('Enter commits a non-empty input entry', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            timer.timer.entry = '30s';
            timer.onFieldKeyDown({key: 'Enter'});

            expect(timer.duration).toBe(30000);
            expect(getInput(timer).value).toBe('30s');

            timer.resetTimer();
        } finally {
            timer.destroy()
        }
    });

    test('resetTimer clears tick state so the next restart renders the first second immediately', async () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            timer.onTimerClick();
            await new Promise(resolve => setTimeout(resolve, 300));
            expect(getRunner(timer).text).toBe('01:59');

            timer.resetTimer();
            expect(timer.timer.currentSecond).toBeNull();
            expect(timer.timer.startTime).toBeNull();
            expect(timer.timer.intervalId).toBeFalsy();

            timer.onTimerClick();
            await new Promise(resolve => setTimeout(resolve, 300));
            expect(getRunner(timer).text).toBe('01:59')
        } finally {
            timer.destroy()
        }
    });

    test('onTimerClick ticks a numeric-string duration without concatenation', async () => {
        const timer = Neo.create(Timer, {appName, duration: '5000'});

        try {
            expect(timer.duration).toBe(5000);

            timer.onTimerClick();
            // wall-clock-under-test: the 5000ms duration must cross the 1000ms tick interval
            await new Promise(resolve => setTimeout(resolve, 1200));

            expect(timer.timer.intervalId).toBeTruthy();
            expect(getRunner(timer).text).toMatch(/^00:0[3-4]$/);

            timer.resetTimer();
        } finally {
            timer.destroy()
        }
    });

    test('onTimerClick resets non-finite or non-positive durations', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            timer._duration = 0;
            timer.onTimerClick();
            expect(timer.timer.intervalId).toBeFalsy();
            expect(getRunner(timer).text).toBe('00:00');

            timer._duration = Infinity;
            timer.onTimerClick();
            expect(timer.timer.intervalId).toBeFalsy();
            expect(getRunner(timer).text).toBe('00:00');
        } finally {
            timer.destroy()
        }
    });

    test('clearing the input does not commit a stale entry on blur or Enter', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            expect(getInput(timer).value).toBe('2m');

            timer.timer.entry = '30s';
            timer.onTimerInput({value: '30s'});
            expect(timer.timer.entry).toBe('30s');
            expect(timer.duration).toBe(120000);

            getInput(timer).value = '';
            timer.onTimerInput({value: ''});
            expect(timer.timer.entry).toBe('');
            expect(timer.duration).toBe(120000);
            expect(getInput(timer).value).toBe('');

            timer.onTimerInput({});
            expect(timer.duration).toBe(120000);

            timer.onFieldKeyDown({key: 'Enter'});
            expect(timer.duration).toBe(120000);

            timer.resetTimer();
        } finally {
            timer.destroy()
        }
    });

    test('focusout commits a non-empty entry', () => {
        const timer = Neo.create(Timer, {appName, duration: '2m'});

        try {
            timer.timer.entry = '30s';
            timer.onTimerInput({});
            expect(timer.duration).toBe(30000);
        } finally {
            timer.destroy()
        }
    });
});
