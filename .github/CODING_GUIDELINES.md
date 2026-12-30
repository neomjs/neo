# neo.mjs Coding Guidelines

Inside the neo repo the following coding guidelines are mandatory.
They ensure a high code quality and consistency.
We strongly recommend to also stick to them when creating your own workspaces and apps via `npx neo-app`.

In case you do find spots inside the neo.mjs code base which do not stick to the new guidelines,
you are very welcome to create a ticket here: https://github.com/neomjs/neo/issues.
Once approved, sending a PR is also highly appreciated (an easy way to get into the contributors list).

In the long run, we are planning to convert as many of the rules as possible into linter specs.

## Content
1. General rules
2. Import statements
3. Neo className
4. Anatomy of a neo class / JS module
5. Config order
6. Formatting vdom
7. Container items
8. Class methods
9. data.Model fields
10. Misc
11. JSDoc type expressions
12. Compact JSDoc blocks


## 1. General rules
* (1) The neo.mjs code base follows the "easy to read for the human eye" paradigm.
* (2) A lot of the code is using block-formatting. Inside Jetbrains IDEs like WebStorm you can use the
`align: 'On colon'` setting.
* (3) Use single quotes over double quotes.
* (4) Never use more than 1 empty line.
* (5) For indentation, we are using 4 spaces (no tab chars).
* (6) A lot of items inside various spots are ordered alphabetically.
* (6a) **`SCREAMING_SNAKE_CASE` is strictly forbidden across Neo-owned identifiers — zero exceptions.**
  + Use `lowerCamelCase` for constants, module-scope immutable tables, static and instance class fields, methods, parameters, re-export aliases, and local bindings (for example, `const labelShaders = ...`, `const deskRoles = ...`, `static defaultDoneStatuses = ...`).
  + External wire-protocol or API keys inside object literals (for example, `'RUN_STARTED'`, `'CHANGES_REQUESTED'`, `'MALWARE_DETECTED'`) **must** be quoted string literals at the boundary rather than unquoted JavaScript identifiers.
  + Read-only external platform property accesses (`gl.ARRAY_BUFFER`, `Node.ELEMENT_NODE`, `process.env.NODE_ENV`) and boundary destructuring into `lowerCamelCase` locals (`let {FOO_BAR: fooBar} = externalObject`) remain valid.
  + `npm run check-coding-guidelines` enforces this across `{src,apps,examples,docs/app}/**/*.mjs` as `no-screaming-snake-case`.

## 2. import statements
```javascript
import Container           from '../../../node_modules/neo.mjs/src/container/Base.mjs';
import EarthquakesTable    from './earthquakes/Table.mjs';
import GoogleMapsComponent from '../../../node_modules/neo.mjs/src/component/wrapper/GoogleMaps.mjs';
import Toast               from '../../../node_modules/neo.mjs/src/component/Toast.mjs';
import ViewController      from './MainViewController.mjs';
import ViewModel           from './MainViewModel.mjs';
```
* (7) Use block formatting. This makes it easy to spot invalid paths.
* (8) Use single quotes.
* (9) Imports get sorted by module name. There are ongoing discussions if we should switch to a path based sorting instead.
* (10) Feel free to rename module import names as needed. Neo classes are using the default export.

## 3. Neo className
Examples:
```
Neo.component.Base
Neo.data.Store
Neo.tab.header.Button
```
* (11) class names strictly follow the folder and file structure.
* (12) class names start with
  + your app name like `MyApp` which maps to `./apps/myapp`
  + or `Neo` which maps to `./src`
* (13) the first item is formatted in pascal-case or upper-case for abbreviations.
* (14) class names use dots => `.` instead of `/`, so it is important that you do not use dots within item names.
* (15) the last item (class file) is using pascal-case as well.
* (16) all items in between (folders) use lower-case syntax.
* (17) `ntype` is using lower-case syntax as well.

## 4. Anatomy of a neo class / JS module

The guard `check-class-module-scope.mjs` enforces one top-level class per `{src,apps,examples}/**/*.mjs` file. Only immutable internal constants belong between imports and the class; name them in `lowerCamelCase` (never `SCREAMING_SNAKE_CASE` — see [§1 (6a)](#1-general-rules)).
Behaviour lives on the class, because module scope is not reachable by a subclass, a mixin or
`Neo.overwrites`: see [§8 Class methods](#8-class-methods).

```javascript
import Component from '../component/Base.mjs';
import NeoArray  from '../util/Array.mjs';

/**
 * @summary A button with text, an icon and a badge, which runs a handler, opens a menu or a URL, or changes the route.
 *
 * This class extends `Neo.component.Base` and offers comprehensive configurations for
 * text, icons, badges, and event handling. It supports advanced features like
 * internal routing, external URL redirection, and optional ripple effects on click.
 * This class serves as the foundation for other specialized button types like
 * SplitButton, TabHeaderButton, and GridHeaderButton.
 *
 * @class Neo.button.Base
 * @extends Neo.component.Base
 * @see Neo.examples.button.base.MainContainer
 */
class Base extends Component {
    /**
     * Valid values for badgePosition
     * @member {String[]} badgePositions=['bottom-left','bottom-right','top-left','top-right']
     * @protected
     * @static
     */
    static badgePositions = ['bottom-left', 'bottom-right', 'top-left', 'top-right']
    /**
     * Valid values for iconPosition
     * @member {String[]} iconPositions=['top','right','bottom','left']
     * @protected
     * @static
     */
    static iconPositions = ['top', 'right', 'bottom', 'left']

    static config = {
        /**
         * @member {String} className='Neo.button.Base'
         * @protected
         */
        className: 'Neo.button.Base',
        /**
         * @member {String} ntype='button'
         * @protected
         */
        ntype: 'button',
        /**
         * Change the browser hash value on click
         * @member {String|null} route_=null
         * @reactive
         */
        route_: null,
        /**
         * True adds an expanding circle on click
         * @member {Boolean} useRippleEffect_=true
         * @reactive
         */
        useRippleEffect_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'button', type: 'button', cn: [
            {tag: 'span', cls: ['neo-button-glyph']},
            {tag: 'span', cls: ['neo-button-text']},
            {cls: ['neo-button-badge']},
            {cls: ['neo-button-ripple-wrapper'], cn: [
                {cls: ['neo-button-ripple']}
            ]}
        ]}
    }

    /**
     * Aborts the ripple cleanup wait of the latest click. Null while no ripple runs.
     * @member {AbortController|null} #rippleController=null
     * @private
     */
    #rippleController = null
    /**
     * Time in ms for the ripple effect when clicking on the button.
     * Only active if useRippleEffect is set to true.
     * @member {Number} rippleEffectDuration=400
     */
    rippleEffectDuration = 400

    /**
     * Triggered after the route config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetRoute(value, oldValue) {
        let me = this;

        value && me.addDomListeners({
            click: me.changeRoute,
            scope: me
        });
    }

    /**
     * Triggered before the iconPosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetIconPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'iconPosition');
    }

    /**
     * Convenience shortcut
     * @returns {Object}
     */
    getIconNode() {
        return this.getVdomRoot().cn[0];
    }
}

export default Neo.setupClass(Base);
```

* (18) Use JSDoc based comments for all top-level items (classes, methods, configs).
  + For class top-level comments, a `@summary` tag is **mandatory**. It **must** be the first tag and **must** be followed by an empty line, then a detailed description of the class.
  + Single-line tags like `@class` and `@extends` do not require an empty line after them.
  + `npm run check-coding-guidelines` enforces the first tag as `class-summary-first`.
* (19) Class content order:
  - static configs (ordered alphabetically)
  - static config as the last item. This one does not need a comment, but is prefixed with an empty line.
  - non-static class fields (ordered alphabetically)
  - construct() in case you are using it
  - all other class methods are ordered alphabetically and are prefixed with an empty line.
  - `npm run check-coding-guidelines` enforces the method order as `method-order`: non-static methods in plain string order, a private method by its name without the `#`. `construct()`, getters, setters and static methods are not compared.
* (20) Module order:
  - Import statements formatted according to 1.
  - empty line
  - class definition
  - empty line
  - Neo.setupClass(<ClassName>)
  - empty line
  - export statement
  - empty line

Runtime classes extend `Neo.core.Base` or one of its subclasses and register with
`Neo.setupClass` in the module or factory that defines them. This includes internal helpers,
local class declarations, and class expressions. `src/core/Base.mjs` defines the class-system root.
Use `Neo.create` to construct instances so their configs and lifecycle hooks run. Registered classes
also support `Neo.overwrites`.

`buildScripts/util/check-coding-guidelines.mjs` checks registration and locally
detectable superclass violations in `src`, `apps`, `examples`, and `docs/app`.
The baseline records existing findings by source path and class. The base-revision
check rejects new findings recorded in the baseline.

## 5. Config order

## JSDoc for Configs

To ensure consistency and enable static analysis, the following JSDoc standards for configs are mandatory.

### The `@reactive` Tag

A config is considered **reactive** if its definition within the `static config` block (anywhere in its prototype chain) ends with a trailing underscore (`_`). This is the single source of truth for reactivity.

- The `@reactive` tag **MUST** be included in the JSDoc comment block for any config that is reactive.
- This tag signals that the framework generates public `get()` and `set()` methods, along with `beforeGet`, `beforeSet`, and `afterSet` hooks.

`npm run check-coding-guidelines` checks each locally declared `foo_` for a standalone `@reactive`
tag line. A subclass may override it as `foo` and retain the tag. `npm run check-reactive-tags`
checks inherited reactivity using the generated class documentation.

**Correct Example:**
```javascript
/**
 * My cool reactive property.
 * @member {Boolean} myProperty_=true
 * @reactive
 */
myProperty_: true,
```

### The `@protected` Tag

The `@protected` tag restricts a config to internal use within a class and its subclasses. It should be used sparingly.

- This tag **MUST ONLY** be used for configs that are not intended to be part of the public API for component instantiation or modification.
- A prime example is the `className` config, which is an internal detail.
- It **MUST NOT** be used for configs that developers are expected to use, such as `items`, `layout`, `style`, `width`, etc.

**Correct Example:**
```javascript
/**
 * @member {String} className='Neo.button.Base'
 * @protected
 */
className: 'Neo.button.Base',
```

```javascript
static config = {
    /**
     * @member {String} className='Neo.button.Base'
     * @protected
     */
    className: 'Neo.button.Base',
    /**
     * @member {String} ntype='button'
     * @protected
     */
    ntype: 'button',
    /**
     * Change the browser hash value on click
     * @member {String|null} route_=null
     * @reactive
     */
    route_: null,
    /**
     * True adds an expanding circle on click
     * @member {Boolean} useRippleEffect_=true
     * @reactive
     */
    useRippleEffect_: true,
    /**
     * @member {Object} _vdom
     */
    _vdom:
    {tag: 'button', type: 'button', cn: [
        {tag: 'span', cls: ['neo-button-glyph']},
        {tag: 'span', cls: ['neo-button-text']},
        {cls: ['neo-button-badge']},
        {cls: ['neo-button-ripple-wrapper'], cn: [
            {cls: ['neo-button-ripple']}
        ]}
    ]}
}
```
* (21) class content order
  + className first
  + ntype second (if used)
  + All other configs are ordered alphabetically
  + `vdom` or `_vdom` last
  + configs use camel-case syntax
  + JSDoc comments are required
  + no empty lines between configs

## 6. Formatting vdom
```javascript
_vdom:
{tag: 'button', type: 'button', cn: [
    {tag: 'span', cls: ['neo-button-glyph']},
    {tag: 'span', cls: ['neo-button-text']},
    {cls: ['neo-button-badge']},
    {cls: ['neo-button-ripple-wrapper'], cn: [
        {cls: ['neo-button-ripple']}
    ]}
]}
```
The idea is to format the structure in a way that is similar to html tags and allows us to easily see the DOM hierarchy.

* (22) The vdom object starts inside a new line, to keep the structure intact plus keep us more space to the right side.
* (23) vdom Objects start with the `tag` property.
* (24) the `tag` property is not needed for `div` tags, since this is the default value.
* (25) All other attributes are ordered alphabetically.
* (26) `cn` (child nodes) is always the last attribute.

There is a blog post which dives a bit deeper into this formatting strategy:</br>
https://itnext.io/new-formatting-concept-for-json-based-virtual-dom-ee52acc5e04a?source=friends_link&sk=94f69dc71f662e0027118052ceb2db38

## 7. Container items
```javascript
items: [HeaderContainer, {
    module     : TabContainer,
    activeIndex: null, // render no items initially
    flex       : 1,
    reference  : 'tab-container',
    sortable   : true,
    style      : {margin: '10px', marginTop: 0},

    items: [{
        module   : () => import('./TableContainer.mjs'),
        reference: 'table-container',
        header   : {
            iconCls: 'fa fa-table',
            route  : 'mainview=table',
            text   : 'Table'
        }
    }, {
        module: () => import('./mapboxGl/Container.mjs'),
        header: {
            iconCls: 'fa fa-globe-americas',
            route  : 'mainview=mapboxglmap',
            text   : 'Mapbox GL Map'
        }
    }]
}, FooterContainer]
```
Most arrays inside the neo.mjs code base use a compact formatting:
```javascript
items: [{
    // content
}, {
    // content
}, {
    // content
}]
```

It saves several lines of code compared to:
```javascript
items: [
    {
        // content
    },
    {
        // content
    },
    {
        // content
    }
]
```
(27) So, please stick to the first version.

Container items can contain:
* imported JS modules / neo classes
* neo instances
* config objects

(28) Config objects get formatted in the following way:
* Either `module`, `ntype` or `className` as the first item
* All other items sorted alphabetically
* Exception: You can also sort everything which can get described in 1 line alphabetically and use an empty
blank line afterwards. This "resets" the block formatting and order. Afterwards you can add "bigger" properties
like nested item arrays or complex objects (e.g. style). Each of those item starts with an empty line and they
do get sorted alphabetically as well.

## 8. Class methods

**Logic belongs on the class, never at module scope beside it.** A helper that "does not need `this`"
is the one every other codebase teaches you to lift out of the class. Do not lift it here.

Neo is built for extension: developers subclass, mix in, and replace class logic through
`Neo.overwrites`. Every one of those seams reaches a **method**. None of them can reach a function at
module scope — it is invisible to a subclass, invisible to a mixin's consumer, invisible to
`Neo.overwrites`, and invisible to the Neural Link's `get_method_source`. Lifting a helper out of the
class does not tidy it; it removes an override seam and fragments the class's reading order.

So a helper becomes an instance method, a `static` method, or a getter — or, when it genuinely belongs
to no class, its own module under `src/util/**` consumed by import.

Keep immutable internal constants such as regexes and private grammar tables at module scope, named in `lowerCamelCase` (for example, `labelShaders`, `deskRoles` — `SCREAMING_SNAKE_CASE` is strictly forbidden with zero exceptions; see [§1 (6a)](#1-general-rules)).
Use a `static config` descriptor (`{[isDescriptor]: true, merge: 'shallow', value: {...}}`) or a static class field for consumer- or subclass-extensible maps, labels and options.

`buildScripts/util/check-class-module-scope.mjs` enforces this over `{src,apps,examples}/**/*.mjs`, classless
modules included: only `src/util/`, `src/functional/`, `src/ai/` and the bootstrap files are exempt, and an
`apps/` or `examples/` entry module's exported `onStart` is its start hook, not a helper. A new helper fails `lint-staged` and CI. The
baseline records debt being paid down — it is not a place to put new debt.

A workspace that installs the engine runs the same guard on its own tree with
`node ./node_modules/neo.mjs/buildScripts/util/check-class-module-scope.mjs --root . --baseline <file>`, and records
its first baseline with `--write-baseline`. The guard parses with `acorn`, which installing the engine does not bring
along, so the workspace needs it among its own dev dependencies.

**What "migrate on next touch" does and does not mean.** A baselined entry is a prompt to move the
helper onto the class the next time its file is opened — not an obligation to move it regardless of
what it is. The guard answers one question (*is this a function binding at module scope beside a
class?*) and deliberately does not answer the other (*is it a helper that escaped the class, or the
module's own exported API?*). `src/functional/util/html.mjs`'s `html` is the second kind: a tagged
template that IS the module's public entry point, which happens to sit beside the class it constructs.
Moving it onto that class would be a regression, so it stays baselined. When the two readings differ,
say which one applies in the PR that touches the file; the baseline row is the record either way.

```javascript

/**
 * Adjusts the total height of the component based on the provided data.
 * @param {Object}             data             The data object containing height information
 * @param {Neo.component.Base} data.component   The component to adjust
 * @param {Number}             data.rowHeight   The height of a single row
 * @param {Number}             data.rowsPerItem The number of rows per item
 * @param {Number}             data.totalHeight The total height to set
 * @param {Boolean}            [silent=false]   True to suppress the update event
 */
adjustTotalHeight(data, silent=false) {
    let me          = this,
        rowHeight   = data.rowHeight,
        rowsPerItem = data.rowsPerItem,
        height      = data.totalHeight - rowHeight,
        i           = 0,
        gradient    = [];

    for (; i < rowsPerItem; i++) {
        gradient.push(
            `var(--neo-calendar-week-background-color) ${i * rowHeight + i}px`,
            `var(--neo-calendar-week-background-color) ${(i + 1) * rowHeight + i}px`,
            'var(--neo-calendar-week-border-color) 0'
        );
    }

    Object.assign(me.getColumnContainer().style, {
        backgroundImage: `linear-gradient(${gradient.join(',')})`,
        backgroundSize : `1px ${rowsPerItem * rowHeight + rowsPerItem}px`,
        height         : `${height}px`,
        maxHeight      : `${height}px`
    });

    !silent && me.update();
}
```
* (29) Above every class method is one empty line
* (29a) Put replaceable behavior in public or `@protected` methods so subclasses, mixins, and
  `Neo.overwrites` can specialize it. A `#private` field may hold internal state. Reserve private
  methods for non-replaceable class-system invariants and document the invariant in the method's
  JSDoc. The guard exempts `#preDestroyHook` in `src/core/Base.mjs` because it ensures destruction runs once.
* (29b) The four classes that implement construction-time `mergeConfig()` are `Neo.core.Base`,
  `Neo.component.Base`, `Neo.container.Base`, and `Neo.form.field.Text`. Leaf classes declare their
  defaults in `static config`. An inherited descriptor supplies its merge strategy. Use `[isDescriptor]` to
  declare one and `[mergeFrom]` to apply a named child config. In `construct(config)`, delegate
  the merge to the normal initialization path through `super.construct(config)`.
* (29c) Keep replaceable or hot-path behavior on class methods rather than inline functions or closures (whether `function` or `=>`).
  + **Why:** Inline closures cannot be overridden by subclasses, patched via `Neo.overwrites`, or inspected/hot-patched through Neural Link (`get_method_source`, `patch_code`), and they allocate a fresh closure per call on hot paths.
  + **Boundary:** Trivial callbacks (`items.map(item => item.id)`) and small leaf handlers in `examples/` (e.g. a button incrementing a counter) are fine inline for simplicity. In `src/` and `apps/` (apps are live Neural Link targets, not leaf examples), put non-trivial handlers, multi-line helpers, and hot-path logic on class methods — and in `static config`, prefer declarative `handler: 'up.on...'` (`this` there is the class constructor, not the instance).
  + **Never:** Assigning an inline function or closure onto another instance (`other.onFoo = () => ...` / `function(...)`). Where a plugin must wrap an owner method that has no hook, bind the plugin's own class method (`owner.onFoo = me.onFoo.bind(me)`), keep the original to delegate to, and restore it on destroy. `npm run check-coding-guidelines` enforces this inside class methods as `no-instance-method-patch` (leaving self assignments on `this`/`me`, local plain-object literals, computed dynamic registries, and lowercase browser IDL event properties such as `onmessage`/`onerror` permitted).
* (30) Each class method has JSDoc comments.
  + **No empty line** allowed between the method description and the first `@param` tag.
  + `@returns` is used instead of `@return` for consistency.
  + All `@param` tags must have a description.
  + Use **Block Formatting**: Vertically align `{Type}`, `parameterName`, and `Description`.
    + **Type Column Width**: Determined by the longest `{Type}` + 1 space.
    + **Name Column Width**: Determined by the longest `parameterName` + 1 space.
    + **Description Column**: Starts exactly at the `Type Column Width` + `Name Column Width` offset.
  + Do **not** use hyphens (`-`) to separate the parameter name from the description. Use whitespace for alignment.
  + `npm run check-coding-guidelines` enforces a multiline block with an `@param` per parameter as `method-jsdoc`, and `@returns` as `returns-tag`.
* (30a) Methods taking 3 or more parameters accept a single options object (`data={}`) instead of positional arguments (e.g. `focus(data={})`). Built-in 3-argument framework callbacks — `controller.Base` route handlers referenced in `static config` (`routes`, `routes_`, `defaultRoute`) and `state.Provider#onDataPropertyChange(key, value, oldValue)` — are exempt. Do not unpack a `...args` rest parameter positionally (`[a, b] = args`, `args[0]`) to bypass this rule. `npm run check-coding-guidelines` enforces the 3-parameter ceiling as `max-positional-params` and positional rest unpacking as `no-positional-rest-dodge` (while allowing pass-through `...args` forwarding).
* (31) Try to define most (if not all) variables at the top of the method body.
* (32) Variables do use block formatting
* (33) Variables are separated by commas (file size)
* (34) Create variables for every item which you use more than 2 times. (maintainability, readability & file size)
  + This rule also counts for `this` in bundled runtime-engine code (`src/`, apps, examples and docs-app source)
    where the `me = this` pattern supports readability and minified file size.
  + In unbundled Node.js / Agent OS code (`ai/`, `buildScripts/`) prefer direct `this` for new code unless a local
    callback-binding or readability case makes `me` useful. Existing call sites are grandfathered; clean them up only
    when editing the surrounding code or via a dedicated follow-up ticket.
* (35) The framework source code is using `const` very(!) rarely. The only reason is the minified bundle size.
  + `npm run check-coding-guidelines` enforces this inside class methods as `no-method-const`. The binding of a `for...of` or `for...in`
    head is not counted, because the minified-size argument does not apply to it.
* (35a) Batch consecutive property and config assignments on `Neo.core.Base` / `Neo.component.Abstract` instances through `set({...})` (or `setSilent({...})` on components when suppressing a trailing VDOM flush) with alphabetically sorted, block-formatted keys rather than writing them line by line.
  + Mandatory for 3 or more consecutive non-private assignments on `me` / `this`; recommended for 2+ reactive configs and for child Neo instances (`proxy.set({...})`, `toolbar.set({...})`).
  + `Base#set()` batches plain fields and reactive configs inside a single `EffectManager` pause so every `afterSet*` hook sees the full update; `Component#set()` also collapses reactive updates into one `promiseUpdate()`.
  + Do **not** substitute `Object.assign(me, {...})` on `Neo.core.Base` instances — it bypasses `EffectManager.pause()`, `configSymbol` staging, and `Component#set` VDOM batching. Reserve `Object.assign(target, {...})` for plain non-`Base` objects (such as `.style` or VDOM nodes).
  + Exemptions (all enforced directly by the analyzer): `#private` class fields (`me.#foo = ...`) and direct `_` backing-field writes (`me._vdom = ...`, `me._needsVdomUpdate = ...` that intentionally bypass reactive setters), intra-run read-after-write dependencies (`me.a = fn(); me.b = me.a + 1`), duplicate keys in one run, static methods, `src/core/Base.mjs` / `src/component/Abstract.mjs` bootstrap and setter internals plus pre-`super.construct()` statements in `construct()` and post-`super.destroy()` teardown in `destroy()`, and classes that do not extend `Neo.core.Base` (such as `extends DOMRect`).
  + `npm run check-coding-guidelines` enforces 3+ consecutive independent non-private `me.*` / `this.*` assignments across `{src,apps,examples,docs/app}/**/*.mjs` as `prefer-batch-set`.

Example (`set({...})` vs line-by-line):
```javascript
// Good: one atomic batch, alphabetically sorted keys
me.set({
    animationId: null,
    canvas     : null,
    context    : null,
    isPaused   : false
});

// Bad: sequential line-by-line assignments
me.animationId = null;
me.canvas      = null;
me.context     = null;
me.isPaused    = false;
```

Example:
```javascript
let   a = 1;
const b = 2;
let   c = 3;
const d = 4;

// minified:
let a=1;const b=2;let c=3;const d=4; // 36 chars

let a = 1,
    b = 2,
    c = 3,
    d = 4;

// minified:
let a=1,b=2,c=3,d=4; // 20 chars
```

## 9. data.Model fields
```javascript
fields: [{
    name: 'active',
    type: 'Boolean'
}, {
    name: 'color',
    type: 'String'
}, {
    name: 'id',
    type: 'Integer'
}, {
    name: 'name',
    type: 'String'
}]
```
* (36) Compact array formatting (same as for container items)
* (37) Sorted by the value of the name property

## 10. Misc
* (38) prefer using maps instead of `switch` whenever possible.
* (39) `if (/**/) {` if, blank char, parenthesis, blank char, curly bracket
* (40) `for (/**/) {` for, blank char, parenthesis, blank char, curly bracket
* (41) `switch (/**/) {` switch, blank char, parenthesis, blank char, curly bracket `
* (42) `while (/**/) {` while, blank char, parenthesis, blank char, curly bracket
* (43) Use optional chaining => `?.` where it makes sense
  + Bad: `myView && myView.myFn && myView.myFn();`
  + Good: `myView?.myFn?.();`
  + https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Optional_chaining
* (44) Use method definitions (meaning avoid using the term `function`)
  + Bad: `let obj = {a: function() {/**/}};`
  + Good: `let obj = {a() {/**/}};`
  + https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Functions/Method_definitions
  + `npm run check-coding-guidelines` enforces this inside class methods as `no-function-keyword`. An object-literal method
    definition, getter, or setter is fine. Converting an inline `function` to an arrow only hides the finding — see `§8 (29c)`
    for when inline arrows vs. class methods apply.
* (45) Use shorthand property names when possible
  + Bad: `let obj = {record: record}`
  + Good: `let obj = {record};`
  + https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Object_initializer#property_definitions
* (46) Do not use killing commas (while IE6 is luckily no longer an issue => file size)
  + Bad: `let obj = {a: 1,};`
  + Bad: `let arr = [1,];`
  + Good: `let obj = {a: 1};`
  + Good: `let arr = [1];`

## 11. JSDoc type expressions

Neo's native zero-dependency recursive-descent parser (`buildScripts/docs/parser/typeParser.mjs`) validates
every `{type}` expression across the authored source surface (`src`, `examples`, `apps`, `docs/app`).
`node ./buildScripts/util/check-jsdoc-types.mjs` runs this parser at commit and PR time, accepting both
standard JSDoc/Closure types and modern TypeScript type syntax while rejecting syntactically malformed
expressions loudly.

Accepted forms:

| Pattern | Result | Notes |
| --- | --- | --- |
| `@returns {{value: Object\|null}}` or `@returns {{value:Object\|null}}` | Passes | Spaced, unspaced, or parenthesized unions inside records are all valid |
| `@param {{name?: String, readonly id: Number}} data` | Passes | Optional and `readonly` record keys, plus index signatures `{[k: String]: T}` |
| `@param {(value: String) => Boolean} fn` or `@param {function(String):Boolean} fn` | Passes | Both TypeScript arrow and JSDoc function syntax are accepted |
| `@param {Array<String>} items` or `@param {Array.<String>} items` | Passes | Both `<...>` and `.<...>` generic applications are accepted |
| `@param {[String, Number]} pair` | Passes | Tuple types, intersections (`A & B`), `keyof T`, and `typeof X` |
| `@member {String[}` / `@returns {{layout:}}` / `@param {(a: String)} fn` | Fails | Unbalanced delimiters, missing value types, dangling operators, and malformed arrow types fail loudly |

If a type is hard to express in one line, define a named `@typedef` near the class or module and reference that
name from `@param`, `@returns`, `@member`, or `@property`. `buildScripts` and `test` remain outside the
default `check-jsdoc-types.mjs` CI scope because they are not consumed by the docs app.


## 12. Compact JSDoc blocks

Neo's native Acorn docs extractor (`buildScripts/docs/referencePreview/`) reads member defaults directly
from the JavaScript AST and parses inline JSDoc defaults with a balanced delimiter scanner, so compact
one-line blocks, inline object/array/string defaults containing whitespace (such as
`@member {Object} _vdom={cn: []}`), and separate `@default` lines are all preserved without truncation.

**One rule remains mandatory for every JSDoc block — compact or multiline: start each `@tag` on its own line.**

| Form | Outcome | Use |
| --- | --- | --- |
| `/** @member {String} name='neo' */` | Preserved cleanly | Compact is fine |
| `/** @member {Object} _vdom={cn: []} */` | Preserved cleanly — default `{cn: []}`, empty description | Compact or multiline |
| `/** @member {Number} size=3 The size */` | Preserved cleanly — default `3`, description `The size` | Compact or multiline |
| `/** @member {Number} count=0 @protected */` | **`@protected` is swallowed into the description; the access tag is LOST** | MUST expand — one tag per line |

`buildScripts/util/check-coding-guidelines.mjs` (`compact-jsdoc-loss`) enforces the one-tag-per-line rule
across `src`, `apps`, `examples`, and `docs/app`.
