import Toolbar from '../../../src/toolbar/Base.mjs';

/**
 * The caption the planning arrangement shows while no tour runs: the operations room's line is the tour's.
 * @type {String}
 */
const planningCaption = 'The planning desk: one set of work items as a board and as a schedule, beside the release plan they serve.';

/**
 * @summary Lightweight tour chrome bound to the workspace's provider before playback is activated.
 *
 * One visitor-facing **Start tour** action launches the product tour; programmatic screenplays with
 * window births still wait at a gate for the viewer's click on **Continue** — that click is the user
 * activation a vessel birth needs, so **Continue** is visible only while a gate is pending and carries
 * the gate's own prompt.
 * @class Workstation.view.TourToolbar
 * @extends Neo.toolbar.Base
 */
class TourToolbar extends Toolbar {
    static config = {
        /** @member {String} className='Workstation.view.TourToolbar' */
        className: 'Workstation.view.TourToolbar',
        /**
         * The arrangements the switch offers, in declaration order: one `{iconCls, name, text}` each, as
         * {@link Workstation.view.Workspace#labelledArrangements} returns them. The workspace sets it once
         * its perspectives are declared.
         * @member {Object[]|null} arrangements_=null
         * @reactive
         */
        arrangements_: null,
        /** @member {String[]} cls */
        cls: ['workstation-tourbar'],
        /** @member {String} flex='none' */
        flex: 'none',
        /** @member {Object} layout */
        layout: {ntype: 'hbox', align: 'center'},
        /** @member {String} reference='tour-bar' */
        reference: 'tour-bar',
        /** @member {Object[]} items */
        items: [{
            bind     : {disabled: 'tour.running'},
            cls      : ['workstation-tour-play'],
            handler  : 'onStartTour',
            iconCls  : 'fa fa-play',
            ntype    : 'button',
            reference: 'tour-play',
            text     : 'Start tour'
        }, {
            cls   : ['workstation-tour-story'],
            flex  : 1,
            ntype : 'container',
            layout: {ntype: 'vbox', align: 'stretch', pack: 'center'},
            items : [{
                bind     : {html: data => data.dock.perspective.active === 'planning' && !data.tour.running ? planningCaption : data.tour.caption},
                cls      : ['workstation-tour-caption'],
                flex     : 'none',
                ntype    : 'component',
                reference: 'tour-caption'
            }, {
                bind: {html: data => Array.from({length: data.tour.totalBeats}, (_, index) =>
                    `<div class="workstation-pip${index < data.tour.completedCount ? ' workstation-pip-done' : ''}"></div>`
                ).join('')},
                cls      : ['workstation-tour-pips'],
                flex     : 'none',
                ntype    : 'component',
                reference: 'tour-pips'
            }]
        }, {
            bind     : {hidden: data => !data.tour.gatePrompt, text: data => data.tour.gatePrompt || 'Continue'},
            cls      : ['workstation-tour-continue'],
            handler  : 'onContinueTour',
            hidden   : true,
            iconCls  : 'fa fa-forward',
            ntype    : 'button',
            reference: 'tour-continue',
            text     : 'Continue'
        }, {
            // `afterSetArrangements` fills it: one button per labelled arrangement, the committed one pressed
            cls      : ['workstation-arrangement-switch'],
            hidden   : true,
            layout   : {ntype: 'hbox', align: 'center'},
            ntype    : 'container',
            reference: 'arrangement-switch',
            role     : 'group'
        }, {
            cls      : ['workstation-theme-button'],
            handler  : 'onToggleWorkspaceTheme',
            iconCls  : 'fa fa-sun',
            ntype    : 'button',
            reference: 'theme-toggle',
            text     : 'Light mode'
        }]
    }

    /**
     * @summary Fills the arrangement switch with one button per labelled arrangement. With fewer than two
     * there is nothing to switch between, so the switch stays out of the DOM and the tab order.
     * @param {Object[]|null} value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetArrangements(value, oldValue) {
        if (!value) return;

        let group = this.getReference('arrangement-switch');

        group.removeAll();
        group.add(value.map(({iconCls, name, text}) => ({
            arrangement: name,
            bind       : {pressed: data => data.dock.perspective.active === name},
            handler    : 'onSelectArrangement',
            iconCls,
            ntype      : 'button',
            reference  : `arrangement-${name}`,
            text
        })));

        group.hidden = value.length < 2
    }
}

export default Neo.setupClass(TourToolbar);
