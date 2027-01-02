import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'FiftyAgentsScriptedAgentTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import ScriptedAgent  from '../../../../../../examples/chat/fiftyAgents/ScriptedAgent.mjs';
import Session        from '../../../../../../src/chat/Session.mjs';

const allowed = {payload: {approved: true, scope: 'once'}, status: 'resolved'},
      denied  = {payload: {approved: false}, status: 'resolved'},
      job     = {
          ask  : 'Order 4711 came back tonight.',
          steps: [
              {tool: 'find_order', args: {order: '4711'}, result: {paid: '39 €'}},
              'The lamp is back.\n\nI would pay back the **full** 39 €.'
          ],
          decision: {
              tool    : 'refund_order',
              args    : {order: '4711'},
              question: 'Refund 39 €?',
              allowed : 'Done. The money is on its way.',
              denied  : 'All right, no refund tonight.'
          }
      },
      wait    = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The text of a message, without its tools and questions. */
function getText(record) {
    return record.parts.filter(({type}) => type === 'text').map(({text}) => text).join('')
}

test.describe('examples/chat/fiftyAgents: one scripted agent', () => {
    let agent, session;

    test.beforeEach(() => {
        agent   = Neo.create(ScriptedAgent, {jobs: [job], speed: 0, visitorText: 'Nobody reads this here.'});
        session = Neo.create(Session, {agent})
    });

    test.afterEach(() => {
        session.destroy();
        agent.destroy()
    });

    test('plays the steps of its job and waits with the question', async () => {
        await session.send(job.ask);

        let {parts} = session.store.last();

        expect(session.status).toBe('waiting');
        expect(parts.map(({type}) => type)).toEqual(['toolCall', 'text', 'toolCall', 'interrupt']);
        expect(parts[0]).toMatchObject({name: 'find_order', parsedArgs: {order: '4711'}, status: 'done'});
        expect(parts[1].text).toBe(job.steps[1]);
        expect(parts[2]).toMatchObject({name: 'refund_order'});
        expect(parts[3]).toMatchObject({message: 'Refund 39 €?', reason: 'tool_call', toolCallId: parts[2].id})
    });

    for (const {answer, ending, name, status} of [
        {answer: allowed,               ending: job.decision.allowed, name: 'Allow once',       status: 'done'},
        {answer: denied,                ending: job.decision.denied,  name: 'Deny',             status: 'failed'},
        {answer: {status: 'cancelled'}, ending: job.decision.denied,  name: 'a closed question', status: 'failed'}
    ]) {
        test(`${name} leads to its own ending, once`, async () => {
            await session.send(job.ask);

            let asked    = session.store.last(),
                question = asked.parts.at(-1);

            await session.resolveInterrupt(question.id, answer);

            expect(session.status).toBe('idle');
            expect(getText(session.store.last())).toBe(ending);
            expect(asked.parts[2].status).toBe(status);
            expect(session.store.count).toBe(3);

            expect(await session.resolveInterrupt(question.id, answer)).toEqual({reason: 'answered', success: false})
        })
    }

    test('answers a visitor with a text of its own and not with the job', async () => {
        await session.send('Hello, is anybody there?');

        expect(session.status).toBe('idle');
        expect(getText(session.store.last())).toBe('Nobody reads this here.')
    });

    test('"Try again" below an older message gets the answer of that message', async () => {
        agent.jobs.push({ask: 'And the other lamp?', steps: ['The other one is fine.']});

        await session.send('And the other lamp?');
        await session.send('Hello, is anybody there?');

        let [first, answer] = session.store.items;

        for (const {id} of [first, answer]) {
            expect(await session.retry(id)).toEqual({success: true});
            expect(getText(session.store.last())).toBe('The other one is fine.')
        }
    });

    test('a head start delivers the first part at once, dated in the past', async () => {
        // Without chance: 930 ms for the tool, then a text of 1,000 ms.
        agent.set({headStart: .5, random: () => 0, speed: 1});

        session.send(job.ask);

        let {parts} = session.store.last(),
            ended   = Date.parse(parts[0].endedAt),
            started = Date.parse(parts[0].startedAt);

        expect(session.status).toBe('running');
        expect(ended - started).toBeGreaterThanOrEqual(600);
        expect(Date.now() - ended).toBeGreaterThanOrEqual(0);
        expect(Date.now() - started).toBeLessThan(10000);

        agent.headStart = 0;
        expect(session.store.count).toBe(2)
    });

    test('a head start of 1 opens with the question', async () => {
        agent.headStart = 1;
        agent.speed     = 1;

        await session.send(job.ask);
        expect(session.status).toBe('waiting');

        // It counted for that run only.
        session.resolveInterrupt(session.store.last().parts.at(-1).id, allowed);
        expect(session.status).toBe('running');
        expect(session.store.count).toBe(2)
    });

    test('a pause holds the text, and the time in it does not count', async () => {
        agent.set({jobs: [{ask: 'Count', steps: ['one two three four five six seven eight nine ten']}], random: () => 0, speed: 1});
        session.send('Count');

        // 250 ms until it starts, then a word every 50 ms.
        await expect.poll(() => agent.words, {intervals: [5]}).toBe(2);

        agent.paused = true;
        await wait(120);

        let {words} = agent;

        await wait(600);
        expect(agent.words).toBe(words);
        expect(session.status).toBe('running');

        agent.paused = false;
        await wait(260);

        // Had the pause counted, all ten words would have come at once.
        expect(agent.words).toBeGreaterThan(words);
        expect(agent.words).toBeLessThan(10);

        await expect.poll(() => session.status).toBe('idle');
        expect(getText(session.store.last())).toBe('one two three four five six seven eight nine ten')
    });

    test('a run after a pause is dated in the present', async () => {
        agent.set({jobs: [{ask: 'Count', steps: ['one two three']}, {ask: 'Look', steps: [job.steps[0]]}], random: () => 0, speed: 1});
        session.send('Count');

        await expect.poll(() => agent.words, {intervals: [5]}).toBe(1);
        agent.paused = true;
        await wait(1000);
        agent.paused = false;
        await expect.poll(() => session.status).toBe('idle');

        session.send('Look');
        await expect.poll(() => session.store.last().parts[0]?.type, {intervals: [5]}).toBe('toolCall');
        expect(Math.abs(Date.now() - Date.parse(session.store.last().parts[0].startedAt))).toBeLessThan(500)
    });

    test('a tool may finish in a pause, or its timer would count on', async () => {
        agent.set({jobs: [{ask: 'Look', steps: [job.steps[0], 'Found it.']}], random: () => 0, speed: 1});
        session.send('Look');

        await expect.poll(() => session.store.last().parts[0]?.type, {intervals: [5]}).toBe('toolCall');
        agent.paused = true;

        await expect.poll(() => session.store.last().parts[0].status).toBe('done');
        await wait(500);
        expect(agent.words).toBe(0)
    })
});
