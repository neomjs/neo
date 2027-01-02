import ComponentController from '../../../src/controller/Component.mjs';
import Conversation        from './Conversation.mjs';
import Shift               from './Shift.mjs';

const jobsUrl = new URL('./resources/jobs.json', import.meta.url);

/**
 * @summary Runs the shift, opens conversations and reads the meter.
 *
 * There is one conversation at home. When it moved into a window of its own and a visitor opens another agent, that one
 * gets a new conversation at home, and the first stays where it is.
 *
 * @class Neo.examples.chat.fiftyAgents.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.MainContainerController'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.MainContainerController'
    }

    /**
     * @member {Neo.examples.chat.fiftyAgents.Shift|null} shift=null
     */
    shift = null

    /**
     * When the current measurement began, or `null` before the first one.
     * @member {Number|null} #measuredSince=null
     * @private
     */
    #measuredSince = null
    /**
     * @member {Number|null} #meterTimer=null
     * @private
     */
    #meterTimer = null
    /**
     * The highest frame time of this measurement. The addon only keeps the last minute.
     * @member {Number} #slowestFrame=0
     * @private
     */
    #slowestFrame = 0

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        clearInterval(me.#meterTimer);
        Neo.main.addon.FrameTelemetry.stop({windowId: me.windowId});
        me.shift?.destroy();

        super.destroy(...args)
    }

    /**
     * @summary Opens the conversation of an agent, on a phone in front of the list.
     * @param {Object}          data
     * @param {Neo.data.Record} data.record
     */
    async onAgentClick({record}) {
        let me = this;

        me.openAgent(record.id);
        me.component.addCls('is-conversation-open');

        await me.component.promiseUpdate();

        // A detached conversation can stay hidden in this window, so take the visible one.
        let {items} = me.getReference('conversations'),
            back    = items.find(item => !item.hidden)?.getController().getReference('back');

        // Next to a detached conversation the visible one is new, and can still be on its way into the page.
        await back?.mountedPromise;
        back?.focus()
    }

    /**
     * @summary Leads back to the list on a phone, with the focus on the agent one comes from.
     */
    async onBackClick() {
        let me        = this,
            {agentId} = me.getReference('conversations').items.find(item => !item.hidden);

        me.component.removeCls('is-conversation-open');

        await me.component.promiseUpdate();

        me.getReference('list').updateItemFocus(me.getStore('threads').get(agentId))
    }

    /**
     * @summary Loads the jobs, calls the agents in and opens the first conversation.
     */
    async onComponentConstructed() {
        let me       = this,
            provider = me.getStateProvider(),
            script   = await (await fetch(jobsUrl)).json();

        if (me.isDestroyed) return;

        me.shift = Neo.create(Shift, {
            agents      : provider.getStore('agents'),
            count       : provider.getData('count'),
            listeners   : {leave: me.onLeave, scope: me},
            paused      : provider.getData('paused'),
            script,
            threads     : provider.getStore('threads'),
            tickInterval: Neo.config.prefersReducedMotion ? 1200 : 100
        });

        me.openAgent('agent-001');

        me.#meterTimer = setInterval(() => me.readMeter(), 1000)
    }

    /**
     * @summary Changes the number of agents. The meter starts again with its next look.
     * @param {Object} data
     * @param {Number} data.value
     */
    onCountChange({value}) {
        let me = this;

        me.getStateProvider().setData('count', value);

        if (me.shift) {
            me.shift.count    = value;
            me.#measuredSince = null
        }
    }

    /**
     * @summary Keeps what a visitor writes with the agent, because the view that shows it can change or go.
     * @param {Object} data
     * @param {String} data.agentId
     * @param {String} data.draft
     */
    onDraft({agentId, draft}) {
        this.shift.updateAgent(agentId, {draft})
    }

    /**
     * @summary Closes the conversations of agents who go home.
     * @param {Object}   data
     * @param {String[]} data.ids
     */
    onLeave({ids}) {
        let me    = this,
            items = me.getReference('conversations').items.filter(({agentId}) => ids.includes(agentId)),
            isOpen;

        items.forEach(item => {
            isOpen = isOpen || !item.hidden;

            item.set({agentId: null, session: null});
            item.isDetached() && item.attach()
        });

        isOpen && me.openAgent('agent-001')
    }

    /**
     * @summary Lets a visitor measure a minute of their own.
     */
    onMeterResetClick() {
        this.startMeter()
    }

    /**
     * @summary Stops all texts, or lets them go on. Before the jobs are there, the shift starts that way.
     */
    onPauseClick() {
        let me       = this,
            provider = me.getStateProvider(),
            paused   = !provider.getData('paused');

        provider.setData('paused', paused);

        if (me.shift) {
            me.shift.paused = paused
        }
    }

    /**
     * @summary A conversation came back from its window. Only the open one stays at home.
     */
    onPopin() {
        let me            = this,
            conversations = me.getReference('conversations');

        conversations.items.filter(item => item.hidden && !item.isDetached()).forEach(item => {
            item.agentId && me.shift.updateAgent(item.agentId, {watched: false});
            conversations.remove(item)
        });

        me.#measuredSince = null
    }

    /**
     * @summary Measures anew, because `window.open()` itself holds this window for about a tenth of a second.
     */
    onPopout() {
        this.#measuredSince = null
    }

    /**
     * @summary Passes an answer from the wall on to the conversation of its agent.
     * @param {Object}          data
     * @param {Boolean}         data.allowed
     * @param {Neo.data.Record} data.record
     */
    onWallAnswer({allowed, record}) {
        this.shift.answer(record.id, allowed)
    }

    /**
     * @summary Shows the conversation of an agent and marks it, on the wall and in the list.
     * @param {String} agentId
     */
    openAgent(agentId) {
        let me            = this,
            {shift}       = me,
            conversations = me.getReference('conversations'),
            record        = me.getStore('agents').get(agentId),
            draft         = shift.getDraft(agentId), // before the view changes sides, which empties its composer
            detached      = conversations.items.find(item => item.agentId === agentId && item.isDetached()),
            view          = detached || conversations.items.find(item => !item.isDetached());

        view ??= conversations.add({
            module   : Conversation,
            listeners: {draft: me.onDraft, popin: me.onPopin, popout: me.onPopout, scope: me}
        });

        if (view.agentId !== agentId) {
            view.agentId && shift.updateAgent(view.agentId, {watched: false});
            view.set({agentId, agentName: record.name, session: shift.getSession(agentId)});
            view.getComposer().draft = {text: draft}
        }

        shift.updateAgent(agentId, {watched: true});
        conversations.items.forEach(item => {item.hidden = item !== view});

        me.getReference('wall').selectItem(record);
        me.getReference('list').selectItem(me.getStore('threads').get(agentId))
    }

    /**
     * @summary Shows once a second what the main thread of this window measured.
     */
    async readMeter() {
        let me                = this,
            {shift, windowId} = me,
            provider          = me.getStateProvider(),
            longTasks, raf, seconds, snapshot;

        provider.setData({...shift.getCounts(), wordsPerSecond: shift.collectWords()});

        if (me.#measuredSince === null) {
            return me.startMeter()
        }

        snapshot = await Neo.main.addon.FrameTelemetry.getSnapshot({windowId});

        if (me.isDestroyed || me.#measuredSince === null) return;

        ({longTasks, raf} = snapshot);

        me.#slowestFrame = Math.max(me.#slowestFrame, raf.maxMs);
        seconds          = Math.round((Date.now() - me.#measuredSince) / 1000);

        provider.setData({
            longTasks   : longTasks.supported ? longTasks.count : 'not counted',
            measuredFor : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
            slowestFrame: me.#slowestFrame > 0 ? `${Math.round(me.#slowestFrame)} ms` : '–'
        })
    }

    /**
     * @summary Starts a new measurement.
     * @protected
     */
    async startMeter() {
        let me = this;

        await Neo.main.addon.FrameTelemetry.start({reset: true, sampleLimit: 3600, windowId: me.windowId});

        if (me.isDestroyed) return;

        me.#measuredSince = Date.now();
        me.#slowestFrame  = 0
    }
}

export default Neo.setupClass(MainContainerController);
