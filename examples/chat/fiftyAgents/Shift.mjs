import Base                 from '../../../src/core/Base.mjs';
import ScriptedAgent        from './ScriptedAgent.mjs';
import Session              from '../../../src/chat/Session.mjs';
import {createSeededRandom} from '../../../src/util/Random.mjs';

const markdownRegex    = /[*#|]|-{3,}/g,
      placeholderRegex = /{(\w+)}/g;

/**
 * @summary The night shift: one {@link Neo.chat.Session} per agent, and the work they get.
 *
 * It knows no view. Ten times a second it looks at every session once, hands the next job to whoever had a rest, and
 * writes what changed into the two stores. So two hundred agents cost ten updates a second, and not one per word.
 *
 * @class Neo.examples.chat.fiftyAgents.Shift
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Shift extends Base {
    /**
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true
    /**
     * The agents which wait with a question when the page opens. Each of them belongs to a team that asks some.
     * @member {Number[]} openQuestions=[1,13,17]
     * @static
     */
    static openQuestions = [1, 13, 17]

    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.Shift'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.Shift',
        /**
         * One {@link Neo.examples.chat.fiftyAgents.AgentModel} record per agent, in a fixed order, for the wall.
         * @member {Neo.data.Store|null} agents=null
         */
        agents: null,
        /**
         * How many agents work.
         * @member {Number} count_=50
         * @reactive
         */
        count_: 50,
        /**
         * From this many messages on a conversation starts empty again, unless somebody looks at it.
         * @member {Number} maxMessages=12
         */
        maxMessages: 12,
        /**
         * @member {Boolean} paused_=false
         * @reactive
         */
        paused_: false,
        /**
         * The jobs, lamps and customers of `resources/jobs.json`.
         * @member {Object|null} script=null
         */
        script: null,
        /**
         * How many characters of the last answer a tile gets.
         * @member {Number} tailLength=320
         */
        tailLength: 320,
        /**
         * One {@link Neo.chat.model.Thread} record per agent, for the list.
         * @member {Neo.chat.store.Threads|null} threads=null
         */
        threads: null,
        /**
         * Milliseconds between two looks at all sessions.
         * @member {Number} tickInterval=100
         */
        tickInterval: 100,
        /**
         * Milliseconds an agent waits for more after a visitor stopped it or wrote to it.
         * @member {Number} visitorRest=15000
         */
        visitorRest: 15000
    }

    /**
     * One entry per agent, in the order of the wall.
     * @member {Object[]} #entries=[]
     * @private
     */
    #entries = []
    /**
     * @member {Function} #random=createSeededRandom(2027)
     * @private
     */
    #random = createSeededRandom(2027)
    /**
     * @member {Number|null} #tickTimer=null
     * @private
     */
    #tickTimer = null

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetCount(value, oldValue) {
        oldValue !== undefined && this.fillShift()
    }

    /**
     * @summary Passes a pause on to everybody.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetPaused(value, oldValue) {
        this.#entries.forEach(({agent}) => {agent.paused = value})
    }

    /**
     * @summary Answers the question an agent waits with, exactly as the buttons of the conversation do it.
     * @param {String}  id
     * @param {Boolean} allowed
     * @returns {Promise<{reason?: String, success: Boolean}>}
     */
    async answer(id, allowed) {
        let me       = this,
            entry    = me.getEntry(id),
            question = entry && me.getQuestion(entry.session),
            promise;

        if (!question) {
            return {reason: 'unknown', success: false}
        }

        promise = entry.session.resolveInterrupt(question.id, {
            payload: allowed ? {approved: true, scope: 'once'} : {approved: false},
            status : 'resolved'
        });

        me.writeEntry(entry); // the tile shows it at once

        return promise
    }

    /**
     * @summary Returns how many words arrived since the last call.
     * @returns {Number}
     */
    collectWords() {
        return this.#entries.reduce((sum, {agent}) => {
            sum += agent.words;
            agent.words = 0;
            return sum
        }, 0)
    }

    /**
     * @summary Creates one agent with its session. It has no work yet.
     * @param {Number} index
     * @returns {Object}
     * @protected
     */
    createEntry(index) {
        let me                 = this,
            {paused, script}   = me,
            {teams}            = script,
            team               = teams[index % teams.length],
            round              = Math.floor(index / teams.length),
            startsWithQuestion = me.constructor.openQuestions.includes(index),
            agent              = Neo.create(ScriptedAgent, {
                paused,
                random     : me.#random,
                visitorText: script.visitor.join('')
            });

        return {
            agent,
            draft    : '',
            id       : `agent-${String(index + 1).padStart(3, '0')}`,
            job      : null,
            name     : `${team.name} ${round + 1}`,
            nextJob  : startsWithQuestion ? team.jobs.findIndex(({decision}) => decision) : round,
            restUntil: null,
            session  : Neo.create(Session, {agent}),
            startsWithQuestion,
            team,
            watched  : false
        }
    }

    /**
     * @summary Takes the next job of an agent's team and fills in who and what it is about.
     *
     * Without a permission to ask, the same job ends with the agent's advice instead of its question.
     * @param {Object}  entry
     * @param {Boolean} mayAsk
     * @returns {Object}
     * @protected
     */
    createJob(entry, mayAsk) {
        let me                  = this,
            {script}            = me,
            {jobs}              = entry.team,
            job                 = jobs[entry.nextJob++ % jobs.length],
            lamps               = script.products.filter(({name}) => !job.products || job.products.includes(name)),
            {cost, name, price} = me.pick(lamps);

        return me.fill({from: entry.team.from, ...job, decision: mayAsk ? job.decision : null}, {
            customer: me.pick(script.customers),
            few     : 3 + Math.floor(me.#random() * 7),
            lower   : Math.round(price * .085) * 10 - 1,
            order   : 40000 + Math.floor(me.#random() * 10000),
            price,
            product : name,
            sixty   : (cost * 60).toLocaleString('en-US')
        })
    }

    /**
     * @summary Ends the shift for everybody.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        clearInterval(me.#tickTimer);

        me.#entries.forEach(entry => me.destroyEntry(entry));
        me.#entries = [];

        super.destroy(...args)
    }

    /**
     * @summary Takes an agent and its conversation away.
     * @param {Object} entry
     * @protected
     */
    destroyEntry({agent, session}) {
        session.destroy();
        agent.destroy()
    }

    /**
     * @summary Replaces every `{placeholder}` in a job, however deep it lies.
     * @param {*}      value
     * @param {Object} words
     * @returns {*}
     * @protected
     */
    fill(value, words) {
        let me = this;

        if (Neo.isString(value)) {
            return value.replace(placeholderRegex, (match, key) => words[key])
        }

        if (Array.isArray(value)) {
            return value.map(item => me.fill(item, words))
        }

        if (Neo.isObject(value)) {
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, me.fill(item, words)]))
        }

        return value
    }

    /**
     * @summary Calls more agents in, or sends the last ones home, until {@link #count} of them work.
     * @protected
     */
    fillShift() {
        let me              = this,
            {agents, count} = me,
            entries         = me.#entries,
            added, ids, removed;

        if (count > entries.length) {
            added = Array.from({length: count - entries.length}, (item, index) => me.createEntry(entries.length + index));

            entries.push(...added);
            agents.add(added.map(({id, name}) => ({id, name})));
            me.threads.add(added.map(({id, name}) => ({id, title: name})));

            added.forEach(entry => {
                me.startJob(entry, true);
                me.writeEntry(entry)
            })
        } else if (count < entries.length) {
            removed = entries.splice(count);
            ids     = removed.map(({id}) => id);

            /**
             * Fires before agents go home, while their sessions still exist.
             * @event leave
             * @param {Object}   data
             * @param {String[]} data.ids
             */
            me.fire('leave', {ids});

            agents.remove(ids);
            me.threads.remove(ids);

            removed.forEach(entry => me.destroyEntry(entry))
        }
    }

    /**
     * @summary Counts who works, who waits for an answer, and who is between two jobs.
     * @returns {{idle: Number, running: Number, waiting: Number}}
     */
    getCounts() {
        let counts = {idle: 0, running: 0, waiting: 0};

        this.#entries.forEach(({session}) => {counts[session.status]++});

        return counts
    }

    /**
     * @summary Returns what a visitor wrote to an agent and hasn't sent yet.
     * @param {String} id
     * @returns {String}
     */
    getDraft(id) {
        return this.getEntry(id).draft
    }

    /**
     * @param {String} id
     * @returns {Object|undefined}
     * @protected
     */
    getEntry(id) {
        return this.#entries.find(entry => entry.id === id)
    }

    /**
     * @summary Returns the open question of a conversation.
     * @param {Neo.chat.Session} session
     * @returns {Object|null}
     * @protected
     */
    getQuestion({status, store}) {
        return status === 'waiting' && store.last()?.parts.find(({resolution, type}) => {
            return type === 'interrupt' && !resolution
        }) || null
    }

    /**
     * @summary Returns the last message somebody wrote to an agent.
     * @param {Neo.chat.Session} session
     * @returns {Neo.data.Record|undefined}
     * @protected
     */
    getRequest({store}) {
        let index = store.count - 1;

        while (index > 0 && store.getAt(index).role !== 'user') {
            index--
        }

        return store.getAt(index)
    }

    /**
     * @summary Returns the conversation of one agent.
     * @param {String} id
     * @returns {Neo.chat.Session|null}
     */
    getSession(id) {
        return this.getEntry(id)?.session || null
    }

    /**
     * @summary Returns the end of what an agent did last, in one line. It is empty between a start and the first word.
     * @param {Neo.chat.Session} session
     * @returns {String}
     * @protected
     */
    getTail({store}) {
        let {tailLength} = this,
            parts        = store.last()?.parts || [],
            last         = parts.at(-1),
            text;

        if (last?.type === 'toolCall') {
            return `Tool: ${last.name}`
        }

        text = parts.filter(({type}) => type === 'text').map(({text}) => text).join(' ').replace(markdownRegex, '');

        return text.length > tailLength ? text.slice(-tailLength).replace(/^\S*\s+/, '… ') : text
    }

    /**
     * @summary True when a visitor stopped the last answer, or asked for it.
     * @param {Object} entry
     * @returns {Boolean}
     * @protected
     */
    isVisitorTurn({session}) {
        return session.store.last()?.status === 'stopped' || !this.getRequest(session)?.metadata.from
    }

    /**
     * @summary Only a few agents may wait at the same time. Otherwise a wall nobody answers comes to a standstill.
     * @returns {Boolean}
     * @protected
     */
    mayAsk() {
        let askers = this.#entries.filter(({job, session}) => job.decision && session.status !== 'idle');

        return askers.length < Math.max(1, Math.round(this.count * .06))
    }

    /**
     * @summary Calls everybody in and starts to look at them.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.fillShift();
        me.#tickTimer = setInterval(() => me.tick(), me.tickInterval)
    }

    /**
     * @summary Picks one item of an array.
     * @param {Array} items
     * @returns {*}
     * @protected
     */
    pick(items) {
        return items[Math.floor(this.#random() * items.length)]
    }

    /**
     * @summary Gives an agent its next job.
     * @param {Object}  entry
     * @param {Boolean} [isFirst=false] True starts in the middle of it, so the wall is at work from its first frame
     * @protected
     */
    startJob(entry, isFirst=false) {
        let me                                   = this,
            {agent, session, startsWithQuestion} = entry,
            {store}                              = session;

        if (!entry.watched && store.count >= me.maxMessages) {
            agent.jobs = [];
            store.clear()
        }

        entry.job       = me.createJob(entry, isFirst ? startsWithQuestion : me.mayAsk());
        entry.restUntil = null;

        agent.headStart = !isFirst ? 0 : startsWithQuestion ? 1 : me.#random() * .9;
        agent.jobs.push(entry.job);

        session.send(entry.job.ask);

        me.getRequest(session).metadata = {from: entry.job.from}
    }

    /**
     * @summary Looks at every session once: who is ready for the next job, and what is new?
     */
    tick() {
        let me  = this,
            now = Date.now();

        me.#entries.forEach(entry => {
            if (entry.session.status !== 'idle' || entry.watched && entry.draft.trim()) {
                entry.restUntil = null
            } else if (!me.paused) {
                entry.restUntil ??= now + (me.isVisitorTurn(entry) ? me.visitorRest : 400 + me.#random() * 800);

                now >= entry.restUntil && me.startJob(entry)
            }

            me.writeEntry(entry)
        })
    }

    /**
     * @summary Tells the shift what a visitor does with an agent.
     * @param {String}  id
     * @param {Object}  data
     * @param {String}  [data.draft]   What the visitor wrote and hasn't sent. While they look at it, no new job starts
     * @param {Boolean} [data.watched] True while its conversation is open: the messages stay
     */
    updateAgent(id, data) {
        Object.assign(this.getEntry(id) || {}, data)
    }

    /**
     * @summary Writes what is new about one agent into the two stores.
     * @param {Object} entry
     * @protected
     */
    writeEntry({agent, id, job, name, session}) {
        let me       = this,
            record   = me.agents.get(id),
            {status} = session;

        if (agent.changed || status !== record.status) {
            agent.changed = false;

            record.set({
                job     : job.title,
                question: me.getQuestion(session)?.message ?? null,
                status,
                tail    : me.getTail(session) || record.tail
            });

            me.threads.get(id).set({status, title: `${name}: ${job.title}`})
        }
    }
}

export default Neo.setupClass(Shift);
