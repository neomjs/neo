import Button        from '../button/Base.mjs';
import Catalog       from '../localization/Catalog.mjs';
import ChipField     from '../form/field/Chip.mjs';
import Container     from '../container/Base.mjs';
import DateField     from '../form/field/Date.mjs';
import Dialog        from '../dialog/Base.mjs';
import FormContainer from '../form/Container.mjs';
import NumberField   from '../form/field/Number.mjs';
import SelectField   from '../form/field/Select.mjs';
import TextField     from '../form/field/Text.mjs';
import TimeField     from '../form/field/Time.mjs';
import Toolbar       from '../toolbar/Base.mjs';
import TimeAxis      from './TimeAxis.mjs';
import Events        from './store/Events.mjs';

/**
 * @summary Reusable modal editor for a timeline record.
 * @description Validates and diffs the form before calling an optional owner `commitTimelineEdit` hook;
 * otherwise it applies the changes to the record. The hook may return `false` or
 * `{status: 'refused', message}` to retain the draft and show an error.
 *
 * @class Neo.timeline.EventEditor
 * @extends Neo.dialog.Base
 */
class EventEditor extends Dialog {
    /**
     * English labels and translator context for the editor chrome.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.timeline.eventEditor.action.cancel'       : {context: 'Discard the event edit and close the editor', default: 'Cancel'},
        'neo.timeline.eventEditor.action.save'         : {context: 'Save the event edit and close the editor', default: 'Save'},
        'neo.timeline.eventEditor.bound.end'           : {context: 'Name of the end bound inside a validation message', default: 'end'},
        'neo.timeline.eventEditor.bound.start'         : {context: 'Name of the start bound inside a validation message', default: 'start'},
        'neo.timeline.eventEditor.error.endBeforeStart': {context: 'Validation error when the end precedes the start', default: 'End date must not precede start date'},
        'neo.timeline.eventEditor.error.invalidDate'   : {context: 'Validation error for an unreadable bound date', default: 'Invalid {label} date', params: ['label']},
        'neo.timeline.eventEditor.error.invalidTime'   : {context: 'Validation error for an unreadable bound time', default: 'Invalid {label} time', params: ['label']},
        'neo.timeline.eventEditor.error.saveRefused'   : {context: 'Fallback error when the owner refuses an edit without a message', default: 'The edit could not be saved.'},
        'neo.timeline.eventEditor.field.end'           : {context: 'Label of the end date field', default: 'End'},
        'neo.timeline.eventEditor.field.endTime'       : {context: 'Label of the end time field', default: 'End time'},
        'neo.timeline.eventEditor.field.progress'      : {context: 'Label of the percent done field', default: 'Progress (%)'},
        'neo.timeline.eventEditor.field.resource'      : {context: 'Label of the single resource field', default: 'Resource'},
        'neo.timeline.eventEditor.field.resources'     : {context: 'Label of the multi resource assignment field', default: 'Resources'},
        'neo.timeline.eventEditor.field.start'         : {context: 'Label of the start date field', default: 'Start'},
        'neo.timeline.eventEditor.field.startTime'     : {context: 'Label of the start time field', default: 'Start time'},
        'neo.timeline.eventEditor.field.title'         : {context: 'Label of the event title field', default: 'Title'},
        'neo.timeline.eventEditor.title'               : {context: 'Default dialog title of the event editor', default: 'Edit event'}
    }

    static config = {
        /**
         * @member {String} className='Neo.timeline.EventEditor'
         * @protected
         */
        className: 'Neo.timeline.EventEditor',
        /**
         * @member {String} ntype='timeline-event-editor'
         * @protected
         */
        ntype: 'timeline-event-editor',
        /**
         * @member {Boolean} autoInitVnode=false
         */
        autoInitVnode: false,
        /**
         * @member {Boolean} autoMount=false
         */
        autoMount: false,
        /**
         * @member {Boolean} autoShow=false
         */
        autoShow: false,
        /**
         * Optional DOM id of the `.neo-timeline-bar` element this editor was opened from.
         * @member {String|null} barId_=null
         * @reactive
         */
        barId_: null,
        /**
         * @member {String[]} baseCls=['neo-timeline-event-editor','neo-dialog','neo-panel','neo-container']
         * @protected
         */
        baseCls: ['neo-timeline-event-editor', 'neo-dialog', 'neo-panel', 'neo-container'],
        /**
         * Reuse the dialog across events/tasks on the owning timeline container.
         * @member {String} closeAction='hide'
         */
        closeAction: 'hide',
        /**
         * @member {Boolean} draggable=false
         */
        draggable: false,
        /**
         * A form of five fields has no use for maximize: the header keeps its close action only.
         * @member {Object} headerConfig={actions: ['close']}
         */
        headerConfig: {actions: ['close']},
        /**
         * @member {Boolean} hidden=true
         */
        hidden: true,
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * @member {Boolean} modal=true
         */
        modal: true,
        /**
         * The owner may provide `commitTimelineEdit(record, changes, metadata)`.
         * @member {Neo.component.Base|null} owner=null
         */
        owner: null,
        /**
         * The event or task record currently bound to the editor form.
         * @member {Neo.data.Model|Object|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Boolean} resizable=false
         */
        resizable: false,
        /**
         * Whether to display the `resourceId` selector field.
         * @member {Boolean} showResourceField_=true
         * @reactive
         */
        showResourceField_: true,
        /**
         * @member {String} title='Edit event'
         */
        title: 'Edit event',
        /**
         * @member {Boolean} trapFocus=true
         */
        trapFocus: true
    }

    /**
     * Map of field name -> `Neo.form.field.Base` instance inside {@link #form}.
     * @member {Map<String, Neo.form.field.Base>} fieldMap=new Map()
     */
    fieldMap = new Map()

    /**
     * The footer toolbar holding Cancel and Save buttons.
     * @member {Neo.toolbar.Base|null} footerToolbar=null
     */
    footerToolbar = null

    /**
     * The inner form container.
     * @member {Neo.form.Container|null} form=null
     */
    form = null

    /**
     * True when the owner supplied its own dialog title, which locale changes must not overwrite.
     * @member {Boolean} hasCustomTitle=false
     */
    hasCustomTitle = false

    /**
     * True while {@link #refreshLocalizedStrings} writes the translated default title.
     * @member {Boolean} applyingLocalizedTitle=false
     * @protected
     */
    applyingLocalizedTitle = false

    /**
     * Snapshot of normalized initial field values when {@link #record} is bound, so untouched fields never report a
     * synthetic diff.
     * @member {Object} initialValues={}
     */
    initialValues = {}

    /**
     * @summary Resolves the component context for `animateShow` / `animateHide`, falling back to {@link #owner}
     * when `animateTargetId` points at a plain `.neo-timeline-bar` VDOM node inside a grid row.
     * @returns {Neo.component.Base|null}
     */
    get animateTarget() {
        return Neo.getComponent(this.animateTargetId) || this.owner || this
    }

    /**
     * @summary Hands focus back to the bar the editor opened on, while the editor holds focus. A bar is a node inside
     * a grid row, not a component, so the dialog's own return target would be the grid around it.
     * @param {String} [restoreFrom] Set as the editor departs: only a lost focus is handed back
     * @returns {Boolean} Whether the bar takes the focus back
     */
    #focusBar(restoreFrom) {
        let {barId, owner} = this;

        if (!this.containsFocus || !barId || !owner) {
            return false
        }

        owner.focus({id: barId, restoreFrom});
        return true
    }

    /**
     * @summary Hands focus back to the bar the editor opened on, else as every component does.
     */
    revertFocus() {
        this.#focusBar() || super.revertFocus()
    }

    /**
     * @summary Hands focus back to the bar the editor opened on as the editor leaves the DOM, else as every
     * component does.
     */
    revertFocusOnDeparture() {
        this.#focusBar(this.id) || super.revertFocusOnDeparture()
    }

    /**
     * @summary Creates the form and fills it when the editor starts with a bound record.
     * @param {Object} config
     */
    construct(config) {
        this.hasCustomTitle = Boolean(config && Object.hasOwn(config, 'title') && config.title != null);

        super.construct(config);

        let me = this;

        me.refreshLocalizedTitle();
        me.createForm();
        me.record && me.syncFormFields(me.record)
    }

    /**
     * @summary Synchronizes `animateTargetId` when `barId` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetBarId(value, oldValue) {
        this.animateTargetId = value || null
    }

    /**
     * @summary Populates the form fields whenever `record` changes.
     * @param {Neo.data.Model|Object|null} value
     * @param {Neo.data.Model|Object|null} oldValue
     * @protected
     */
    afterSetRecord(value, oldValue) {
        this.form && this.syncFormFields(value)
    }

    /**
     * @summary Updates visibility of the `resourceId` field when `showResourceField` changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowResourceField(value, oldValue) {
        let
            me          = this,
            resField    = me.fieldMap.get('resourceId'),
            assignField = me.fieldMap.get('assignments'),
            showAssign  = me.shouldShowAssignmentField();

        if (resField) {
            resField.hidden = !me.shouldShowResourceField() || showAssign
        }

        if (assignField) {
            assignField.hidden = !showAssign
        }
    }

    /**
     * @summary Remembers an owner supplied title so locale changes keep it.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTitle(value, oldValue) {
        super.afterSetTitle(value, oldValue);

        if (!this.applyingLocalizedTitle && oldValue !== undefined) {
            this.hasCustomTitle = value != null
        }
    }

    /**
     * @summary Discards any unsaved edits, clears validation errors, and hides the dialog without writing to the record.
     */
    cancel() {
        let me = this;

        me.clearErrors();
        me.record && me.syncFormFields(me.record);
        me.hide()
    }

    /**
     * @summary Clears any active validation error states across the editor's form fields.
     */
    clearErrors() {
        this.fieldMap.forEach(field => {
            if (field?.error) {
                field.error = null
            }
        })
    }

    /**
     * @summary Builds the row that edits one bound of the bar: a `Neo.form.field.Date` and a `Neo.form.field.Time`
     * in the owner's timeline clock, the time list stepping by the axis' `snapMinutes`. Either field's message
     * opens across the whole row, below it (`errorPositionAbsolute`, placed by `EventEditor.css`), so the row
     * keeps its height.
     * @param {String} name Record field the pair writes
     * @param {String} label `'start'`, `'end'`, or a custom label text
     * @returns {Object} Container config
     */
    createDateTimeItem(name, label) {
        let me       = this,
            bound    = label === 'start' || label === 'end' ? label : null,
            dateText = bound ? me.t(`neo.timeline.eventEditor.field.${bound}`) : label,
            timeText = bound ? me.t(`neo.timeline.eventEditor.field.${bound}Time`) : `${label} time`;

        return {
            module: Container,
            cls   : ['neo-timeline-event-editor-datetime'],
            id    : `${me.id}__datetime__${name}`,
            layout: {ntype: 'hbox', align: 'start'},
            items : [{
                module               : DateField,
                clearable            : false,
                errorPositionAbsolute: true,
                flex                 : 1,
                id                   : `${me.id}__field__${name}`,
                labelText            : dateText,
                name,
                required             : true
            }, {
                module               : TimeField,
                clearable            : false,
                errorPositionAbsolute: true,
                hideLabel            : true,
                id                   : `${me.id}__field__${name}__time`,
                labelText            : timeText,
                maxValue             : '23:59',
                minValue             : '00:00',
                name                 : `${name}__time`,
                required             : true,
                stepSize             : 60 * (me.owner?.timeAxis?.snapMinutes || 15),
                width                : 120
            }]
        }
    }

    /**
     * @summary Builds the inner `Neo.form.Container`, standard timeline fields (`title`, `startDate`, `endDate`,
     * `percentDone`, `resourceId`), and the Cancel/Save footer toolbar.
     */
    createForm() {
        let
            me                  = this,
            {appName, windowId} = me,
            titleField          = me.getTitleField(),
            startDateField      = me.getStartDateField(),
            endDateField        = me.getEndDateField(),
            percentDoneField    = me.getPercentDoneField(),
            standardFields      = [
                {
                    module   : TextField,
                    clearable: false,
                    id       : `${me.id}__field__${titleField}`,
                    labelText: me.t('neo.timeline.eventEditor.field.title'),
                    name     : titleField,
                    required : true
                },
                me.createDateTimeItem(startDateField, 'start'),
                me.createDateTimeItem(endDateField,   'end'),
                {
                    module        : NumberField,
                    clearable     : false,
                    id            : `${me.id}__field__${percentDoneField}`,
                    labelText     : me.t('neo.timeline.eventEditor.field.progress'),
                    maxValue      : 100,
                    minValue      : 0,
                    name          : percentDoneField,
                    useSpinButtons: false
                },
                {
                    module       : SelectField,
                    displayField : 'name',
                    hidden       : !me.shouldShowResourceField() || me.shouldShowAssignmentField(),
                    id           : `${me.id}__field__resourceId`,
                    labelPosition: 'left',
                    labelText    : me.t('neo.timeline.eventEditor.field.resource'),
                    name         : 'resourceId',
                    options      : me.getResourceOptions(me.record),
                    valueField   : 'id'
                },
                {
                    module       : ChipField,
                    clearable    : false,
                    displayField : 'name',
                    hidden       : !me.shouldShowAssignmentField(),
                    id           : `${me.id}__field__assignments`,
                    labelPosition: 'left',
                    labelText    : me.t('neo.timeline.eventEditor.field.resources'),
                    name         : 'assignments',
                    store        : {data: me.shouldShowAssignmentField() ? me.getResourceOptions(me.record) : []},
                    valueField   : 'id'
                }
            ];

        me.form = Neo.create({
            module: FormContainer,
            appName,
            cls   : ['neo-timeline-event-editor-form'],
            flex  : 1,
            id    : `${me.id}__form`,
            // A row keeps its height, so a message below a field moves the rows under it instead of clipping it
            itemDefaults: {flex: 'none'},
            items       : standardFields,
            parentId    : me.id,
            windowId
        });

        // A date and time pair sits in its own row container
        me.form.items.forEach(item => {
            (item.name ? [item] : item.items).forEach(field => me.fieldMap.set(field.name, field))
        });

        // Register canonical aliases when owner field names are customized
        me.fieldMap.set('title',       me.fieldMap.get(titleField));
        me.fieldMap.set('startDate',   me.fieldMap.get(startDateField));
        me.fieldMap.set('endDate',     me.fieldMap.get(endDateField));
        me.fieldMap.set('percentDone', me.fieldMap.get(percentDoneField));

        me.footerToolbar = Neo.create({
            module  : Toolbar,
            appName,
            dock    : 'bottom',
            flex    : 'none',
            id      : `${me.id}__footer`,
            parentId: me.id,
            windowId,
            items   : [{
                module      : Button,
                cls         : ['neo-timeline-event-editor-cancel'],
                handler     : 'onCancelButtonClick',
                handlerScope: me,
                id          : `${me.id}__cancel`,
                text        : me.t('neo.timeline.eventEditor.action.cancel')
            }, {
                module      : Button,
                cls         : ['neo-timeline-event-editor-save'],
                handler     : 'onSaveButtonClick',
                handlerScope: me,
                id          : `${me.id}__save`,
                text        : me.t('neo.timeline.eventEditor.action.save')
            }]
        });

        me.add(me.form);
        me.headers = [...(me.headers || []), me.footerToolbar]
    }

    /**
     * @summary Cleans up `fieldMap` on teardown.
     * @param {...*} args
     */
    destroy(...args) {
        this.fieldMap.clear();
        super.destroy(...args)
    }

    /**
     * @summary Formats a valid `Date` instance in the owner's timeline clock as `'YYYY-MM-DDTHH:mm'`
     * (or `'YYYY-MM-DDTHH:mm:ss'` when seconds are non-zero).
     * @param {Date} date
     * @returns {String}
     */
    formatLocalDateTime(date) {
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
            return ''
        }

        let wall = (this.owner?.timeAxis || TimeAxis).wallTime(date);
        return wall.toISOString().slice(0, wall.getUTCSeconds() ? 19 : 16)
    }

    /**
     * @summary Converts a record field value into the representation stored on its form field.
     * @param {String} name
     * @param {*} value
     * @returns {*}
     */
    formatFieldValue(name, value) {
        let
            me               = this,
            startDateField   = me.getStartDateField(),
            endDateField     = me.getEndDateField(),
            percentDoneField = me.getPercentDoneField();

        if (name === startDateField || name === endDateField || name === 'startDate' || name === 'endDate') {
            if (value instanceof Date) {
                return me.formatLocalDateTime(value)
            }
            return value == null ? '' : String(value)
        }

        if (name === percentDoneField || name === 'percentDone') {
            return value == null || value === '' ? 0 : Number(value)
        }

        let field = me.fieldMap.get(name);

        if (field instanceof NumberField) {
            return value == null || value === '' ? null : Number(value)
        }

        return value ?? ''
    }

    /**
     * @summary Resolves unique assigned resource keys for `record`, aligned to the picker options' typed keys.
     * @param {Neo.data.Model|Object|null} [record=this.record]
     * @param {Array<{id: *, name: String}>} [options=this.getResourceOptions(record)]
     * @returns {Array}
     */
    getAssignmentResourceIds(record, options) {
        let me = this;

        record  ??= me.record;
        options ??= me.getResourceOptions(record);

        if (!record) {
            return []
        }

        let
            owner       = me.owner,
            assignments = typeof owner?.getTaskAssignments === 'function'
                ? owner.getTaskAssignments(record)
                : record.resourceId != null ? [{resourceId: record.resourceId}] : [],
            seen        = new Set(),
            ids         = [];

        assignments.forEach(item => {
            let rawId = item?.resourceId;
            if (rawId != null && !seen.has(String(rawId))) {
                seen.add(String(rawId));
                let option = options.find(opt => Events.sameResourceId(opt.id, rawId));
                ids.push(option ? option.id : rawId)
            }
        });

        return ids
    }

    /**
     * @summary The field of one bound that a refused save marks: its time field when only its time changed since
     * the editor opened, else its date field. As in {@link #validateBound}, the field the person has to fix carries
     * the error.
     * @param {String} name `'startDate'`, `'endDate'`, or the owner's configured field name
     * @returns {Neo.form.field.Base|null}
     * @protected
     */
    getBoundErrorField(name) {
        let
            me           = this,
            field        = me.resolveDateField(name),
            dateInput    = me.getField(field),
            timeInput    = me.getField(`${field}__time`),
            [date, time] = (me.initialValues[field] || '').split('T');

        return timeInput && dateInput?.value === date && timeInput.value !== time ? timeInput : dateInput
    }

    /**
     * @summary Computes the delta object between the form's current field values and the bound record.
     * @param {Object} [parsedDates={}]
     * @param {Date} [parsedDates.startDate]
     * @param {Date} [parsedDates.endDate]
     * @returns {Object} Only the fields whose values changed
     */
    getChanges({startDate, endDate}={}) {
        let
            me               = this,
            {record}         = me,
            changes          = {},
            titleField       = me.getTitleField(),
            startDateField   = me.getStartDateField(),
            endDateField     = me.getEndDateField(),
            percentDoneField = me.getPercentDoneField();

        if (!record) {
            return changes
        }

        let
            titleInput  = me.getField(titleField),
            startInput  = me.getField(startDateField),
            endInput    = me.getField(endDateField),
            pctInput    = me.getField(percentDoneField),
            resInput    = me.getField('resourceId'),
            assignInput = me.getField('assignments');

        if (titleInput && !me.isSameFieldValue(titleInput.value, me.initialValues[titleField])) {
            let nextTitle = titleInput.value == null ? '' : String(titleInput.value);
            if (nextTitle !== (record[titleField] ?? '')) {
                changes[titleField] = nextTitle
            }
        }

        if (startInput && !me.isSameFieldValue(me.getDateTimeValue(startDateField), me.initialValues[startDateField])) {
            let
                nextStart   = startDate instanceof Date ? startDate : me.parseDateValue(me.getDateTimeValue(startDateField)),
                rawPrev     = record[startDateField],
                prevStartMs = rawPrev instanceof Date ? rawPrev.getTime() : new Date(rawPrev).getTime();

            if (nextStart && !Number.isNaN(nextStart.getTime()) && nextStart.getTime() !== prevStartMs) {
                changes[startDateField] = nextStart
            }
        }

        if (endInput && !me.isSameFieldValue(me.getDateTimeValue(endDateField), me.initialValues[endDateField])) {
            let
                nextEnd   = endDate instanceof Date ? endDate : me.parseDateValue(me.getDateTimeValue(endDateField)),
                rawPrev   = record[endDateField],
                prevEndMs = rawPrev instanceof Date ? rawPrev.getTime() : new Date(rawPrev).getTime();

            if (nextEnd && !Number.isNaN(nextEnd.getTime()) && nextEnd.getTime() !== prevEndMs) {
                changes[endDateField] = nextEnd
            }
        }

        if (pctInput && !me.isSameFieldValue(pctInput.value, me.initialValues[percentDoneField])) {
            let
                rawPct  = pctInput.value,
                nextPct = rawPct === '' || rawPct == null ? 0 : Math.min(100, Math.max(0, Number(rawPct) || 0)),
                prevPct = record[percentDoneField] ?? 0;

            if (nextPct !== prevPct) {
                changes[percentDoneField] = nextPct
            }
        }

        if (assignInput && me.shouldShowAssignmentField()) {
            let
                nextIds = assignInput.getSubmitValue(),
                prevIds = me.initialValues.assignments || [];

            if (!me.sameResourceIdList(nextIds, prevIds)) {
                changes.assignments = nextIds
            }
        } else if (resInput && me.shouldShowResourceField() && !Events.sameResourceId(resInput.value, me.initialValues.resourceId)) {
            let
                nextRes = resInput.value,
                prevRes = record.resourceId;

            if (nextRes !== undefined && !Events.sameResourceId(nextRes, prevRes)) {
                changes.resourceId = nextRes
            }
        }

        return changes
    }

    /**
     * @summary Joins one bound's date and time fields into `'YYYY-MM-DDTHH:mm'` in the owner's timeline clock.
     * @param {String} name `'startDate'`, `'endDate'`, or the owner's configured field name
     * @returns {String} `''` while the date or the time is empty; an unreadable time is empty, never midnight
     */
    getDateTimeValue(name) {
        let
            me    = this,
            field = me.resolveDateField(name),
            date  = field && me.getField(field)?.value,
            time  = field && me.getField(`${field}__time`)?.value;

        return date && time ? `${date}T${time}` : ''
    }

    /**
     * @summary Resolves the `endDateField` name from {@link #owner}.
     * @returns {String}
     */
    getEndDateField() {
        return this.owner?.endDateField || 'endDate'
    }

    /**
     * @summary Returns the form field for `name`.
     * @param {String} name
     * @returns {Neo.form.field.Base|null}
     */
    getField(name) {
        return this.fieldMap.get(name) || null
    }

    /**
     * @summary Returns the current value of the form field `name`.
     * @param {String} name
     * @returns {*}
     */
    getFieldValue(name) {
        return this.resolveDateField(name) ? this.getDateTimeValue(name) : this.getField(name)?.value
    }

    /**
     * @summary Returns a snapshot object of all current form field values keyed by canonical and configured names.
     * @returns {Object}
     */
    getFieldValues() {
        let
            me               = this,
            titleField       = me.getTitleField(),
            startDateField   = me.getStartDateField(),
            endDateField     = me.getEndDateField(),
            percentDoneField = me.getPercentDoneField(),
            values           = {
                [titleField]      : me.getFieldValue(titleField),
                [startDateField]  : me.getFieldValue(startDateField),
                [endDateField]    : me.getFieldValue(endDateField),
                [percentDoneField]: me.getFieldValue(percentDoneField),
                title             : me.getFieldValue(titleField),
                startDate         : me.getFieldValue(startDateField),
                endDate           : me.getFieldValue(endDateField),
                percentDone       : me.getFieldValue(percentDoneField)
            };

        if (me.shouldShowAssignmentField()) {
            values.assignments = me.getField('assignments')?.getSubmitValue() || []
        } else if (me.shouldShowResourceField()) {
            values.resourceId = me.getFieldValue('resourceId')
        }

        return values
    }

    /**
     * @summary Falls back to the owning timeline container locale provider, since the editor dialog
     * renders detached from the container subtree.
     * @param {String} [ntype]
     * @returns {Neo.localization.Provider|null}
     */
    getLocaleProvider(ntype) {
        return super.getLocaleProvider(ntype) || this.owner?.getLocaleProvider?.(ntype) || null
    }

    /**
     * @summary Resolves the `percentDoneField` name from {@link #owner}.
     * @returns {String}
     */
    getPercentDoneField() {
        return this.owner?.percentDoneField || 'percentDone'
    }

    /**
     * @summary Builds the `{id, name}` options list for the resource fields from `owner.resourceStore` or `owner.store`.
     * @param {Neo.data.Model|Object|null} [record=this.record]
     * @returns {Array<{id: *, name: String}>}
     */
    getResourceOptions(record=this.record) {
        let
            me    = this,
            owner = me.owner,
            seen  = new Map();

        if (!me.shouldShowResourceField()) {
            return []
        }

        let
            resStore    = owner?.resourceStore,
            hasResStore = Boolean(owner && 'resourceStore' in owner),
            resKeyField = owner?.resourceIdField || resStore?.keyProperty || 'id',
            items       = hasResStore ? (resStore?.allItems || resStore)?.items || [] : (owner?.store?.items || []);

        items.forEach(item => {
            let
                id   = (!hasResStore ? owner?.timelineColumn?.getResourceId?.(item) : null) ?? item?.[resKeyField] ?? item?.id,
                name = item?.name ?? item?.title ?? (id != null ? String(id) : '');

            if (id != null && !seen.has(String(id))) {
                seen.set(String(id), {id, name: String(name)})
            }
        });

        if (typeof owner?.getTaskAssignments === 'function' && record) {
            owner.getTaskAssignments(record).forEach(assignment => {
                let id = assignment?.resourceId;
                if (id != null && !seen.has(String(id))) {
                    seen.set(String(id), {id, name: String(id)})
                }
            })
        }

        if (record?.resourceId != null && !seen.has(String(record.resourceId))) {
            seen.set(String(record.resourceId), {id: record.resourceId, name: String(record.resourceId)})
        }

        return [...seen.values()]
    }

    /**
     * @summary Resolves the `startDateField` name from {@link #owner}.
     * @returns {String}
     */
    getStartDateField() {
        return this.owner?.startDateField || 'startDate'
    }

    /**
     * @summary Resolves the `titleField` name from {@link #owner}.
     * @returns {String}
     */
    getTitleField() {
        return this.owner?.titleField || 'title'
    }

    /**
     * @summary Compares two form-level values for equality.
     * @param {*} a
     * @param {*} b
     * @returns {Boolean}
     */
    isSameFieldValue(a, b) {
        if (a === b) {
            return true
        }
        if ((a == null || a === '') && (b == null || b === '')) {
            return true
        }
        if (a instanceof Date && b instanceof Date) {
            return a.getTime() === b.getTime()
        }
        return false
    }

    /**
     * @summary Cancel button handler.
     * @param {Object} data
     */
    onCancelButtonClick(data) {
        this.cancel()
    }

    /**
     * @summary Escape key handler: cancels without writing to the bound record.
     */
    onKeyDownEscape() {
        this.cancel()
    }

    /**
     * @summary Refreshes every translated label in place, keeping unsaved draft values intact.
     * @param {Object} payload Locale provider notification
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.refreshLocalizedStrings()
    }

    /**
     * @summary Save button handler.
     * @param {Object} data
     */
    onSaveButtonClick(data) {
        this.save()
    }

    /**
     * @summary Binds the editor to `record` (and optional rendered `barId`) and shows the dialog.
     * @param {Neo.data.Model|Object|null} record
     * @param {String|null} [barId=null]
     * @returns {Neo.timeline.EventEditor}
     */
    openForRecord(record, barId=null) {
        let me = this;

        me.set({
            animateTargetId: barId  || null,
            barId          : barId  || null,
            record         : record || null
        });
        me.clearErrors();
        me.syncFormFields(me.record);
        me.show();

        return me
    }

    /**
     * @summary Parses a date field value (`Date`, timestamp, `'YYYY-MM-DD'` local day key, local `'YYYY-MM-DDTHH:mm(:ss)'`
     * string, or explicit-offset/UTC ISO datetime string) into a `Date` instance.
     * @param {Date|String|Number|null} rawValue
     * @returns {Date}
     */
    parseDateValue(rawValue) {
        if (rawValue instanceof Date) {
            return new Date(rawValue.getTime())
        }
        if (typeof rawValue === 'number') {
            return new Date(rawValue)
        }
        if (typeof rawValue === 'string') {
            let trimmed = rawValue.trim();
            if (!trimmed) {
                return new Date(NaN)
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
                return (this.owner?.timeAxis || TimeAxis).parseDayKey(trimmed)
            }
            let localMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(trimmed);
            if (localMatch) {
                let axis = this.owner?.timeAxis;
                if (axis) {
                    return axis.fromWallTime(new Date(trimmed.replace(' ', 'T') + 'Z'))
                }
                return new Date(
                    Number(localMatch[1]),
                    Number(localMatch[2]) - 1,
                    Number(localMatch[3]),
                    Number(localMatch[4]),
                    Number(localMatch[5]),
                    Number(localMatch[6] || 0),
                    Number((localMatch[7] || '0').padEnd(3, '0'))
                )
            }
            return new Date(trimmed)
        }
        return new Date(NaN)
    }

    /**
     * @summary Reprojects the dialog title, field labels and footer buttons for the active locale.
     * Field values and errors are left untouched, so an open draft survives a locale switch.
     */
    refreshLocalizedStrings() {
        let me = this;

        me.refreshLocalizedTitle();

        if (!me.form) {
            return
        }

        let labels = {
            [me.getTitleField()]               : 'neo.timeline.eventEditor.field.title',
            [me.getStartDateField()]           : 'neo.timeline.eventEditor.field.start',
            [`${me.getStartDateField()}__time`]: 'neo.timeline.eventEditor.field.startTime',
            [me.getEndDateField()]             : 'neo.timeline.eventEditor.field.end',
            [`${me.getEndDateField()}__time`]  : 'neo.timeline.eventEditor.field.endTime',
            [me.getPercentDoneField()]         : 'neo.timeline.eventEditor.field.progress',
            resourceId                         : 'neo.timeline.eventEditor.field.resource',
            assignments                        : 'neo.timeline.eventEditor.field.resources'
        };

        Object.entries(labels).forEach(([name, key]) => {
            let field = me.fieldMap.get(name);
            field && (field.labelText = me.t(key))
        });

        let [cancelButton, saveButton] = me.footerToolbar?.items || [];

        cancelButton && (cancelButton.text = me.t('neo.timeline.eventEditor.action.cancel'));
        saveButton   && (saveButton.text   = me.t('neo.timeline.eventEditor.action.save'))
    }

    /**
     * @summary Writes the translated default title unless the owner supplied its own.
     * @protected
     */
    refreshLocalizedTitle() {
        let me = this;

        if (!me.hasCustomTitle) {
            me.applyingLocalizedTitle = true;
            me.title                  = me.t('neo.timeline.eventEditor.title');
            me.applyingLocalizedTitle = false
        }
    }

    /**
     * @summary Returns the record field a date name addresses, accepting the canonical `startDate` and `endDate`.
     * @param {String} name
     * @returns {String|null} `null` when `name` is not a bound of the bar
     */
    resolveDateField(name) {
        let
            me    = this,
            start = me.getStartDateField(),
            end   = me.getEndDateField();

        if (name === start || name === 'startDate') return start;
        if (name === end   || name === 'endDate')   return end;
        return null
    }

    /**
     * @summary Compares two resource-id lists across numeric model keys and string values.
     * @param {Array} [a=[]]
     * @param {Array} [b=[]]
     * @returns {Boolean}
     * @protected
     */
    sameResourceIdList(a=[], b=[]) {
        return a.length === b.length && a.every((id, index) => Events.sameResourceId(id, b[index]))
    }

    /**
     * @summary Validates and commits changed fields through the owner hook or the record. Each attempt starts
     * without the last one's errors, so a refusal marks only the field it names, never beside an older one.
     * @returns {Object|Boolean|null}
     */
    save() {
        let
            me              = this,
            {owner, record} = me,
            startDateField  = me.getStartDateField(),
            endDateField    = me.getEndDateField();

        if (!record) {
            me.hide();
            return null
        }

        me.clearErrors();

        let
            startDate = me.parseDateValue(me.getDateTimeValue(startDateField)),
            endDate   = me.parseDateValue(me.getDateTimeValue(endDateField));

        if (!me.validateBound(startDateField, startDate, 'start') || !me.validateBound(endDateField, endDate, 'end')) {
            return false
        }

        if (endDate.getTime() < startDate.getTime()) {
            let endInput = me.getBoundErrorField(endDateField);

            if (endInput) {
                endInput.error = me.t('neo.timeline.eventEditor.error.endBeforeStart')
            }
            return false
        }

        if (!me.validateFields()) {
            return false
        }

        let
            changes = me.getChanges({startDate, endDate}),
            keys    = Object.keys(changes);

        if (!keys.length) {
            me.hide();
            return null
        }

        let result;
        if (typeof owner?.commitTimelineEdit === 'function') {
            result = owner.commitTimelineEdit(record, changes, {source: 'editor'});
            if (result === false || result?.status === 'refused') {
                let field = me.resolveDateField(keys[0]) ? me.getBoundErrorField(keys[0]) : me.getField(keys[0]);
                if (field) field.error = result?.message || me.t('neo.timeline.eventEditor.error.saveRefused');
                return false
            }
        } else {
            record.set(changes)
        }

        me.hide();

        return result ?? changes
    }

    /**
     * @summary Splits a `Date`, timestamp or date string, read in the owner's timeline clock, into one bound's
     * date and time fields.
     * @param {String} name `'startDate'`, `'endDate'`, or the owner's configured field name
     * @param {Date|Number|String|null} value
     */
    setDateTimeValue(name, value) {
        let
            me           = this,
            field        = me.resolveDateField(name),
            instant      = value == null || value === '' ? null : me.parseDateValue(value),
            [date, time] = instant && !Number.isNaN(instant.getTime()) ? me.formatLocalDateTime(instant).split('T') : [];

        me.getField(field).value              = date || null;
        me.getField(`${field}__time`).value = time ? time.slice(0, 5) : null
    }

    /**
     * @summary Sets the value of form field `name`; a bound of the bar takes a `Date` or a date string.
     * @param {String} name
     * @param {*} value
     */
    setFieldValue(name, value) {
        let
            me    = this,
            field = me.getField(name);

        if (me.resolveDateField(name)) {
            me.setDateTimeValue(name, value)
        } else if (field) {
            field.value = value
        }
    }

    /**
     * @summary Batch-updates multiple form field values from an object map.
     * @param {Object} [values={}]
     * @returns {Neo.timeline.EventEditor}
     */
    setFieldValues(values={}) {
        if (values && typeof values === 'object') {
            for (const [name, value] of Object.entries(values)) {
                this.setFieldValue(name, value)
            }
        }
        return this
    }

    /**
     * @summary Returns whether the multi-resource assignment chip selector is enabled.
     * @returns {Boolean}
     */
    shouldShowAssignmentField() {
        return Boolean(this.shouldShowResourceField() && this.owner?.assignmentStore)
    }

    /**
     * @summary Returns whether the resource selector is enabled.
     * @returns {Boolean}
     */
    shouldShowResourceField() {
        return Boolean(this.showResourceField)
    }

    /**
     * @summary Populates all form fields and option stores from `record` and records `initialValues`.
     * @param {Neo.data.Model|Object|null} record
     */
    syncFormFields(record) {
        let
            me               = this,
            titleField       = me.getTitleField(),
            startDateField   = me.getStartDateField(),
            endDateField     = me.getEndDateField(),
            percentDoneField = me.getPercentDoneField(),
            resInput         = me.fieldMap.get('resourceId'),
            assignInput      = me.fieldMap.get('assignments'),
            showResource     = me.shouldShowResourceField(),
            showAssign       = me.shouldShowAssignmentField(),
            options          = showResource ? me.getResourceOptions(record) : [];

        me.initialValues = {};

        // Ensure canonical aliases stay mapped to the owner's configured field names
        me.fieldMap.set('title',       me.fieldMap.get(titleField)       || me.fieldMap.get('title'));
        me.fieldMap.set('startDate',   me.fieldMap.get(startDateField)   || me.fieldMap.get('startDate'));
        me.fieldMap.set('endDate',     me.fieldMap.get(endDateField)     || me.fieldMap.get('endDate'));
        me.fieldMap.set('percentDone', me.fieldMap.get(percentDoneField) || me.fieldMap.get('percentDone'));

        if (resInput) {
            resInput.set({
                hidden : !showResource || showAssign,
                options
            })
        }

        if (assignInput) {
            let assignedIds = showAssign ? me.getAssignmentResourceIds(record, options) : [];

            assignInput.hidden = !showAssign;

            if (assignInput.store) {
                assignInput.store.data = options
            } else {
                assignInput.store = {data: options}
            }

            me.initialValues.assignments = assignedIds;
            assignInput.value            = assignedIds
        }

        for (const name of [startDateField, endDateField]) {
            me.setDateTimeValue(name, record ? record[name] : null);
            me.initialValues[name] = me.getDateTimeValue(name)
        }

        // The date and time rows have no name of their own and are filled above
        let uniqueFields = new Set((me.form?.items || []).filter(item => item.name));

        uniqueFields.forEach(field => {
            if (field === assignInput) {
                return
            }

            let name = field.name, rawValue = record ? record[name] : null;
            let formatted;
            if (field === resInput) {
                // The Select binds the option's typed key. Keep the record's original key until the user changes it.
                let option = field.options?.find(item => Events.sameResourceId(item.id, rawValue));
                formatted = option?.id ?? rawValue ?? null
            } else {
                formatted = record ? me.formatFieldValue(name, rawValue) : ''
            }

            me.initialValues[name] = formatted;
            field.value            = formatted
        });

        me.initialValues.title       = me.initialValues[titleField];
        me.initialValues.startDate   = me.initialValues[startDateField];
        me.initialValues.endDate     = me.initialValues[endDateField];
        me.initialValues.percentDone = me.initialValues[percentDoneField]
    }

    /**
     * @summary Whether one bound reads as a date. When it does not, the field the person has to fix carries the
     * error: the time field once its date is set, the date field otherwise.
     * @param {String} field The bound's date field name
     * @param {Date|null} value The bound as {@link #parseDateValue} read it
     * @param {String} label `'start'` or `'end'`
     * @returns {Boolean}
     * @protected
     */
    validateBound(field, value, label) {
        if (value && !Number.isNaN(value.getTime())) {
            return true
        }

        let
            me        = this,
            dateInput = me.getField(field),
            timeInput = me.getField(`${field}__time`);

        let boundLabel = label === 'start' || label === 'end'
            ? me.t(`neo.timeline.eventEditor.bound.${label}`)
            : label;

        if (dateInput?.value && timeInput) {
            timeInput.error = me.t('neo.timeline.eventEditor.error.invalidTime', {label: boundLabel})
        } else if (dateInput) {
            dateInput.error = me.t('neo.timeline.eventEditor.error.invalidDate', {label: boundLabel})
        }

        return false
    }

    /**
     * @summary Validates every field a person can see, so that each one which isn't valid shows its error.
     * @returns {Boolean} True when all of them are valid
     * @protected
     */
    validateFields() {
        return [...this.fieldMap.values()].filter(field => !field.hidden && !field.validate(false)).length === 0
    }
}

Catalog.registerDefaults(EventEditor.i18n, 'Neo.timeline.EventEditor');

export default Neo.setupClass(EventEditor);
