import Replay from '../../../src/chat/agent/Replay.mjs';

const wordRegex = /\S+\s*/g;

/**
 * @summary Plays one job of the night shift as a live AG-UI run, and answers a yes or no with the ending that fits.
 *
 * {@link Neo.chat.agent.Replay} plays a finished recording. This agent writes the recording when a run starts, so every
 * time stamp lies in the present and a running tool counts from zero. What plays depends on the conversation alone: the
 * question of one of the {@link #jobs} plays its steps, an answered question leads to the allowed or the denied ending,
 * and everything else came from a visitor. So "Try again" below an older message works as well.
 *
 * @class Neo.examples.chat.fiftyAgents.ScriptedAgent
 * @extends Neo.chat.agent.Replay
 */
class ScriptedAgent extends Replay {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.ScriptedAgent'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.ScriptedAgent',
        /**
         * How much of the next run has already happened when it starts, from `0` to `1`. Counts for one run.
         * @member {Number} headStart=0
         */
        headStart: 0,
        /**
         * True stops between two words. A tool that runs may finish first, because its timer counts on.
         * @member {Boolean} paused=false
         */
        paused: false,
        /**
         * Returns the next number in `[0, 1)`, for the time between two words.
         * @member {Function} random=Math.random
         */
        random: Math.random,
        /**
         * What the agent says to a visitor who writes to it.
         * @member {String} visitorText=''
         */
        visitorText: ''
    }

    /**
     * True as soon as something new arrived. Whoever draws it sets it back.
     * @member {Boolean} changed=false
     */
    changed = false
    /**
     * The jobs of this conversation, `{ask, steps, decision}` each, with every placeholder filled in.
     * @member {Object[]} jobs=[]
     */
    jobs = []
    /**
     * Counts the words this agent streamed.
     * @member {Number} words=0
     */
    words = 0

    /**
     * The milliseconds this agent spent in a pause.
     * @member {Number} #lost=0
     * @private
     */
    #lost = 0
    /**
     * The milliseconds of the active run which lie before its start.
     * @member {Number} #skipped=0
     * @private
     */
    #skipped = 0
    /**
     * The time of the latest event while a run is being written, in milliseconds since its beginning.
     * @member {Number} #time=0
     * @private
     */
    #time = 0
    /**
     * @member {Boolean} #toolRuns=false
     * @private
     */
    #toolRuns = false

    /**
     * @summary Adds one event to the run that is being written.
     * @param {Number} pause Milliseconds since the event before
     * @param {Object} event AG-UI event without a time stamp
     * @protected
     */
    addEvent(pause, event) {
        let me = this;

        me.#time += Math.round(pause);
        me.events.push({...event, timestamp: me.#time})
    }

    /**
     * @summary Lets the agent ask for permission, which ends the run until somebody answers.
     * @param {Object} decision
     * @param {Object} decision.args     What the tool would get
     * @param {String} decision.question
     * @param {String} decision.tool     Name of the tool that waits for the answer
     * @protected
     */
    addQuestion({args, question, tool}) {
        let me = this;

        me.addToolStart({args, tool, toolCallId: 'decision'});

        me.addEvent(120, {
            type   : 'RUN_FINISHED',
            outcome: {
                type      : 'interrupt',
                interrupts: [{id: 'question', message: question, reason: 'tool_call', toolCallId: 'decision'}]
            }
        })
    }

    /**
     * @summary Lets the agent write a text, word by word.
     * @param {String} text
     * @param {String} [messageId='answer']
     * @protected
     */
    addText(text, messageId='answer') {
        let me     = this,
            partId = `text-${me.events.length}`;

        me.addEvent(me.between(250, 700), {type: 'TEXT_MESSAGE_START', messageId, partId, role: 'assistant'});

        for (const [delta] of text.matchAll(wordRegex)) {
            me.addEvent(me.between(50, 90), {type: 'TEXT_MESSAGE_CONTENT', delta, messageId, partId})
        }

        me.addEvent(0, {type: 'TEXT_MESSAGE_END', messageId})
    }

    /**
     * @summary Lets the agent use a tool and get its result.
     * @param {Object} step
     * @param {Object} step.args
     * @param {Object} step.result
     * @param {String} step.tool
     * @protected
     */
    addTool({args, result, tool}) {
        let me         = this,
            toolCallId = `tool-${me.events.length}`;

        me.addToolStart({args, tool, toolCallId});
        me.addToolResult({content: JSON.stringify(result), pause: me.between(600, 1500), toolCallId})
    }

    /**
     * @summary Adds what a tool returned.
     * @param {Object}  data
     * @param {String}  data.content
     * @param {Boolean} [data.isError=false]
     * @param {Number}  data.pause Milliseconds the tool took
     * @param {String}  data.toolCallId
     * @protected
     */
    addToolResult({content, isError=false, pause, toolCallId}) {
        this.addEvent(pause, {type: 'TOOL_CALL_RESULT', content, isError, messageId: `${toolCallId}-result`, toolCallId})
    }

    /**
     * @summary Adds the call of a tool, without its result.
     * @param {Object} data
     * @param {Object} data.args
     * @param {String} data.tool
     * @param {String} data.toolCallId
     * @protected
     */
    addToolStart({args, tool, toolCallId}) {
        let me = this;

        me.addEvent(me.between(250, 500), {type: 'TOOL_CALL_START', parentMessageId: 'answer', toolCallId, toolCallName: tool});
        me.addEvent(40, {type: 'TOOL_CALL_ARGS', delta: JSON.stringify(args), toolCallId});
        me.addEvent(40, {type: 'TOOL_CALL_END', toolCallId})
    }

    /**
     * @summary Draws a number between two others.
     * @param {Number} min
     * @param {Number} max
     * @returns {Number}
     * @protected
     */
    between(min, max) {
        return min + this.random() * (max - min)
    }

    /**
     * @summary Moves the head start into the past, so its events arrive at once.
     * @param {Object[]} events Ordered AG-UI events
     * @returns {Number[]}
     * @protected
     */
    computeOffsets(events) {
        return super.computeOffsets(events).map(offset => Math.max(0, offset - this.#skipped))
    }

    /**
     * @summary Keeps the time stamps, because {@link #run} has already written them in the present.
     * @returns {null}
     * @protected
     */
    getTimeOffset() {
        return null
    }

    /**
     * @summary Returns a clock that stands still during a pause.
     * @returns {Number}
     * @protected
     */
    now() {
        return super.now() - this.#lost
    }

    /**
     * @summary Writes the run that fits the input, then plays it.
     * @param {Object}      [input={}]         AG-UI `RunAgentInput` payload
     * @param {Object}      [options={}]
     * @param {Function}    [options.onEvents]
     * @param {AbortSignal} [options.signal]
     * @returns {Promise<void>}
     */
    async run(input={}, {onEvents, signal}={}) {
        let me   = this,
            lost = me.#lost,
            start;

        me.writeRun(input);

        me.#skipped  = Math.round(me.headStart * me.#time);
        me.#toolRuns = false;
        me.headStart = 0;
        start        = Date.now() - me.#skipped;

        me.events.forEach(event => {event.timestamp += start});

        return super.run(input, {
            onEvents: events => onEvents?.(me.trackEvents(events, me.#lost - lost)),
            signal
        })
    }

    /**
     * @summary Counts what arrived, and moves it on by the pauses of its run.
     * @param {Object[]} events The next batch of this run
     * @param {Number}   lost   Milliseconds this run has been paused
     * @returns {Object[]}
     * @protected
     */
    trackEvents(events, lost) {
        let me = this;

        for (const event of events) {
            event.timestamp += lost;

            if (event.type === 'TEXT_MESSAGE_CONTENT') {
                me.words++
            } else if (event.type === 'TOOL_CALL_START') {
                me.#toolRuns = true
            } else if (event.type === 'TOOL_CALL_RESULT') {
                me.#toolRuns = false
            }
        }

        me.changed = true;

        return events
    }

    /**
     * @summary Waits for the end of a pause first. The paused time does not count for the run.
     * @param {Number}      waitMs
     * @param {AbortSignal} [signal]
     * @returns {Promise<Boolean>}
     * @protected
     */
    async waitForNextTick(waitMs, signal) {
        let me = this,
            start;

        while (me.paused && !me.#toolRuns) {
            start = Date.now();

            if (!await super.waitForNextTick(200, signal)) {
                return false
            }

            me.#lost += Date.now() - start
        }

        return super.waitForNextTick(waitMs, signal)
    }

    /**
     * @summary Writes the events of a run, timed from its beginning.
     * @param {Object} input AG-UI `RunAgentInput` payload
     * @protected
     */
    writeRun(input) {
        let me       = this,
            [answer] = input.resume || [],
            question = input.messages.findLast(({role}) => role === 'user')?.content,
            job      = me.jobs.findLast(({ask}) => ask === question),
            allowed;

        me.#time  = 0;
        me.events = [];

        me.addEvent(0, {type: 'RUN_STARTED'});

        if (answer) {
            allowed = answer.payload?.approved === true;

            me.addToolResult({
                content   : JSON.stringify({done: allowed}),
                isError   : !allowed,
                pause     : allowed ? me.between(500, 1000) : 50,
                toolCallId: 'decision'
            });

            me.addText(allowed ? job.decision.allowed : job.decision.denied, 'outcome')
        } else if (job) {
            job.steps.forEach(step => {
                Neo.isString(step) ? me.addText(step) : me.addTool(step)
            });

            if (job.decision) {
                me.addQuestion(job.decision);
                return
            }
        } else {
            me.addText(me.visitorText)
        }

        me.addEvent(50, {type: 'RUN_FINISHED'})
    }
}

export default Neo.setupClass(ScriptedAgent);
