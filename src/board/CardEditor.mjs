import Button         from '../button/Base.mjs';
import CardItems      from './CardItems.mjs';
import Catalog        from '../localization/Catalog.mjs';
import CheckBox       from '../form/field/CheckBox.mjs';
import Component      from '../component/Base.mjs';
import DateField      from '../form/field/Date.mjs';
import DateUtil       from '../util/Date.mjs';
import Dialog         from '../dialog/Base.mjs';
import FormContainer  from '../form/Container.mjs';
import NumberField    from '../form/field/Number.mjs';
import SelectField    from '../form/field/Select.mjs';
import TextAreaField  from '../form/field/TextArea.mjs';
import TextField      from '../form/field/Text.mjs';
import Toolbar        from '../toolbar/Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * The model field types a Number field edits
 * @type {Set<String>}
 */
const numberTypes = new Set(['float', 'int', 'integer', 'number']);

/**
 * @summary The board's shared card editor dialog: one instance per board, holding a `Neo.form.Container` bound to the
 * active card's record and committing all changed fields in a single write.
 * @description `Neo.board.CardEditor` extends {@link Neo.dialog.Base} with `closeAction: 'hide'` so one dialog
 * instance serves the entire board (`editor.record = card.record`). When opened from a rendered card,
 * `animateTargetId` points at `card.id` so the dialog animates from and back to that card in the live browser.
 *
 * On {@link #save}, the editor diffs the form's current field values against the record:
 * - If the board's `statusField` or `laneField` changed, it routes the commit through
 *   `board.moveCard({record, status, lane, index: -1, fields: changed})`, which appends the card to the target column
 *   and merges all other changed fields into one `record.set()` call.
 * - Otherwise, if one or more fields changed, it calls `record.set(changed)` once.
 * - If nothing changed, or on {@link #cancel} / `Escape`, it writes nothing.
 *
 * The form follows the board's model. A standard field (title, description, status, lane, assignees, tags, progress,
 * color, due date) is built when the model declares it and an edit can write it, the title and status always, and the
 * model's other writable fields follow under labels read from their names. A store with another model rebuilds the
 * form on the next open. {@link #fields} names the form's fields instead.
 * @class Neo.board.CardEditor
 * @extends Neo.dialog.Base
 */
class CardEditor extends Dialog {
    /**
     * English labels and translator context for the editor chrome.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.board.cardEditor.action.cancel'    : {context: 'Discard the card edit and close the editor', default: 'Cancel'},
        'neo.board.cardEditor.action.delete'    : {context: 'Remove the card after the board confirms', default: 'Delete'},
        'neo.board.cardEditor.action.save'      : {context: 'Save the card edit and close the editor', default: 'Save'},
        'neo.board.cardEditor.field.assignees'  : {context: 'Label of the field listing the people assigned to the card', default: 'Assignees'},
        'neo.board.cardEditor.field.color'      : {context: 'Label of the card color field', default: 'Color'},
        'neo.board.cardEditor.field.description': {context: 'Label of the card description field', default: 'Description'},
        'neo.board.cardEditor.field.dueDate'    : {context: 'Label of the card due date field', default: 'Due date'},
        'neo.board.cardEditor.field.lane'       : {context: 'Label of the swimlane the card sits in', default: 'Lane'},
        'neo.board.cardEditor.field.progress'   : {context: 'Label of the card progress field', default: 'Progress'},
        'neo.board.cardEditor.field.status'     : {context: 'Label of the board column (status) the card sits in', default: 'Status'},
        'neo.board.cardEditor.field.tags'       : {context: 'Label of the card tags field', default: 'Tags'},
        'neo.board.cardEditor.field.title'      : {context: 'Label of the card title field', default: 'Title'},
        'neo.board.cardEditor.title'            : {context: 'Default dialog title of the card editor', default: 'Edit card'},
        'neo.board.cardEditor.title.new'        : {context: 'Dialog title of the card editor when it creates a card', default: 'New card'}
    }

    static config = {
        /**
         * @member {String} className='Neo.board.CardEditor'
         * @protected
         */
        className: 'Neo.board.CardEditor',
        /**
         * @member {String} ntype='board-card-editor'
         * @protected
         */
        ntype: 'board-card-editor',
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
         * @member {String[]} baseCls=['neo-board-card-editor','neo-dialog','neo-panel','neo-container']
         * @protected
         */
        baseCls: ['neo-board-card-editor', 'neo-dialog', 'neo-panel', 'neo-container'],
        /**
         * The owning board
         * @member {Neo.board.Container|null} board=null
         */
        board: null,
        /**
         * The card this editor was last opened from
         * @member {Neo.board.Card|null} card_=null
         * @reactive
         */
        card_: null,
        /**
         * Reuse the dialog across cards on the board
         * @member {String} closeAction='hide'
         */
        closeAction: 'hide',
        /**
         * @member {Boolean} draggable=false
         */
        draggable: false,
        /**
         * A map of field name -> labelText overrides. Unspecified standard fields (`assignees`, `color`,
         * `description`, `dueDate`, `lane`, `progress`, `status`, `tags`, `title`) are populated during construction
         * from the active locale (English without a catalog). Merged shallowly across subclass and instance configs so
         * any key explicitly supplied by a caller or subclass is preserved across locale switches, even when its text
         * matches the English default.
         * @example
         * {module: CardEditor, fieldLabels: {assignees: 'Recruiter', status: 'Stage', tags: 'Role', title: 'Name'}}
         * @member {Object} fieldLabels_
         * @reactive
         */
        fieldLabels_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {}
        },
        /**
         * The form's fields, in order. A name picks the standard field of that name, or the field the board's model
         * declares under it; an object is a field config of its own (`{module, name, labelText, ...}`). `null` builds
         * the standard fields the model declares, then the model's other fields. A board passes it through
         * `cardEditorConfig`.
         * @member {Array<String|Object>|null} fields=null
         */
        fields: null,
        /**
         * A compact form of card fields has no use for maximize: the header keeps its close action only.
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
         * The record currently bound to the editor form
         * @member {Object|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Boolean} resizable=false
         */
        resizable: false,
        /**
         * Optional dialog title override. When omitted (`null`), populated from `neo.board.cardEditor.title` in the
         * active locale (`'Edit card'` by default); any explicit caller or subclass value is preserved across locale
         * switches, even when equal to `'Edit card'`.
         * @member {String|null} title=null
         */
        title: null,
        /**
         * @member {Boolean} trapFocus=true
         */
        trapFocus: true
    }

    /**
     * True while {@link #refreshLocalizedStrings} writes the translated default title and field labels.
     * @member {Boolean} applyingLocalizedStrings=false
     * @protected
     */
    applyingLocalizedStrings = false
    /**
     * The field names whose {@link #fieldLabels} label the caller or a subclass explicitly supplied, which locale
     * changes must not overwrite. Starts as an empty Set.
     * @member {Set<String>} customFieldLabels
     */
    customFieldLabels = new Set()
    /**
     * Map of field name -> `Neo.form.field.Base` instance inside {@link #form}
     * @member {Map<String, Neo.form.field.Base>} fieldMap=new Map()
     */
    fieldMap = new Map()
    /**
     * The footer toolbar holding Delete, Cancel and Save buttons
     * @member {Neo.toolbar.Base|null} footerToolbar=null
     */
    footerToolbar = null

    /**
     * The draft row while the editor creates a card; null in edit mode. A draft never enters the store —
     * saving routes through `board.addCard`, Cancel and Escape discard it
     * @member {Object|null} draft=null
     */
    draft = null
    /**
     * True only while a Save hides the editor: that one exit hands no focus back to the page behind, because
     * {@link Neo.board.CardOperations#focusAddedCard} moves it to the new card itself. Every other exit —
     * Cancel, Escape, the header X — returns the focus through the default chain
     * @member {Boolean} focusHandoff=false
     */
    focusHandoff = false
    /**
     * Bumped on every open. A delete handoff listener captures the generation it was registered in and applies
     * only while it still matches, so a reopen during the animated hide — which lands on show without firing
     * hide — cannot leave a stale handoff armed for the next session
     * @member {Number} openGeneration=0
     */
    openGeneration = 0
    /**
     * The inner form container
     * @member {Neo.form.Container|null} form=null
     */
    form = null
    /**
     * The model the form's fields were built for. A derived form whose board store brings another model is rebuilt
     * on the next {@link #syncFormFields}.
     * @member {Neo.data.Model|null} formModel=null
     */
    formModel = null
    /**
     * True when the caller or a subclass supplied an explicit dialog title, which locale changes must not overwrite.
     * @member {Boolean} hasCustomTitle=false
     */
    hasCustomTitle = false
    /**
     * Snapshot of normalized initial field values when {@link #record} is bound, so untouched fields never report a
     * synthetic diff.
     * @member {Object} initialValues={}
     */
    initialValues = {}
    /**
     * The name of the standard lane field while the form holds it: the control that follows the board's swimlanes,
     * hidden and left out of the save while the board has none. A field that {@link #fields} supplies as a config of
     * its own is an ordinary field, whatever its name.
     * @member {String|null} laneControlName=null
     */
    laneControlName = null

    /**
     * @summary Records explicit caller or subclass title and field-label overrides before populating localized
     * defaults, then builds the form in the active locale.
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        super.construct(config);

        me.hasCustomTitle = me.title != null;
        Object.keys(me.fieldLabels || {}).forEach(name => me.customFieldLabels.add(name));

        me.refreshLocalizedStrings();
        me.createForm();
        me.record && me.syncFormFields(me.record)
    }

    /**
     * @summary Updates `animateTargetId` and `record` when a card is assigned
     * @param {Neo.board.Card|null} value
     * @param {Neo.board.Card|null} oldValue
     * @protected
     */
    afterSetCard(value, oldValue) {
        this.animateTargetId = value?.id || null;
        if (value?.record && this.record !== value.record) {
            this.record = value.record
        }
    }

    /**
     * @summary Updates existing form field labels in place when `fieldLabels` changes at runtime, preserving current
     * field values, the save comparison baseline, and the explicit `labelText` of any field config in {@link #fields}.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetFieldLabels(value, oldValue) {
        let me = this,
            ownLabels;

        if (oldValue !== undefined) {
            // Keep the explicit labelText of any field that {@link #fields} supplies as a config of its own
            ownLabels = new Set((me.fields || []).filter(entry => entry?.labelText != null).map(entry => entry.name));

            me.fieldMap.forEach((field, name) => {
                ownLabels.has(name) || (field.labelText = me.getFieldLabel(name))
            })
        }
    }

    /**
     * @summary Populates the form fields whenever `record` changes
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetRecord(value, oldValue) {
        this.form && this.syncFormFields(value)
    }

    /**
     * @summary Merges runtime `fieldLabels` updates shallowly over the current label map
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetFieldLabels(value, oldValue) {
        if (oldValue && value && !this.applyingLocalizedStrings) {
            Object.keys(value).forEach(name => this.customFieldLabels.add(name))
        }

        return oldValue ? {...oldValue, ...value} : value
    }

    /**
     * @summary Remembers whether a caller or subclass explicitly supplied a dialog title before Neo's equality check,
     * so assigning the active localized default string at runtime still locks ownership across locale switches.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetTitle(value, oldValue) {
        if (!this.applyingLocalizedStrings && oldValue !== undefined) {
            this.hasCustomTitle = value != null
        }

        return value
    }

    /**
     * @summary Fills the form with its fields, {@link #getFieldConfigs} and then {@link #ensureModelFields}, for the
     * model of the board's current store. The fields of an earlier build retire first, with the date pickers they own.
     */
    buildFields() {
        let me     = this,
            {form} = me;

        me.fieldMap.forEach(field => {
            field.dateSelector?.destroy?.()
        });

        me.fieldMap.clear();
        form.removeAll(true);

        me.formModel = me.board?.store?.model || null;
        form.add(me.getFieldConfigs());

        form.items.forEach(field => {
            me.fieldMap.set(field.name, field)
        });

        me.ensureModelFields()
    }

    /**
     * @summary Discards any unsaved edits and hides the dialog without writing to the record
     */
    cancel() {
        let me = this;

        if (me.draft) {
            me.draft = null;
            me.hide();
            return
        }

        me.record && me.syncFormFields(me.record);
        if (me.board && me.record) {
            me.card = me.board.getCard(me.record)
        }
        me.hide()
    }

    /**
     * @summary Builds the form container, its fields ({@link #buildFields}) and the Save/Cancel footer
     */
    createForm() {
        let me                  = this,
            {appName, windowId} = me;

        me.form = Neo.create({
            module  : FormContainer,
            appName,
            cls     : ['neo-board-card-editor-form'],
            flex    : 1,
            id      : `${me.id}__form`,
            parentId: me.id,
            windowId
        });

        me.buildFields();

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
                cls         : ['neo-board-card-editor-cancel'],
                handler     : 'onCancelButtonClick',
                handlerScope: me,
                id          : `${me.id}__cancel`,
                text        : me.t('neo.board.cardEditor.action.cancel')
            }, {
                module      : Button,
                cls         : ['neo-board-card-editor-save'],
                handler     : 'onSaveButtonClick',
                handlerScope: me,
                id          : `${me.id}__save`,
                text        : me.t('neo.board.cardEditor.action.save')
            }, {
                module      : Button,
                cls         : ['neo-board-card-editor-delete'],
                handler     : 'onDeleteButtonClick',
                handlerScope: me,
                hidden      : true,
                id          : `${me.id}__delete`,
                text        : me.t('neo.board.cardEditor.action.delete')
            }, {
                module: Component,
                cls   : ['neo-board-card-editor-refusal'],
                flex  : 1,
                hidden: true,
                id    : `${me.id}__refusal`,
                role  : 'alert'
            }]
        });

        me.add(me.form);
        me.headers = [...(me.headers || []), me.footerToolbar]
    }

    /**
     * @summary The config of a form field for a field of the model: a Number field for number types, a Date field
     * for `Date`, a CheckBox for `Boolean` and a Text field for the rest, labelled from its name (`startDate` reads
     * "Start date").
     * @param {String} name
     * @param {Object|null} [fieldDef] The model's field definition, when the model declares the field
     * @returns {Object}
     */
    createModelFieldConfig(name, fieldDef) {
        let me      = this,
            rawType = String(fieldDef?.type || '').toLowerCase(),
            module  = numberTypes.has(rawType) ? NumberField : rawType === 'date' ? DateField : rawType === 'boolean' ? CheckBox : TextField,
            config  = {
                module,
                appName  : me.appName,
                id       : `${me.id}__field__${name}`,
                labelText: me.getFieldLabel(name),
                name,
                windowId : me.windowId
            };

        if (module === NumberField) {
            Object.assign(config, {clearable: false, useSpinButtons: false})
        } else if (module === DateField) {
            Object.assign(config, {clearable: false, triggers: []})
        } else if (module === TextField) {
            config.clearable = false
        }

        return me.labelOnTop(config)
    }

    /**
     * @summary Asks the board's `confirmRemove` and, when confirmed, removes the edited card through
     * `board.removeCard`. The footer's Delete button calls this; it does nothing in create mode, without
     * `cardRemoval`, or on a read-only board. A refused removal keeps the editor open with the reason.
     * @returns {Promise<Object[]|null>|null}
     */
    deleteCard() {
        let me              = this,
            {board, record} = me;

        if (!board || !record || me.draft || board.cardRemoval !== true || board.editable === false) {
            return null
        }

        return board.confirmRemove([record]).then(confirmed => {
            if (!confirmed) {
                return null
            }

            let result = board.removeCard([record]);

            if (board.isRefusal(result, record)) {
                me.showRefusal(result.message);
                return null
            }

            let focusedRecord = board.selectionModel?.getFocusedRecord?.() ?? null,
                generation    = me.openGeneration;

            // The removal already moved the board's focused card to a neighbour. Once the editor has fully hidden —
            // the fade-out done, the page free — hand the focus back for this session only: a reopen during the
            // animated hide lands on show without firing hide, and must not leave a stale handoff armed
            me.on('hide', {
                fn  : () => generation === me.openGeneration && me.handDeleteFocusBack({board, record, focusedRecord}),
                once: true
            });

            me.hide();

            return result
        })
    }

    /**
     * @summary Cleans up child pickers and fields on teardown
     * @param {...*} args
     */
    destroy(...args) {
        this.fieldMap.forEach(field => {
            field.dateSelector?.destroy?.()
        });
        this.fieldMap.clear();
        super.destroy(...args)
    }

    /**
     * @summary Adds a form field ({@link #createModelFieldConfig}) for each field of the board's model the form does
     * not hold yet: the key, the order field and calculated fields stay out. A form that {@link #fields} names takes
     * none.
     */
    ensureModelFields() {
        let me          = this,
            {board}     = me,
            modelFields = board?.store?.model?.fields || [],
            keyProperty = board?.store?.keyProperty || board?.store?.model?.keyProperty || 'id',
            orderField  = board?.orderField || 'order';

        if (me.fields) {
            return
        }

        modelFields.forEach(fieldDef => {
            let name = fieldDef?.name;

            if (!name || name === keyProperty || name === orderField || fieldDef.calculate || me.fieldMap.has(name)) {
                return
            }

            let field = me.form.add(me.createModelFieldConfig(name, fieldDef));
            me.fieldMap.set(name, field)
        })
    }

    /**
     * @summary Converts a record field value into the representation stored on its form field. A `Date` becomes the
     * `yyyy-mm-dd` a Date field holds, so a date the user leaves alone compares equal and writes nothing.
     * @param {String} name
     * @param {*} value
     * @returns {*}
     */
    formatFieldValue(name, value) {
        let field = this.fieldMap.get(name);

        if (name === 'assignees') {
            if (Array.isArray(value)) {
                return value.map(person => typeof person === 'string' ? person : person?.name ?? '').filter(Boolean).join(', ')
            }
            return value ?? ''
        }

        if (name === 'tags') {
            if (Array.isArray(value)) {
                return value.join(', ')
            }
            return value ?? ''
        }

        if (name === 'progress') {
            return value == null || value === '' ? null : Number(value)
        }

        if (value instanceof Date && (name === 'dueDate' || field instanceof DateField)) {
            return DateUtil.convertToyyyymmdd(value)
        }

        if (field instanceof NumberField) {
            return value == null || value === '' ? null : Number(value)
        }

        if (field instanceof CheckBox) {
            return Boolean(value)
        }

        return value ?? ''
    }

    /**
     * @summary Computes the delta object between the form's current field values and the bound record
     * @returns {Object} Only the fields whose values changed
     */
    getChanges() {
        let me        = this,
            {record}  = me,
            changes   = {},
            laneField = me.board?.laneField || null;

        if (!record) {
            return changes
        }

        me.fieldMap.forEach((field, name) => {
            if (name === me.laneControlName && !laneField) {
                return
            }

            let
                currentRaw = me.getFieldValue(name),
                initialRaw = me.initialValues[name];

            if (me.isSameFieldValue(currentRaw, initialRaw)) {
                return
            }

            let parsed = me.parseFieldValue(name, currentRaw, record[name]);

            if (!me.isSameRecordValue(parsed, record[name])) {
                changes[name] = parsed
            }
        });

        return changes
    }

    /**
     * @summary Returns the form field for `name`
     * @param {String} name
     * @returns {Neo.form.field.Base|null}
     */
    getField(name) {
        return this.fieldMap.get(name) || null
    }

    /**
     * @summary The configs of the form's fields, in order: {@link #fields} when set, otherwise the standard fields
     * ({@link #getStandardFieldConfigs}) the board's model declares and lets an edit write, calculated ones staying
     * out. The title and status fields are always built, and a model that declares no fields keeps every standard
     * field. Records {@link #laneControlName}: the standard lane field is the lane control, a config of the same name
     * is not.
     * @returns {Object[]}
     */
    getFieldConfigs() {
        let me          = this,
            {board}     = me,
            model       = board?.store?.model,
            declared    = model?.fieldsMap?.size ? model.fieldsMap : null,
            standard    = me.getStandardFieldConfigs(),
            laneControl = standard.find(config => config.name === (board?.laneField || 'lane')),
            alwaysBuilt = [me.getTitleField(), board?.statusField || 'status'],
            configs;

        if (me.fields) {
            configs = me.fields.map(entry => Neo.isString(entry)
                ? standard.find(config => config.name === entry) || me.createModelFieldConfig(entry, model?.getField(entry))
                : {id: `${me.id}__field__${entry.name}`, ...entry})
        } else {
            configs = standard.filter(({name}) => !declared || alwaysBuilt.includes(name) || declared.has(name) && !declared.get(name).calculate)
        }

        me.laneControlName = configs.includes(laneControl) ? laneControl.name : null;

        return configs.map(config => me.labelOnTop(config))
    }

    /**
     * @summary Resolves the `labelText` for `name` from {@link #fieldLabels}, falling back to the role key for custom
     * `title`, `status` or `lane` fields and to the decamelized field name for model-derived fields
     * @param {String} name
     * @returns {String}
     */
    getFieldLabel(name) {
        let me          = this,
            labels      = me.fieldLabels,
            titleField  = me.getTitleField(),
            statusField = me.board?.statusField || 'status',
            laneField   = me.board?.laneField || 'lane';

        if (name === titleField) {
            return labels[titleField] ?? labels.title
        }
        if (name === statusField) {
            return labels[statusField] ?? labels.status
        }
        if (name === laneField) {
            return labels[laneField] ?? labels.lane
        }

        return labels[name] ?? Neo.capitalize(Neo.decamel(name).replace(/-/g, ' '))
    }

    /**
     * @summary Returns the current value of the form field `name`; a CheckBox answers whether it is checked
     * @param {String} name
     * @returns {*}
     */
    getFieldValue(name) {
        let field = this.getField(name);

        return field instanceof CheckBox ? field.checked : field?.value
    }

    /**
     * @summary While a Save hides the editor, closing it hands no focus back to the page behind — {@link #saveDraft}
     * sets {@link #focusHandoff} around that hide when the store still shows the new card, and the Save moves the
     * focus to the new card itself. A Save whose card the active filter hides, and every other exit — Cancel,
     * Escape, the header X, a delete — returns the focus through the default chain to the opener.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        return this.focusHandoff ? null : super.getFocusReturnTarget()
    }

    /**
     * @summary Builds the options list for the `lane` Select field from the board's columns and store
     * @param {Object|null} [record=this.record]
     * @returns {Object[]}
     */
    getLaneOptions(record=this.record) {
        let me        = this,
            {board}   = me,
            laneField = board?.laneField,
            seen      = new Map();

        if (!laneField) {
            return []
        }

        board.getColumnConfigs().forEach(config => {
            let lane = config.laneValue;
            if (lane != null && !seen.has(lane)) {
                seen.set(lane, {id: lane, name: String(lane)})
            }
        });

        board.store?.items.forEach(item => {
            let lane = item[laneField];
            if (lane != null && !seen.has(lane)) {
                seen.set(lane, {id: lane, name: String(lane)})
            }
        });

        if (record?.[laneField] != null && !seen.has(record[laneField])) {
            seen.set(record[laneField], {id: record[laneField], name: String(record[laneField])})
        }

        return [...seen.values()]
    }

    /**
     * @summary The configs of the standard fields, in form order: the title, description, status, lane, assignees,
     * tags, progress, color and due date of `Neo.board.CardModel`, the title, status and lane under the names the board
     * reads
     * @returns {Object[]}
     */
    getStandardFieldConfigs() {
        let me          = this,
            labels      = me.fieldLabels,
            titleField  = me.getTitleField(),
            statusField = me.board?.statusField || 'status',
            laneField   = me.board?.laneField || 'lane';

        return [
            {
                module   : TextField,
                clearable: false,
                id       : `${me.id}__field__${titleField}`,
                labelText: labels[titleField] ?? labels.title,
                name     : titleField
            },
            {
                module   : TextAreaField,
                clearable: false,
                id       : `${me.id}__field__description`,
                labelText: labels.description,
                name     : 'description'
            },
            {
                module      : SelectField,
                displayField: 'name',
                id          : `${me.id}__field__${statusField}`,
                labelText   : labels[statusField] ?? labels.status,
                name        : statusField,
                options     : me.getStatusOptions(me.record),
                valueField  : 'id'
            },
            {
                module      : SelectField,
                displayField: 'name',
                hidden      : !me.board?.laneField,
                id          : `${me.id}__field__${laneField}`,
                labelText   : labels[laneField] ?? labels.lane,
                name        : laneField,
                options     : me.getLaneOptions(me.record),
                valueField  : 'id'
            },
            {
                module   : TextField,
                clearable: false,
                id       : `${me.id}__field__assignees`,
                labelText: labels.assignees,
                name     : 'assignees'
            },
            {
                module   : TextField,
                clearable: false,
                id       : `${me.id}__field__tags`,
                labelText: labels.tags,
                name     : 'tags'
            },
            {
                module        : NumberField,
                clearable     : false,
                id            : `${me.id}__field__progress`,
                labelText     : labels.progress,
                maxValue      : 100,
                minValue      : 0,
                name          : 'progress',
                useSpinButtons: false
            },
            {
                module   : TextField,
                clearable: false,
                id       : `${me.id}__field__color`,
                labelText: labels.color,
                name     : 'color'
            },
            {
                module   : DateField,
                clearable: false,
                id       : `${me.id}__field__dueDate`,
                labelText: labels.dueDate,
                name     : 'dueDate',
                triggers : []
            }
        ]
    }

    /**
     * @summary Builds the options list for the `status` Select field from the board's columns
     * @param {Object|null} [record=this.record]
     * @returns {Object[]}
     */
    getStatusOptions(record=this.record) {
        let me          = this,
            {board}     = me,
            statusField = board?.statusField || 'status',
            seen        = new Map();

        board?.getColumnConfigs().forEach(config => {
            if (config.status != null && !seen.has(config.status)) {
                seen.set(config.status, {id: config.status, name: String(config.title ?? config.status)})
            }
        });

        if (record?.[statusField] != null && !seen.has(record[statusField])) {
            seen.set(record[statusField], {id: record[statusField], name: String(record[statusField])})
        }

        return [...seen.values()]
    }

    /**
     * @summary Resolves the field name used by the active card's or board's `title` item
     * @returns {String}
     */
    getTitleField() {
        return CardItems.getTitleField(this.card?.getCardItems?.() || this.board?.cardItems)
    }

    /**
     * @summary Hands the focus back after the editor hid following a delete. To the board's focused card — the
     * neighbour the removal already moved it to — through {@link Neo.board.CardOperations#focusAddedCard}; when
     * no survivor is left anywhere, to the emptied column's add button when it is visible, else to the board
     * itself. The editor's id is the restoreFrom origin, so the engine applies the handoff only because the
     * focus departed from the hiding editor.
     * @param {Object} options
     * @param {Neo.board.Container} options.board
     * @param {Object} options.record The removed record
     * @param {Object|null} options.focusedRecord The board's focused record after the removal
     * @protected
     */
    handDeleteFocusBack({board, record, focusedRecord}) {
        let me = this;

        if (focusedRecord) {
            board.focusAddedCard(focusedRecord, me.id).catch(() => {})
        } else {
            let column = board.getColumn(record[board.statusField || 'status'], board.laneField ? record[board.laneField] : null),
                button = column?.addButton;

            if (button && !button.isDestroyed && !button.hidden) {
                button.focus({id: button.id, restoreFrom: me.id})
            } else {
                board.focus({children: true, id: board.id, restoreFrom: me.id})
            }
        }
    }

    /**
     * @summary Compares two form-level values for equality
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
        if (Array.isArray(a) && Array.isArray(b)) {
            return a.length === b.length && a.every((item, index) => item === b[index])
        }
        return false
    }

    /**
     * @summary Compares a parsed field value against the current record value
     * @param {*} nextValue
     * @param {*} prevValue
     * @returns {Boolean}
     */
    isSameRecordValue(nextValue, prevValue) {
        if (nextValue === prevValue) {
            return true
        }
        if ((nextValue == null || nextValue === '') && (prevValue == null || prevValue === '')) {
            return true
        }
        if (Array.isArray(nextValue) && Array.isArray(prevValue)) {
            return nextValue.length === prevValue.length && nextValue.every((item, index) => item === prevValue[index])
        }
        return false
    }

    /**
     * @summary A text-like field's config with its label on top, where the native status select draws its own. A
     * config that names its `labelPosition` keeps it. The test reads the prototype chain: `instanceof` against a Neo
     * class does not answer for a prototype.
     * @param {Object} config
     * @returns {Object}
     * @protected
     */
    labelOnTop(config) {
        let proto = config.module?.prototype;

        return proto && (proto === TextField.prototype || TextField.prototype.isPrototypeOf(proto)) ? {labelPosition: 'top', ...config} : config
    }

    /**
     * @summary Cancel button handler
     * @param {Object} data
     */
    onCancelButtonClick(data) {
        this.cancel()
    }

    /**
     * @summary Delete button handler: asks the board's `confirmRemove`, then removes the card
     * @param {Object} data
     */
    onDeleteButtonClick(data) {
        this.deleteCard()
    }

    /**
     * @summary Escape key handler: cancels without writing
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
     * @summary Save button handler
     * @param {Object} data
     */
    onSaveButtonClick(data) {
        this.save()
    }

    /**
     * @summary Binds the editor to `card` (and `record`) and shows the dialog
     * @param {Neo.board.Card|null} card
     * @param {Object|null} [record=card?.record]
     * @returns {Neo.board.CardEditor}
     */
    openForCard(card, record=card?.record) {
        let me = this;

        me.draft         = null;
        me.focusHandoff  = false;
        me.openGeneration++;

        me.set({
            animateTargetId: card?.id || null,
            card           : card     || null
        });
        me.record = record || null;
        me.refreshLocalizedStrings();
        me.syncFormFields(me.record);
        me.syncEditable();
        me.showRefusal(null);
        me.show();

        return me
    }

    /**
     * @summary Binds the editor to a draft row and shows it in create mode. The draft never enters the store:
     * saving routes through `board.addCard`, and Cancel or Escape discard it. The dialog titles itself with the
     * create string and hides the Delete button.
     * @param {Object} draft The plain row from `board.createCardData`
     * @param {Object} [options={}]
     * @param {String|null} [options.lane=null] The draft's swimlane value
     * @param {String} [options.status] The draft's column status
     * @returns {Neo.board.CardEditor}
     */
    openForDraft(draft, {lane=null, status}={}) {
        let me = this;

        me.focusHandoff = false;
        me.openGeneration++;

        me.set({
            animateTargetId: null,
            card           : null
        });

        me.draft  = draft;
        me.record = draft;

        me.refreshLocalizedStrings();
        me.syncFormFields(draft);
        me.syncEditable();
        me.showRefusal(null);
        me.show();

        return me
    }

    /**
     * @summary Parses a form field's raw value back into the record's field shape
     * @param {String} name
     * @param {*} rawValue
     * @param {*} currentRecordValue
     * @returns {*}
     */
    parseFieldValue(name, rawValue, currentRecordValue) {
        if (name === 'assignees' || name === 'tags') {
            if (Array.isArray(rawValue)) {
                return [...rawValue]
            }
            if (rawValue == null || rawValue === '') {
                return []
            }
            return String(rawValue).split(',').map(part => part.trim()).filter(Boolean)
        }

        let field = this.fieldMap.get(name);

        if (name === 'progress' || field instanceof NumberField) {
            return rawValue === '' || rawValue == null ? null : Number(rawValue)
        }

        if (field instanceof CheckBox) {
            return Boolean(rawValue)
        }

        if (rawValue === '' && currentRecordValue === null) {
            return null
        }

        return rawValue
    }

    /**
     * @summary Projects the dialog title, the standard field labels and the footer buttons into the active locale.
     * A title or a field label the caller supplied stays as it is; field values are left untouched, so an open
     * draft survives a locale switch.
     */
    refreshLocalizedStrings() {
        let me           = this,
            labels       = {},
            updates      = {fieldLabels: labels},
            footerItems  = me.footerToolbar?.items || [],
            cancelButton = footerItems.find(item => item.id === `${me.id}__cancel`),
            deleteButton = footerItems.find(item => item.id === `${me.id}__delete`),
            saveButton   = footerItems.find(item => item.id === `${me.id}__save`);

        ['assignees', 'color', 'description', 'dueDate', 'lane', 'progress', 'status', 'tags', 'title'].forEach(name => {
            if (!me.customFieldLabels.has(name)) {
                labels[name] = me.t(`neo.board.cardEditor.field.${name}`)
            }
        });

        if (!me.hasCustomTitle) {
            updates.title = me.t(me.draft ? 'neo.board.cardEditor.title.new' : 'neo.board.cardEditor.title')
        }

        me.applyingLocalizedStrings = true;
        try {
            me.set(updates)
        } finally {
            me.applyingLocalizedStrings = false
        }

        cancelButton && (cancelButton.text = me.t('neo.board.cardEditor.action.cancel'));
        deleteButton && (deleteButton.text = me.t('neo.board.cardEditor.action.delete'));
        saveButton   && (saveButton.text   = me.t('neo.board.cardEditor.action.save'))
    }

    /**
     * @summary Diffs the form values against {@link #record} and commits in one write:
     * routes status or lane changes through `board.moveCard({record, status, lane, index: -1, fields: changed})`,
     * otherwise calls `record.set(changed)` once, and writes nothing when nothing changed.
     * @description A reload or a replacement store can retire {@link #record} while the editor is open. Save then
     * writes nothing: the editor rebinds to the board's current Record of the same key and stays open with its values,
     * or hides when the key is gone, and the board announces either outcome.
     *
     * A move the board refuses writes nothing and keeps the editor open with its values and the reason. So does a field
     * that isn't valid, which shows its error. A board with `editable: false` saves nothing.
     * @returns {Object|null} The committed changes, or null when nothing was written
     */
    save() {
        let me              = this,
            {board, record} = me,
            current         = board && record ? (board.store && board.getSourceRecord(board.getKey(record))) || null : record,
            changes, keys, lane, laneChanged, laneField, moved, status, statusChanged, statusField;

        if (board?.editable === false) {
            return null
        }

        if (me.draft) {
            return me.saveDraft()
        }

        if (current !== record) {
            board.announce(current ? 'The card changed before it was saved, so nothing was saved' : 'The card is gone, so nothing was saved');

            if (current) {
                me.card   = board.getCard(current);
                me.record = current
            } else {
                me.hide()
            }

            return null
        }

        if (!me.validateFields()) {
            return null
        }

        changes     = me.getChanges();
        keys        = Object.keys(changes);
        statusField = board?.statusField || 'status';
        laneField   = board?.laneField || null;

        if (!record || !keys.length) {
            if (board && record) {
                me.card = board.getCard(record)
            }
            me.hide();
            return null
        }

        statusChanged = Object.hasOwn(changes, statusField) && changes[statusField] !== record[statusField];
        laneChanged   = Boolean(laneField && Object.hasOwn(changes, laneField) && changes[laneField] !== record[laneField]);

        if ((statusChanged || laneChanged) && board) {
            status = statusChanged ? changes[statusField] : record[statusField];
            lane   = laneField ? (laneChanged ? changes[laneField] : record[laneField]) : null;

            moved = board.moveCard({
                record,
                status,
                lane,
                index : -1,
                fields: changes
            });

            if (board.isRefusal(moved, record)) {
                me.showRefusal(moved.message);
                return null
            }
        } else {
            record.set(changes)
        }

        if (board) {
            me.card = board.getCard(record)
        }
        me.hide();

        return changes
    }

    /**
     * @summary Saves the create-mode draft through `board.addCard`: one store change, ranked and announced by the
     * board. A refused or unresolvable add keeps the editor open with the reason; a saved draft clears and hides.
     * A draft key another record took while the editor was open is left out of the fields, so the board generates a
     * fresh one — a key the user typed themselves still refuses.
     * @returns {Object|null} The committed changes, or null when nothing was written
     * @protected
     */
    saveDraft() {
        let me                     = this,
            {board, record: draft} = me,
            changes                = me.getChanges(),
            fields                 = {...draft, ...changes},
            keyProperty            = board?.store?.keyProperty ?? 'id',
            laneField              = board?.laneField || null,
            statusField            = board?.statusField || 'status',
            lane                   = laneField ? (Object.hasOwn(changes, laneField) ? changes[laneField] : (draft[laneField] ?? null)) : null,
            status                 = Object.hasOwn(changes, statusField) ? changes[statusField] : draft[statusField],
            result;

        if (!board || !me.validateFields()) {
            return null
        }

        // Another record took the draft's key while the editor was open: leave the key out, so createCardData()
        // generates a fresh one — unless the user typed the key themselves, whose intent must not be overridden
        if (!Object.hasOwn(changes, keyProperty) && board.getSourceRecord(board.getKey(draft))) {
            delete fields[keyProperty]
        }

        result = board.addCard({fields, lane, status});

        if (result == null) {
            me.showRefusal('The column is gone, so nothing was saved');
            return null
        }

        if (board.isRefusal(result, draft)) {
            me.showRefusal(result.message);
            return null
        }

        // The Save hands the focus to the new card itself: only this exit returns no focus target, so the page
        // behind takes none back while the editor hides. The flag clears on the hide event, after the fade-out.
        // A card the active filter hides has no rendered card to focus, so the default chain returns the focus
        // to the opener, like after Cancel
        if (board.store.get(board.getKey(result)) != null) {
            me.focusHandoff = true;
            me.on('hide', {fn: () => me.focusHandoff = false, once: true})
        }

        me.hide();

        // The editor holds the new card now: a second Save edits it instead of mourning the draft
        me.set({
            card  : board.getCard(result),
            draft : null,
            record: result
        });

        // The user's own action moves the focus onto the new card, guarded by the engine
        board.focusAddedCard(result, me.id).catch(() => {});

        return changes
    }

    /**
     * @summary Sets the value of form field `name`; a CheckBox is checked for a truthy value
     * @param {String} name
     * @param {*} value
     */
    setFieldValue(name, value) {
        let field = this.getField(name);

        if (field instanceof CheckBox) {
            field.checked = Boolean(value)
        } else if (field) {
            field.value = value
        }
    }

    /**
     * @summary Shows why the board refused the save beside the footer buttons, or clears it. The dialog covers the board's
     * live region, so the editor says it itself.
     * @param {String|null} message
     */
    showRefusal(message) {
        this.footerToolbar?.items?.find(item => item.id === `${this.id}__refusal`)?.set({hidden: !message, text: message})
    }

    /**
     * @summary Shows the Save button only while the board is editable, and the Delete button only while the board
     * is editable, `cardRemoval` is on and the editor is not creating a card
     */
    syncEditable() {
        let me           = this,
            footerItems  = me.footerToolbar?.items || [],
            deleteButton = footerItems.find(item => item.id === `${me.id}__delete`),
            saveButton   = footerItems.find(item => item.id === `${me.id}__save`),
            editable     = me.board?.editable !== false;

        saveButton   && (saveButton.hidden   = !editable);
        deleteButton && (deleteButton.hidden = !editable || me.board?.cardRemoval !== true || Boolean(me.draft))
    }

    /**
     * @summary Populates all form fields and option stores from `record` and records `initialValues`. A derived form
     * whose board store brings another model than the one it was built for is rebuilt first ({@link #buildFields}); a
     * form that {@link #fields} names keeps its fields.
     * @param {Object|null} record
     */
    syncFormFields(record) {
        let me          = this,
            {board}     = me,
            statusField = board?.statusField || 'status',
            statusInput, laneInput;

        if (!me.fields && me.formModel !== (board?.store?.model || null)) {
            me.buildFields()
        }

        me.ensureModelFields();
        me.initialValues = {};

        statusInput = me.fieldMap.get(statusField);
        if (statusInput) {
            statusInput.options = me.getStatusOptions(record)
        }

        laneInput = me.laneControlName && me.fieldMap.get(me.laneControlName);
        laneInput?.set({
            hidden : !board?.laneField,
            options: me.getLaneOptions(record)
        });

        me.fieldMap.forEach((field, name) => {
            let formatted = record ? me.formatFieldValue(name, record[name]) : '';

            me.initialValues[name] = formatted;
            me.setFieldValue(name, formatted)
        })
    }

    /**
     * @summary Validates every field a person can see, so that each one which isn't valid shows its error. The lane
     * field of a board without lanes is hidden and empty, and nobody could correct it.
     * @returns {Boolean} True when all of them are valid
     * @protected
     */
    validateFields() {
        return [...this.fieldMap.values()].filter(field => !field.hidden && !field.validate(false)).length === 0
    }
}

Catalog.registerDefaults(CardEditor.i18n, 'Neo.board.CardEditor');

export default Neo.setupClass(CardEditor);
