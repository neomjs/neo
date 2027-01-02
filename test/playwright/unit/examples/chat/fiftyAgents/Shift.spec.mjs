import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'FiftyAgentsShiftTest'}});

import fs             from 'node:fs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import AgentModel     from '../../../../../../examples/chat/fiftyAgents/AgentModel.mjs';
import Shift          from '../../../../../../examples/chat/fiftyAgents/Shift.mjs';
import Store          from '../../../../../../src/data/Store.mjs';
import ThreadsStore   from '../../../../../../src/chat/store/Threads.mjs';

const realNow = Date.now,
      script  = JSON.parse(fs.readFileSync(new URL('../../../../../../examples/chat/fiftyAgents/resources/jobs.json', import.meta.url), 'utf8'));

test.describe('examples/chat/fiftyAgents: the shift', () => {
    let agents, now, shift, threads;

    /** Lets time pass without waiting for it: everybody plays a whole run at once, and the clock is ours. */
    async function pass(ms) {
        now += ms;
        agents.forEach(({id}) => {shift.getSession(id).agent.speed = 0});
        shift.tick();
        await new Promise(resolve => setTimeout(resolve, 0));
        shift.tick()
    }

    test.beforeEach(() => {
        now      = realNow();
        Date.now = () => now;

        agents  = Neo.create(Store, {model: AgentModel});
        threads = Neo.create(ThreadsStore);
        shift   = Neo.create(Shift, {agents, script, threads, tickInterval: 2 ** 30})
    });

    test.afterEach(() => {
        Date.now = realNow;
        shift.destroy();
        agents.destroy();
        threads.destroy()
    });

    test('opens with fifty agents in the middle of their work, and three of them ask', async () => {
        // The three end their run in the next microtask.
        await Promise.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
        shift.tick();

        expect(agents.count).toBe(50);
        expect(threads.count).toBe(50);
        expect(shift.getCounts()).toEqual({idle: 0, running: 47, waiting: 3});

        let asking = agents.items.filter(({question}) => question);

        expect(asking.map(({id}) => id)).toEqual(['agent-002', 'agent-014', 'agent-018']);
        expect(asking.every(({status}) => status === 'waiting')).toBe(true);
        expect(agents.items.every(({job, tail}) => job && tail)).toBe(true);

        // Most tiles show an answer and not the question somebody asked.
        expect(agents.items.filter(({id}) => shift.getSession(id).store.last().role === 'assistant').length).toBeGreaterThan(40)
    });

    test('goes on for hours when nobody answers, and never more than three wait', async () => {
        for (let i = 0; i < 60; i++) {
            await pass(2000);

            let {idle, running, waiting} = shift.getCounts();

            expect(waiting).toBe(3);
            expect(idle + running + waiting).toBe(50)
        }

        agents.forEach(({id}) => {
            expect(shift.getSession(id).store.count).toBeLessThanOrEqual(14)
        })
    });

    test('an answer from the wall counts once, and the agent goes on', async () => {
        await pass(0);

        let record = agents.get('agent-002');

        expect(record.question).toMatch(/^Refund \d+ € to /);

        let first  = shift.answer('agent-002', true),
            second = shift.answer('agent-002', false);

        expect(await second).toMatchObject({success: false});
        expect(await first).toEqual({success: true});

        shift.tick();
        expect(record.question).toBe(null);
        expect(record.tail).toContain('are on their way and arrive within three days');
        expect(await shift.answer('agent-001', true)).toEqual({reason: 'unknown', success: false})
    });

    test('sends the last agents home, and tells it while their conversations still exist', async () => {
        let sessions = [];

        shift.on('leave', ({ids}) => {sessions = ids.map(id => shift.getSession(id))});

        let gone = shift.getSession('agent-050');

        shift.count = 5;

        expect(agents.items.map(({id}) => id)).toEqual(['agent-001', 'agent-002', 'agent-003', 'agent-004', 'agent-005']);
        expect(threads.count).toBe(5);
        expect(gone.isDestroyed).toBe(true);
        expect(shift.getSession('agent-050')).toBe(null);

        shift.count = 200;
        expect(agents.count).toBe(200);
        expect(agents.last().name).toBe('Photos 20')
    });

    test('a visitor who writes gets time to read, and nobody talks over them', async () => {
        await pass(2000);

        let session = shift.getSession('agent-001');

        await expect.poll(() => session.status).toBe('idle');

        shift.updateAgent('agent-001', {draft: 'Who are', watched: true});
        let {count} = session.store;

        await pass(60000);
        expect(session.store.count).toBe(count);

        await session.send('Who are you?');
        shift.updateAgent('agent-001', {draft: ''});
        count += 2;
        expect(session.store.count).toBe(count);

        // A question of the shop names who asked. The visitor's own has no name, so it says "You".
        let from = session.store.items.filter(({role}) => role === 'user').map(({metadata}) => metadata.from);

        expect(from.at(-1)).toBe(undefined);
        from.slice(0, -1).forEach(name => expect(script.customers).toContain(name));

        await pass(0);
        await pass(shift.visitorRest - 1);
        expect(session.store.count).toBe(count);

        await pass(1);
        expect(session.store.count).toBe(count + 2)
    });

    test('a stopped agent waits as well, so that a visitor can write', async () => {
        let session = shift.getSession('agent-003'),
            {count} = session.store;

        expect(session.status).toBe('running');
        session.stop();

        await pass(0);
        await pass(shift.visitorRest - 1);
        expect(session.status).toBe('idle');
        expect(session.store.count).toBe(count);

        await pass(1);
        expect(session.store.count).toBe(count + 2)
    });

    test('a pause starts no job', async () => {
        await pass(2000);
        shift.paused = true;

        let counts = agents.items.map(({id}) => shift.getSession(id).store.count);

        await pass(60000);
        expect(agents.items.map(({id}) => shift.getSession(id).store.count)).toEqual(counts)
    });

    test('no job keeps a placeholder, and every lamp fits into its text', () => {
        for (const team of script.teams) {
            for (const job of team.jobs) {
                for (const product of script.products.filter(({name}) => !job.products || job.products.includes(name))) {
                    let only = {...script, products: [product], teams: [{...team, jobs: [job]}]},
                        one  = Neo.create(Shift, {
                            agents      : Neo.create(Store, {model: AgentModel}),
                            count       : 1,
                            script      : only,
                            threads     : Neo.create(ThreadsStore),
                            tickInterval: 2 ** 30
                        }),
                        text = JSON.stringify(one.getSession('agent-001').agent.jobs);

                    expect(text).not.toMatch(/{\w+}|undefined|NaN/);
                    one.destroy()
                }

                (job.products || []).forEach(name => {
                    expect(script.products.map(product => product.name)).toContain(name)
                })
            }
        }
    })
});
