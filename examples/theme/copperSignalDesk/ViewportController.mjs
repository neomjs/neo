import Button              from '../../../src/button/Base.mjs';
import Component           from '../../../src/component/Base.mjs';
import Container           from '../../../src/container/Base.mjs';
import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Owns the selected cue and independently retained drafts in the mounted signal desk.
 * @class Neo.examples.theme.copperSignalDesk.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.copperSignalDesk.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.copperSignalDesk.ViewportController'
    }

    /**
     * @summary The sample recording's length in seconds.
     * @member {Number} duration=80
     * @protected
     */
    duration = 80

    /**
     * @summary Timed sections of the synthetic waveform with their initial saved notes.
     * @member {Object[]} cues
     * @protected
     */
    cues = [
        {name: 'Wind bed',      start: 0,  end: 16, note: 'Low wind and a steady wash. Keep this as the opening bed.'},
        {name: 'Cable tick',    start: 16, end: 26, note: 'Two short transients against the railing.'},
        {name: 'Passing wake',  start: 26, end: 51, note: 'The wake builds slowly. Keep the crest and leave space for the fade.'},
        {name: 'Tail roomtone', start: 51, end: 80, note: 'Quieter water after the wake. Let the recording run to silence.'}
    ]

    /**
     * @summary The draft text by cue index, independent of committed notes.
     * @member {Map.<Number, String>} drafts
     * @protected
     */
    drafts = new Map()

    /**
     * @summary Index of the cue currently shown in the editor.
     * @member {Number} activeCue=2
     * @protected
     */
    activeCue = 2

    /**
     * @summary Builds persistent native cue controls and selects the first review target.
     */
    initializeDesk() {
        let me = this;

        me.getReference('cueList').add(me.cues.map((cue, index) => ({
            module: Container,
            cls   : ['signal-cue-row'],
            layout: 'base',
            items : [{
                module   : Button,
                ariaLabel: cue.name + ', ' + me.formatRange(cue),
                cls      : ['signal-cue-button'],
                handler  : 'onCueButtonClick',
                modelData: {cueIndex: index},
                text     : cue.name
            }, {
                module: Component,
                cls   : ['signal-cue-time'],
                text  : me.formatRange(cue)
            }]
        })));

        me.selectCue(me.activeCue);
        me.syncSchemeButtons()
    }

    /**
     * @summary Formats a timed range for both the cue list and note editor.
     * @param {Object} cue The recording range.
     * @returns {String}
     */
    formatRange(cue) {
        const stamp = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

        return stamp(cue.start) + '–' + stamp(cue.end)
    }

    /**
     * @summary Projects the selected range and its draft into existing controls.
     * @param {Number} index The cue's position in the recording.
     */
    selectCue(index) {
        let me  = this,
            cue = me.cues[index];

        me.activeCue = index;
        me.getReference('cueList').items.forEach((row, i) => {
            row.items[0].pressed = i === index
        });
        me.getReference('cueTitle').text = cue.name;
        me.getReference('cueMeta').text  = me.formatRange(cue) + ' · Cue ' + (index + 1) + ' of ' + me.cues.length;
        me.getReference('notes').value  = me.drafts.get(index) ?? cue.note;
        me.syncNoteStatus();
        me.renderWaveform(cue)
    }

    /**
     * @summary Selects the cue associated with the activated button.
     * @param {Object} data The button click event.
     */
    onCueButtonClick({component}) {
        this.selectCue(component.modelData.cueIndex)
    }

    /**
     * @summary Records native editor changes against the currently selected cue.
     * @param {Object} data The field change event.
     */
    onNoteChange(data) {
        let me = this;

        if (typeof data.value === 'string') {
            me.drafts.set(me.activeCue, data.value);
            me.syncNoteStatus()
        }
    }

    /**
     * @summary Commits the current note without replacing the editor.
     */
    saveNote() {
        let me = this;

        me.cues[me.activeCue].note = me.getReference('notes').value;
        me.drafts.delete(me.activeCue);
        me.syncNoteStatus()
    }

    /**
     * @summary Keeps the save action and its status consistent with the cue's draft.
     */
    syncNoteStatus() {
        let me    = this,
            draft = me.drafts.get(me.activeCue),
            dirty = draft !== undefined && draft !== me.cues[me.activeCue].note;

        me.getReference('save').disabled = !dirty;
        me.getReference('status').text   = dirty ? 'Unsaved changes' : 'Saved in this session'
    }

    /**
     * @summary Projects the deterministic sample envelope and the selected time interval onto the waveform.
     * @param {Object} cue The selected time interval.
     */
    renderWaveform(cue) {
        let me    = this,
            wave  = me.getReference('waveform'),
            root  = wave.getVdomRoot(),
            count = 112;

        root['aria-label'] = 'Synthetic waveform. ' + cue.name + ' selected, ' + me.formatRange(cue);
        root.cn = [{
            cls          : ['signal-wave-range'],
            style        : {left: (cue.start / me.duration * 100) + '%', width: ((cue.end - cue.start) / me.duration * 100) + '%'},
            'aria-hidden': true
        }, {
            cls          : ['signal-wave-bars'],
            style        : {'--neo-signal-sample-count': count},
            'aria-hidden': true,
            cn           : Array.from({length: count}, (_, i) => {
                const time = i / (count - 1) * me.duration;
                return {
                    tag  : 'span',
                    cls  : ['signal-wave-bar', ...(time >= cue.start && time < cue.end ? ['signal-wave-bar-active'] : [])],
                    style: {height: me.sampleHeight(time) + '%'}
                }
            })
        }];
        wave.update()
    }

    /**
     * @summary Computes a deterministic envelope with a broad wake and two short railing transients.
     * @param {Number} time Position in seconds.
     * @returns {Number} Height as a percentage of the plot.
     */
    sampleHeight(time) {
        const wind   = 0.06 + 0.1 * (0.5 + 0.5 * Math.sin(time * 0.78)),
              wake   = 0.72 * Math.exp(-Math.pow((time - 37) / 8.5, 2)),
              ticks  = 0.38 * Math.exp(-Math.pow((time - 19) / 0.77, 2)) + 0.44 * Math.exp(-Math.pow((time - 22) / 0.85, 2)),
              detail = 0.23 + 0.77 * Math.abs(Math.sin(time * 5.2) * Math.cos(time * 2.8));

        return Math.max(4, Math.min(93, (wind + wake + ticks) * detail * 100))
    }

    /**
     * @summary Selects the current family's light scheme.
     */
    chooseLight() {
        this.chooseScheme('light')
    }

    /**
     * @summary Selects the current family's dark scheme.
     */
    chooseDark() {
        this.chooseScheme('dark')
    }

    /**
     * @summary Changes the mounted viewport's scheme without writing chart or editor state.
     * @param {String} scheme The requested scheme.
     */
    chooseScheme(scheme) {
        let me    = this,
            theme = me.component.getTheme(),
            pair  = theme === 'neo-theme-sophie-light' || theme === 'neo-theme-sophie-dark'
                ? {light: 'neo-theme-sophie-light', dark: 'neo-theme-sophie-dark'}
                : {light: 'neo-theme-neo-light', dark: 'neo-theme-neo-dark'};

        me.component.theme = pair[scheme];
        me.syncSchemeButtons()
    }

    /**
     * @summary Reflects the mounted viewport's scheme on its two accessible controls.
     */
    syncSchemeButtons() {
        let me   = this,
            dark = me.component.getTheme()?.endsWith('-dark');

        me.getReference('lightScheme').pressed = !dark;
        me.getReference('darkScheme').pressed  = !!dark
    }
}

export default Neo.setupClass(ViewportController);
