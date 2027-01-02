import AgentWallModel from './AgentWallModel.mjs';
import BaseList       from '../../../src/list/Base.mjs';

const answers      = [{key: 'deny', text: 'Deny'}, {key: 'allow', text: 'Allow once'}],
      gap          = 8, // the same as in AgentWall.css
      minTileWidth = 168,
      statusTexts  = {failed: 'Failed', idle: 'Idle', running: 'Running', waiting: 'Waiting'}; // as in the list

/**
 * @summary A tile per agent with the end of what it writes, or with its question and two buttons.
 *
 * All tiles that changed in the same moment go to the DOM in one update. Each node has an ID of its own, so a tile that
 * changes keeps the focus on its button.
 *
 * @class Neo.examples.chat.fiftyAgents.AgentWall
 * @extends Neo.list.Base
 */
class AgentWall extends BaseList {
    /**
     * @member {Object} delayable={updateTiles: {type: 'buffer', timer: 0}}
     * @protected
     * @static
     */
    static delayable = {
        updateTiles: {type: 'buffer', timer: 0}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.AgentWall'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.AgentWall',
        /**
         * @member {String[]} baseCls=['fifty-agents-wall']
         */
        baseCls: ['fifty-agents-wall'],
        /**
         * How many tiles stand in a row. The arrow keys need the number, so the wall counts and the CSS follows.
         * `0` means the wall is hidden and draws nothing.
         * @member {Number} columns_=4
         * @reactive
         */
        columns_: 4,
        /**
         * @member {String} itemCls='fifty-agents-tile'
         */
        itemCls: 'fifty-agents-tile',
        /**
         * The button in a tile takes the focus.
         * @member {Boolean} itemsFocusable=false
         */
        itemsFocusable: false,
        /**
         * @member {Neo.selection.Model} selectionModel=AgentWallModel
         * @reactive
         */
        selectionModel: AgentWallModel,
        /**
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'ul', 'aria-label': 'All agents', role: 'list', cn: []}
    }

    /**
     * The wall draws its one Tab stop itself (`focusOnly`), because the buttons of a question are Tab stops as well.
     * @member {Object} navigator
     */
    navigator = {
        clickSelector: '.fifty-agents-open',
        focusOnly    : true,
        workerKeys   : ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']
    }

    /**
     * @summary Follows its own width.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({resize: me.onResize, scope: me})
    }

    /**
     * @summary Passes the number on to the CSS, and draws what a hidden wall has missed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetColumns(value, oldValue) {
        let me = this;

        if (value > 0) {
            me.style = {...me.style, '--columns': value};
            oldValue === 0 && me.createItems()
        }
    }

    /**
     * @summary Gives the tile the class of its status.
     * @param {Neo.data.Record} record
     * @param {Number}          index
     * @returns {Object}
     */
    createItem(record, index) {
        let item = super.createItem(record, index);

        delete item['aria-selected'];
        item.cls.push(`is-${record.status}`);

        return item
    }

    /**
     * @summary Draws the button that covers the tile, then the end of the last answer, or the question and its answers.
     * @param {Neo.data.Record} record
     * @param {Number}          index
     * @returns {Object[]}
     */
    createItemContent(record, index) {
        let me                                  = this,
            {job, name, question, status, tail} = record,
            id                                  = me.getItemId(record),
            button                              = {
                tag               : 'button',
                'aria-describedby': `${id}__job`,
                'aria-label'      : `${name}, ${statusTexts[status]}`,
                cls               : ['fifty-agents-open'],
                id                : `${id}__open`,
                tabIndex          : index === me.getTabStop() ? 0 : -1,
                type              : 'button',
                cn                : [
                    {tag: 'span', cls: ['fifty-agents-name'],   id: `${id}__name`,   text: name},
                    {tag: 'span', cls: ['fifty-agents-status'], id: `${id}__status`, text: statusTexts[status]}
                ]
            };

        if (me.selectionModel?.isSelected(id)) {
            button['aria-current'] = 'true'
        }

        return [
            button,
            {cls: ['fifty-agents-job'], id: `${id}__job`, text: job},
            {cls: ['fifty-agents-tail'], id: `${id}__tail`, removeDom: Boolean(question), cn: [
                {tag: 'span', id: `${id}__text`, text: tail}
            ]},
            {tag: 'p', cls: ['fifty-agents-question'], id: `${id}__question`, removeDom: !question, text: question},
            {cls: ['fifty-agents-answers'], id: `${id}__answers`, removeDom: !question, cn: answers.map(({key, text}) => ({
                tag               : 'button',
                'aria-describedby': `${id}__question`,
                cls               : ['fifty-agents-answer'],
                id                : `${id}__${key}`,
                text,
                type              : 'button'
            }))}
        ]
    }

    /**
     * @summary Returns the index of the tile Tab leads to.
     * @returns {Number}
     * @protected
     */
    getTabStop() {
        return Math.min(this.focusIndex ?? 0, this.store.count - 1)
    }

    /**
     * @summary Moves the focus by a number of tiles, and stays where it is at an edge of the wall.
     * @param {Number} step
     */
    moveFocus(step) {
        let me    = this,
            index = me.getTabStop() + step;

        if (index >= 0 && index < me.store.count) {
            me.focusIndex = index
        }
    }

    /**
     * @summary Answers a question, or opens the conversation of a tile.
     * @param {Object} node
     * @param {Object} data
     */
    onItemClick(node, data) {
        let me     = this,
            button = data.path.find(({cls}) => cls?.includes('fifty-agents-answer')),
            record = me.store.get(me.getItemRecordId(node.id));

        if (button) {
            // Both buttons go away now. The focus stays on the tile.
            me.updateItemFocus(me.store.indexOf(record));

            /**
             * Fires when a visitor answers the question of an agent on the wall.
             * @event answer
             * @param {Object}          data
             * @param {Boolean}         data.allowed
             * @param {Neo.data.Record} data.record
             */
            me.fire('answer', {allowed: button.id.endsWith('__allow'), record})
        } else {
            super.onItemClick(node, data)
        }
    }

    /**
     * @summary Counts the columns that fit.
     * @param {Object} data
     * @param {Object} data.contentRect
     * @protected
     */
    onResize({contentRect: {width}}) {
        this.columns = width > 0 ? Math.max(1, Math.floor((width + gap) / (minTileWidth + gap))) : 0
    }

    /**
     * @summary Draws one tile again. The DOM gets it together with all others of this moment.
     * @param {Object}          data
     * @param {Neo.data.Record} data.record
     * @protected
     */
    onStoreRecordChange({record}) {
        let me    = this,
            index = me.store.indexOf(record);

        if (index > -1 && me.columns > 0) {
            me.getVdomRoot().cn[index] = me.createItem(record, index);
            me.updateTiles()
        }
    }

    /**
     * @summary Marks the tile of an agent and brings it into view.
     * @param {Neo.data.Record} record
     */
    selectItem(record) {
        let me = this;

        super.selectItem(record);

        me.mounted && Neo.main.DomAccess.scrollIntoView({
            behavior: Neo.config.prefersReducedMotion ? 'auto' : 'smooth',
            block   : 'nearest',
            id      : me.getItemId(record),
            windowId: me.windowId
        })
    }

    /**
     * @summary Moves the one Tab stop to the tile that has the focus.
     */
    syncTabStop() {
        let me    = this,
            index = me.getTabStop();

        me.getVdomRoot().cn.forEach((item, i) => {
            item.cn[0].tabIndex = i === index ? 0 : -1
        });

        me.updateTiles()
    }

    /**
     * @summary Sends every tile that changed to the DOM.
     * @protected
     */
    updateTiles() {
        this.update()
    }
}

export default Neo.setupClass(AgentWall);
