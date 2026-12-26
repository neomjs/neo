# Working with VDom

## A Comprehensive Guide to Custom Component Development

**Target Audience**: Developers building custom Neo.mjs components who need to work directly with the VDom layer for performance optimization, complex animations, or advanced UI patterns.

**Prerequisites**: Understanding of Neo.mjs's two-tier architecture (Component Tree vs VDom). Read the "Declarative Component Trees vs Imperative VDom" guide first.

## Overview

While 99% of Neo.mjs development happens at the Component Tree layer, creating custom components requires working with the VDom layer. This guide covers the patterns, best practices, and techniques for effective VDom manipulation in Neo.mjs.

The `live-preview` examples below run in the Portal: open their Preview tab, click around, then change the code and
watch the result update.

## VDom Fundamentals

### VDom Structure

Neo.mjs VDom nodes are plain JavaScript objects that represent DOM elements.
**Important**: VDom only contains structure, styling, content, and attributes - **never event listeners**.

```javascript readonly
// Basic VDom node structure
{
    tag      : 'div',                // HTML tag (default: 'div')
    id       : 'unique-id',          // DOM element ID
    cls      : ['class1', 'class2'], // CSS classes array
    style    : {color: 'red'},       // Inline CSS object
    html     : 'Text content',       // Inner HTML (exclusive with text/cn)
    text     : 'Text content',       // Plain text content (exclusive with html/cn)
    cn       : [],                   // Child nodes array (exclusive with html/text)
    vtype    : 'vnode',              // VNode type: 'vnode', 'text', 'root'
    static   : false,                // Exclude from delta updates (optimization)
    removeDom: false,                // The recommended way to conditionally render nodes. true removes the element from the DOM while preserving the VDOM structure.
    data     : {custom: 'value', book: {chapter: 'c1'}}, // data-* attributes (supports nested objects & omits null/undefined)
    // Standard HTML attributes
    disabled: true,
    tabIndex: -1,
    role    : 'button'
    // ❌ NO EVENT LISTENERS IN VDOM
}
```

> [!IMPORTANT]
> The `cls` in the snippet above works on any vnode. For a component's own root vnode, though, the
> engine owns the classes: they come from the component's `baseCls` / `cls` configs, which are merged
> into the root vnode for you — setting `cls` there gets overwritten by config changes. Put
> component-level classes on the configs and reserve inline `cls` for child nodes inside `vdom.cn`.
> See [Styling and Theming](StylingAndTheming.md) for the full rule.

### Component VDom Definition

Components define their internal DOM structure via the `vdom` config. The button below flags its three child nodes,
keeps its badge out of the DOM with `removeDom: true`, and listens for clicks through `domListeners`. Click it: the
handler finds the badge by its flag, shows it, sets its text and calls `this.update()`.

```javascript live-preview
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';
import VdomUtil  from '../util/Vdom.mjs';

class CounterButton extends Component {
    static config = {
        className: 'Guides.vdom1.CounterButton',

        // Define internal DOM structure for this component
        vdom:
        {tag: 'button', type: 'button', style: {cursor: 'pointer', padding: '8px 16px'}, cn: [
            {tag: 'i',    cls: ['fa', 'fa-bell'], flag: 'iconNode', style: {marginRight: '8px'}}, // Flag for easy access
            {tag: 'span', text: 'Notifications',  flag: 'textNode'},
            {tag: 'span', flag: 'badgeNode', removeDom: true, style: {fontWeight: 'bold', marginLeft: '8px'}} // Initially hidden badge
        ]},

        // DOM event listeners are defined in static config, not VDom
        domListeners: [{
            click: 'onButtonClick'
        }],

        // A config without a trailing underscore is a plain instance property
        clicks: 0
    }

    onButtonClick(data) {
        let me        = this,
            badgeNode = VdomUtil.getByFlag(me.vdom, 'badgeNode');

        me.clicks++;

        badgeNode.removeDom = false;
        badgeNode.text      = String(me.clicks);

        me.update()
    }
}

CounterButton = Neo.setupClass(CounterButton);


class MainView extends Container {
    static config = {
        className: 'Guides.vdom1.MainView',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module: CounterButton
        }]
    }
}

export default Neo.setupClass(MainView);
```

---

## Connecting VDom to User Interaction (DOM Events)

While VDom nodes define the visual structure and attributes of your components, they do **not** contain event listeners. Neo.mjs uses a robust, delegated global DOM event system where listeners are defined separately within your component's `domListeners` static config.

This clear separation ensures that your VDom markup remains easily serializable and performant across worker threads, while still providing flexible and powerful event handling.

For a comprehensive deep dive into all aspects of DOM event handling in Neo.mjs (including static, programmatic, string-based handlers, delegation, bubbling, and more), please refer to the dedicated **[DOM Event Handling Guide](../userinteraction/events/DomEvents.md)**.

Here's a simple example of how an event handler defined via `domListeners` would interact with a component's VDom.
Click the button, then move the pointer over the area below it:

```javascript live-preview
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';
import VdomUtil  from '../util/Vdom.mjs'; // For accessing VDom nodes by flag

class InteractiveComponent extends Component {
    static config = {
        className: 'Guides.vdom2.InteractiveComponent',
        // Classes for the root node go into baseCls (or cls): the component owns the root node's cls
        baseCls  : ['neo-interactive-box'],

        vdom: {
            cn: [
                {tag: 'button', type: 'button', text: 'Click Me', cls: ['neo-button'], flag: 'myButton'},
                {tag: 'div', text: 'Hover over me', cls: ['hoverable-area'], flag: 'hoverArea', style: {marginTop: '10px', padding: '20px'}}
            ]
        },

        domListeners: [{
            click   : 'onButtonClick',
            delegate: '.neo-button' // Event delegated to elements with this class
        }, {
            mouseenter: 'onHoverAreaEnter',
            mouseleave: 'onHoverAreaLeave',
            delegate  : '.hoverable-area'
        }]
    }

    // Access VDom nodes by flag. getByFlag() searches the vdom tree you pass to it.
    get myButton() {
        return VdomUtil.getByFlag(this.vdom, 'myButton')
    }

    get hoverArea() {
        return VdomUtil.getByFlag(this.vdom, 'hoverArea')
    }

    onButtonClick(data) {
        let {myButton} = this;

        // Imperatively modify VDom properties in response to event
        myButton.text     = 'Clicked!';
        myButton.disabled = true;
        this.update() // Trigger VDom reconciliation
    }

    onHoverAreaEnter(data) {
        this.hoverArea.style = {...this.hoverArea.style, backgroundColor: 'var(--neo-color-background-neutral-hover)'};
        this.update()
    }

    onHoverAreaLeave(data) {
        this.hoverArea.style = {...this.hoverArea.style, backgroundColor: null}; // Reset the background
        this.update()
    }
}

InteractiveComponent = Neo.setupClass(InteractiveComponent);


class MainView extends Container {
    static config = {
        className: 'Guides.vdom2.MainView',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module: InteractiveComponent
        }]
    }
}

export default Neo.setupClass(MainView);
```

---

## VDom Update Mechanisms

### Standard Approach: `this.update()`

The typical way to sync VDom changes to the DOM is through the component's `update()` method:

```javascript readonly
import Component from '../component/Base.mjs';
import VdomUtil  from '../util/Vdom.mjs';

class StandardComponent extends Component {
    static config = {
        className: 'MyApp.view.StandardComponent',

        vdom:
        {cn: [
            {tag: 'i',    cls: ['fa', 'fa-circle'], flag: 'myIconNode'},
            {tag: 'span', flag: 'myTextNode'}
        ]}
    }

    get textNode() { return VdomUtil.getByFlag(this.vdom, 'myTextNode') }
    get iconNode() { return VdomUtil.getByFlag(this.vdom, 'myIconNode') }

    changeContent() {
        // Modify VDom structure (properties of VDom nodes accessed via flags or direct object mutation)
        this.textNode.text = 'New content';
        this.iconNode.cls  = ['fa', 'fa-star'];

        // Hand the component's vdom to the engine
        this.update() // Engine calculates what changed
    }
}

export default Neo.setupClass(StandardComponent);
```

**How `this.update()` works:** it sends the component's vdom, expanded to its `updateDepth`, through the VDOM engine.
The engine diffs it against the current vnode, by default inside the App worker (or in the VDom worker with
`useVdomWorker: true`), and the Main thread writes the resulting deltas in its next frame.

```mermaid
flowchart TD
    Edit["Your code changes this.vdom<br/>text, cls, style, removeDom"] --> Call["this.update()"]
    Call --> Collect["The update joins a batch<br/>App worker"]
    Collect --> Diff["vdom is diffed against the current vnode<br/>App worker by default, VDom worker if enabled"]
    Diff --> Deltas["Deltas: the smallest set of DOM operations"]
    Deltas --> Apply["Main thread writes the deltas in its next frame"]
    Apply --> Adopt["The App worker adopts the new vnode"]
```

Your code only touches the first two boxes. Everything after `this.update()` is the engine's job, and
[The VDOM Engine](../vdomengine/Overview.md) covers each step.

**Use `this.update()` when:**
* Making standard component updates.
* You want the engine's VDom diffing to handle updates automatically.
* Working with complex VDom structures where manual delta calculation would be error-prone.
* This covers ~95% of VDom manipulation use cases.

### Advanced Approach: `Neo.applyDeltas()`

For performance-critical scenarios, you can skip the VDOM diff (and, with `useVdomWorker: true`, the round trip to the
VDom worker) and send manually crafted deltas directly from the App Worker to the Main Thread. This offers precise control but requires careful manual delta construction.

```javascript readonly
import Component from '../component/Base.mjs';

class AdvancedComponent extends Component {
  static config = {
    className: 'MyApp.view.AdvancedComponent'
  }

  // Assume getItemId method exists to get the VDom ID of an element
  // within the component's vdom structure.

  optimizedUpdate() {
    let me = this;
    // Manually craft precise deltas. Each delta targets a VDom node by its ID.
    const deltas = [{
      id   : me.getItemId('my-item-id-1'), // Unique VDom ID of the target element
      style: {opacity: 0.5, backgroundColor: 'blue'}
    }, {
      id : me.getItemId('my-item-id-2'),
      cls: {add: ['highlight'], remove: ['normal']}
    }, {
      id         : me.getItemId('my-text-node-id'),
      textContent: 'Updated text via direct delta'
    }];

    // Apply deltas directly to the Main Thread of this component's window.
    // This skips the VDOM diff, and the VDom worker round trip when useVdomWorker is true.
    Neo.applyDeltas(me.windowId, deltas)
  }
}

export default Neo.setupClass(AdvancedComponent);
```

**How `Neo.applyDeltas()` works:**
1.  You explicitly construct an array of delta objects (e.g., specific changes to style, classes, or text for targeted VDom nodes).
2.  These pre-calculated deltas are sent directly from the App Worker to the Main Thread of the window you name.
3.  The Main Thread applies these changes in its next frame, without any diffing, and the returned promise resolves
    once they are written.

**When to use `Neo.applyDeltas()` (Primary use cases):**
* **Extreme Transient Animations**: For highly frequent, localized visual updates (e.g., continuous animations of 300-600 items' transforms, reaching ~40,000 real DOM updates per second via mousewheel events). Here, the benefit of skipping the diff (and any VDom worker round trip) is paramount.
* **Buffered Rendering / Virtualized Lists**: For scenarios like virtualized lists or data grids where elements are precisely manipulated (e.g., `shift`/`unshift` operations to recycle DOM nodes). This allows you to generate a single `move` delta directly, completely avoiding the full diff that a standard `this.update()` would run (plus the VDom worker round trip when `useVdomWorker: true`).
* **Precise Control**: When you have full knowledge of the exact DOM changes needed and require ultimate control over the update timing.

**Important Limitations and Considerations:**
* **State Desynchronization (Critical)**: `Neo.applyDeltas()` modifies the DOM but **does not** automatically update the
  component's internal VDom (`this.vdom`, your desired state) or the engine's cached `VNode` state (`this.vnode`, the
  last state known by the VDom engine).
  * If these internal states are not manually synchronized, subsequent standard `this.update()` calls will compare against
    stale data, leading to **redundant, incorrect, or "undoing" deltas** being sent to the Main Thread.
* **Manual Synchronization for Persistent Changes (Highly Complex)**: For persistent UI changes that must remain synchronized,
  manually updating both `this.vdom` (to reflect the new visual state) and `this.vnode` (to match the exact state after
  `Neo.applyDeltas()`) is required. This low-level `VNode` manipulation is generally considered a **engine-internal task**
  dueled to its complexity and the specific `Neo.vdom.VNode` class structure. It is **not typically recommended for
  application developers** for general UI management.
* **No Automatic Diffing**: You are entirely responsible for calculating the precise deltas. Errors in delta calculation
  will lead to incorrect or unexpected DOM behavior.

---

## VDom Manipulation Patterns

### 1. Using Flag-Based References

Flags provide efficient, direct access to specific VDom nodes within a component's `vdom` structure, avoiding the need for DOM queries.

The `IconLabel` below owns two reactive configs. Each `afterSet` method finds its node by flag, changes it in place and
calls `this.update()`. The buttons only assign new config values; clearing a value removes its node from the DOM
through `removeDom`.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';
import NeoArray  from '../util/Array.mjs';
import VdomUtil  from '../util/Vdom.mjs';

class IconLabel extends Component {
    static config = {
        className: 'Guides.vdom3.IconLabel',
        baseCls  : ['example-icon-label'],

        vdom:
        {style: {fontSize: '20px'}, cn: [
            {tag: 'i',    cls: ['fa'], flag: 'iconNode', style: {marginRight: '10px'}},
            {tag: 'span', flag: 'labelNode'}
        ]},

        // Reactive configs (note the trailing underscore): a new value calls the matching afterSet method
        iconCls_: 'fa-sun',
        label_  : 'Sunny'
    }

    // Define getters for easy access to flagged VDom nodes
    get iconNode() {
        return VdomUtil.getByFlag(this.vdom, 'iconNode')
    }

    get labelNode() {
        return VdomUtil.getByFlag(this.vdom, 'labelNode')
    }

    // Manipulate VDom nodes in response to config changes
    afterSetIconCls(value, oldValue) {
        let {iconNode} = this;

        // Update CSS classes imperatively
        NeoArray.remove(iconNode.cls, oldValue);
        value && NeoArray.add(iconNode.cls, value);

        // Hide/show icon based on value
        iconNode.removeDom = !value;

        this.update()
    }

    afterSetLabel(value, oldValue) {
        let {labelNode} = this;

        labelNode.text      = value;
        labelNode.removeDom = !value;

        this.update()
    }
}

IconLabel = Neo.setupClass(IconLabel);


class MainView extends Container {
    static config = {
        className: 'Guides.vdom3.MainView',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module   : IconLabel,
            reference: 'weather'
        }, {
            module: Container,
            layout: {ntype: 'hbox'},
            style : {gap: '8px', marginTop: '16px'},
            items : [
                {module: Button, text: 'Rain',       handler: 'up.onRain'},
                {module: Button, text: 'No icon',    handler: 'up.onClearIcon'},
                {module: Button, text: 'Icon only',  handler: 'up.onClearLabel'},
                {module: Button, text: 'Sunny',      handler: 'up.onSunny'}
            ]
        }]
    }

    onClearIcon() {
        this.getReference('weather').iconCls = null
    }

    onClearLabel() {
        this.getReference('weather').label = null
    }

    onRain() {
        this.getReference('weather').set({iconCls: 'fa-cloud-rain', label: 'Rain'})
    }

    onSunny() {
        this.getReference('weather').set({iconCls: 'fa-sun', label: 'Sunny'})
    }
}

export default Neo.setupClass(MainView);
```

### 2. Dynamic VDom Creation (List Rendering)

Build VDom structures programmatically, often in response to data changes. This is common for lists or complex, data-driven UI fragments.

```javascript readonly
import Component from '../component/Base.mjs';

class DataList extends Component {
    static config = {
        className: 'MyApp.view.DataList',
        baseCls  : ['neo-data-list'],

        // Reactive config to hold the list records.
        // Not `data`: every component already has a read-only `data` config for its state provider.
        records_: null,

        vdom: {
            cn: [] // Will be populated dynamically by createListItems
        },

        // domListeners are included for context
        domListeners: [
            { click: 'onItemClick',   delegate: '.neo-list-item' },
            { click: 'onAvatarClick', delegate: '.neo-avatar' }
        ]
    }

    // Create VDom items from the component's records config
    createListItems() {
        let me    = this,
            items = [];

        me.records.forEach(record => {
            items.push({
                id  : `${me.id}__${record.id}`, // A stable id per item keeps the diff correct when the list changes
                cls : ['neo-list-item'],
                data: {recordId: record.id}, // Use data attributes for event identification
                cn: [{
                    tag: 'img',
                    src: record.avatar,
                    cls: ['neo-avatar']
                }, {
                    cls: ['neo-content'],
                    cn: [
                        {tag: 'h3', text: record.name},
                        {tag: 'p', text: record.description}
                    ]
                }]
            })
        });

        me.vdom.cn = items; // Assign new VDom children
        me.update()         // Trigger VDom reconciliation
    }

    // Automatically update list VDom when the 'records' config changes
    afterSetRecords(value, oldValue) {
        if (value) { // Only create items if records are set
            this.createListItems()
        }
    }

    // DOM event data is serialized from the Main thread: data.path lists the event's DOM nodes,
    // each with its data-* attributes in `data`
    getRecordId(data) {
        return data.path.find(node => node.cls.includes('neo-list-item'))?.data.recordId
    }

    onItemClick(data) {
        let recordId = this.getRecordId(data);

        if (recordId) {
            this.fire('itemSelect', {recordId})
        }
    }

    onAvatarClick(data) {
        let recordId = this.getRecordId(data);

        if (recordId) {
            this.fire('avatarClick', {recordId})
        }
    }
}

export default Neo.setupClass(DataList);
```

### 3. Best Practice: Conditional Rendering via `removeDom`

For conditionally showing or hiding elements, the recommended and most robust pattern in Neo.mjs is to use the `removeDom`
property. This approach ensures **structural integrity** of your VDom tree, which is critical for performance and stability.

By keeping a static VDom structure and toggling the `removeDom` flag, you allow the diffing engine to work
most efficiently. It can rely on the stable index of each child node, resulting in minimal and correct deltas. This also
ensures that internal engine features which traverse the VDOM tree (like `syncVdomIds`) function predictably.

#### The Anti-Pattern: Modifying the `cn` Array

Avoid dynamically adding or removing objects from the `cn` array. While it might seem intuitive to build the array based
on conditions, it leads to a structurally unstable VDom, unless items have their explicitly defined id.

This anti-pattern is problematic because:
1. It changes the length and indexes of the cn array between renders.
2. It confuses the diffing algorithm, which can lead to a "delta storm"—a cascade of inefficient and incorrect
  `removeNode`, `insertNode`, and `moveNode` operations instead of a single, simple update.
3. It forces the developer to manually add stable ids to all sibling nodes to help the diffing algorithm keep its bearings,
   which is an extra, error-prone step.
4. It breaks the contract of a stable VDOM structure, which can interfere with internal engine optimizations.

Always prefer the `removeDom` flag for predictable, performant, and robust components.

### 4. Complex VDom Transformations (e.g., 3D Animations)

For sophisticated UI patterns like 3D visualizations or complex dynamic layouts, you might imperatively calculate and apply VDom properties or even use `Neo.applyDeltas()` for maximum performance.

```javascript readonly
import Component from '../component/Base.mjs'; // Base component class

class Helix extends Component {
    static config = {
        className: 'MyApp.view.Helix'
    }

    /**
     * This method demonstrates complex VDom transformations by
     * programmatically building VDom deltas and applying them directly
     * using `Neo.applyDeltas()`.
     *
     * In a real application, the values for 'items', 'rotationAngle', etc.,
     * would typically come from component configs, a store, or user interaction
     * (e.g., via event handlers, which are covered in a separate guide).
     */
    transformHelixItems() {
        let me = this;
        let deltas = [];

        // --- Simulate input data and transformation parameters for the example ---
        const simulatedItems = [
            { id: 'itemA', name: 'Helix Item 1' },
            { id: 'itemB', name: 'Helix Item 2' },
            { id: 'itemC', name: 'Helix Item 3' },
            { id: 'itemD', name: 'Helix Item 4' },
            { id: 'itemE', name: 'Helix Item 5' }
        ];
        const baseRotation = 0; // Degrees
        const itemAngleIncrement = 72; // Degrees per item (360 / 5 items)
        const helixRadius = 150; // Pixels
        const verticalSpacing = 40; // Pixels per item

        // --- Core VDom Delta Calculation Loop ---
        for (let i = 0; i < simulatedItems.length; i++) {
            let item = simulatedItems[i];
            let currentAngle = baseRotation + i * itemAngleIncrement; // Angle for this item

            // Basic 3D-like position calculation for CSS `transform`
            let x = helixRadius * Math.sin(currentAngle * Math.PI / 180);
            let y = i * verticalSpacing; // Stack vertically
            let z = helixRadius * Math.cos(currentAngle * Math.PI / 180); // For depth effect

            // Construct the CSS 3D transform string
            let transformStyle = `translate3d(${x}px, ${y}px, ${z}px) rotateY(${currentAngle}deg)`;

            // Calculate opacity based on depth (cosine of angle)
            let opacity = (Math.cos(currentAngle * Math.PI / 180) + 1) / 2;

            // Push a delta object for this specific VDom node.
            // The 'id' here must correspond to the actual VDom node's ID in the Main Thread.
            // This example assumes VDom nodes for helix items already exist or will be created
            // by a separate render cycle; 'Neo.applyDeltas' is for *updating* existing nodes.
            deltas.push({
                id   : `${me.id}-helix-element-${item.id}`, // Example ID convention
                style: { opacity: opacity, transform: transformStyle },
                text : item.name // Example: update text content
            })
        }

        // --- ADVANCED: Directly apply calculated deltas to the DOM ---
        // This skips the VDOM diff, sending changes
        // directly from the App Worker to the Main Thread for immediate application.
        // It's used for scenarios requiring extreme performance or precise control.
        Neo.applyDeltas(me.windowId, deltas); // 'Neo' is globally available
    }
}

export default Neo.setupClass(Helix);
```

---

## Security Considerations

### `text` vs. `html`: The Most Important Security Rule

When assigning content to a VDOM node, you have two properties: `text` and `html`. Choosing the right one is critical for security.

-   **`text` (Best Practice):** This property should be your default choice for any string-based content. It maps directly to the `textContent` property of a DOM element. The browser does **not** parse this string as HTML, so any malicious scripts or tags are rendered as inert, harmless text. This is your primary defense against Cross-Site Scripting (XSS) attacks.

-   **`html` (Use with Extreme Caution):** This property maps to the `innerHTML` property of a DOM element. The browser will parse this string as HTML, executing any scripts it contains. You should **only** use this property if you are 100% certain the HTML content is from a trusted source or has been thoroughly sanitized by a library like DOMPurify.

Always prefer `text` over `html` unless you have an explicit and unavoidable need to render raw HTML.

### XSS Prevention

```javascript readonly
import Component from '../component/Base.mjs';
import VdomUtil  from '../util/Vdom.mjs';
// import DOMPurify from 'dompurify'; // Example for external sanitization library

class SecureComponent extends Component {
    static config = {
        className: 'MyApp.view.SecureComponent',

        vdom:
        {cn: [
            {tag: 'p',   flag: 'textNode'},
            {tag: 'div', flag: 'containerNode'}
        ]}
    }

    get containerNode() { return VdomUtil.getByFlag(this.vdom, 'containerNode') }
    get textNode()      { return VdomUtil.getByFlag(this.vdom, 'textNode') }

    // SECURE: Use text property for user-provided string content
    setContent(userInput) {
        this.textNode.text = userInput; // Automatically HTML-escaped by the engine
        this.update();
    }

    // SECURE: Use 'tag' property for creating elements with custom names
    createElement(tagName) {
        return {
            tag: tagName,  // Safe element creation: tagName is treated as a literal tag name
            cls: ['user-element']
        };
    }

    // AVOID: Direct HTML injection using 'html' property without sanitization
    unsafeSetContent(userInput) {
        // 'containerNode' is a flagged VDom node of this component.
        // It directly sets innerHTML, which is a high XSS risk if 'userInput' is not sanitized.
        this.containerNode.html = userInput; // XSS risk if userInput is untrusted!
        this.update(); // Don't forget to update!
    }

    // SECURE: Validate and sanitize if HTML content is absolutely needed
    setSafeHtml(content) {
        // If an external library like DOMPurify is used, ensure it's imported and available.
        // For simplicity, this example just shows the call.
        // let sanitized = DOMPurify.sanitize(content);
        // this.containerNode.html = sanitized;
        // this.update();
        console.warn('DOMPurify or similar sanitization library should be used here for user-provided HTML.');
        this.containerNode.html = content; // Still unsafe without actual sanitization
        this.update();
    }
}

export default Neo.setupClass(SecureComponent);
```

---

## Performance Best Practices

### 1. Batch VDom Updates

```javascript readonly
import Component from '../component/Base.mjs';

class PerformantComponent extends Component {
    static config = {
        className: 'MyApp.view.PerformantComponent'
    }

    // Assume getItemNode and getItemId methods exist to access VDom nodes/IDs

    // BAD: Multiple individual updates (max 2 instead of 1)
    updateItemsBad(items) {
        items.forEach(item => {
            let node = this.getItemNode(item.id); // Get VDom node
            if (node) { // Ensure node exists
                node.text = item.name;
            }
            this.update(); // One diff and one Main thread write per item!
        });
    }

    // GOOD: Single engine update with all changes
    updateItemsGood(items) {
        items.forEach(item => {
            let node = this.getItemNode(item.id); // Get VDom node
            if (node) {
                node.text = item.name;
            }
        });

        this.update(); // Single VDom diff operation, more efficient
    }

    // ADVANCED: Bypass engine entirely with manual deltas
    updateItemsAdvanced(items) {
        let deltas = [];

        items.forEach(item => {
            deltas.push({
                id  : this.getItemId(item.id), // Get VDom node ID
                text: item.name
            });
        });

        Neo.applyDeltas(this.windowId, deltas); // Directly send pre-calculated deltas to Main Thread
    }
}

export default Neo.setupClass(PerformantComponent);
```

### 2. Efficient Event Delegation

```javascript readonly
import Component from '../component/Base.mjs';

class EfficientEventComponent extends Component {
    static config = {
        className: 'MyApp.view.EfficientEventComponent'
    }

    construct(config) {
        super.construct(config);

        // Single delegated listener handles multiple item types
        this.addDomListeners({
            click   : this.onItemInteraction,
            delegate: '.interactive-item',
            scope   : this
        });
    }

    onItemInteraction(data) {
        // DOM event data is serialized from the Main thread: data.path lists the event's DOM nodes,
        // each with its classes in `cls` and its data-* attributes in `data`
        let element = data.path.find(node => node.cls.includes('interactive-item'));
        if (!element) { return; } // Safety check

        let {itemId, itemType} = element.data;

        // Route based on item type
        switch (itemType) {
            case 'button':
                this.handleButtonClick(itemId, data);
                break;
            case 'card':
                this.handleCardClick(itemId, data);
                break;
            case 'menu-item':
                this.handleMenuClick(itemId, data);
                break;
            default:
                console.warn('Unknown interactive item type:', itemType);
        }
    }

    // Example handlers
    handleButtonClick(itemId, data) { console.log('Button clicked:', itemId); }
    handleCardClick(itemId, data) { console.log('Card clicked:', itemId); }
    handleMenuClick(itemId, data) { console.log('Menu item clicked:', itemId); }
}

export default Neo.setupClass(EfficientEventComponent);
```

### 3. Memory Management

```javascript readonly
import Component from '../component/Base.mjs';

class MemoryEfficientComponent extends Component {
    static config = {
        className: 'MyApp.view.MemoryEfficientComponent'
    }

    destroy(...args) {
        // Clean up internal VDom-related references if they are not automatically managed
        this._cachedNodes = null;

        // Clear any pending timeouts or intervals to prevent leaks
        this.transitionTimeouts?.forEach(clearTimeout);
        this.transitionTimeouts = null;

        // Call super.destroy() last
        super.destroy(...args);
    }

    // Avoid memory leaks in event handlers by binding scope correctly or using fat arrows
    createEventHandler(itemId) {
        // GOOD: Minimal closure scope, 'this' context handled by 'bind'
        // This is often for passing handlers to other parts of the app, not for domListeners config
        return this.processItem.bind(this, itemId);
    }

    processItem(itemId) {
        console.log('Processing item:', itemId);
    }
}

export default Neo.setupClass(MemoryEfficientComponent);
```

---

## Common VDom Patterns

### 1. Conditional Rendering

Dynamically show or hide VDom nodes by setting their `removeDom` property. This is efficient as the VDom node remains in the tree, but its corresponding DOM element is removed/added from the document flow by the engine.

```javascript readonly
import Component from '../component/Base.mjs';
import VdomUtil  from '../util/Vdom.mjs';

class ConditionalComponent extends Component {
    static config = {
        className: 'MyApp.view.ConditionalComponent',

        vdom:
        {cn: [
            {tag: 'div', flag: 'contentNode', text: 'Main Content'},
            {tag: 'div', flag: 'loadingNode', text: 'Loading...', removeDom: true} // Initially hidden
        ]}
    }

    // Access VDom nodes by flag
    get contentNode() { return VdomUtil.getByFlag(this.vdom, 'contentNode'); }
    get loadingNode() { return VdomUtil.getByFlag(this.vdom, 'loadingNode'); }

    toggleVisibility(nodeFlag, visible) {
        let node = VdomUtil.getByFlag(this.vdom, nodeFlag);
        node.removeDom = !visible; // true to hide, false to show
        this.update(); // STANDARD: Let engine handle the DOM update
    }

    showLoadingState() {
        this.contentNode.removeDom = true;
        this.loadingNode.removeDom = false;
        this.update(); // STANDARD: Single engine update for multiple changes
    }

    showContent() {
        this.contentNode.removeDom = false;
        this.loadingNode.removeDom = true;
        this.update(); // STANDARD: Single engine update
    }
}

export default Neo.setupClass(ConditionalComponent);
```

### 2. List Rendering (Dynamic Children)

Programmatically create and update lists of VDom nodes, typically from data. This approach is highly efficient as the VDom diffing engine optimizes the DOM updates.

Each item below gets a stable `id`, which is what lets the diff remove exactly one node when you delete an item, add one
when you add an item, and leave the rest of the DOM alone. Add a few tasks, then delete some.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';

class ListComponent extends Component {
    static config = {
        className: 'Guides.vdom4.ListComponent',
        baseCls  : ['neo-list'],

        // Reactive config holding the list records
        records_: [
            {id: 1, name: 'Write the vdom'},
            {id: 2, name: 'Call this.update()'},
            {id: 3, name: 'Let the engine diff'}
        ],

        vdom: {
            tag: 'ul',
            cn : [] // This array will be populated with VDom nodes dynamically
        },

        domListeners: [{
            click   : 'onDeleteItem',
            delegate: '.delete-button' // Delegate click to delete buttons
        }]
    }

    // Method to generate VDom nodes from the records
    afterSetRecords(value, oldValue) {
        let me = this;

        me.vdom.cn = value.map(record => ({
            tag  : 'li',
            id   : `${me.id}__item-${record.id}`, // A stable id per item keeps the diff precise
            cls  : ['list-item'],
            style: {marginBottom: '6px'},
            cn   : [
                {tag: 'span',   text: record.name, style: {marginRight: '10px'}},
                {tag: 'button', type: 'button', text: 'Delete', cls: ['delete-button'], data: {itemId: record.id}}
            ]
        }));

        me.update() // Trigger VDom reconciliation
    }

    addRecord(name) {
        let ids = this.records.map(record => record.id);

        // Assign a new array: mutating the old one in place would not call afterSetRecords()
        this.records = [...this.records, {id: Math.max(0, ...ids) + 1, name}]
    }

    // Handler for the delegated delete button click.
    // DOM event data is serialized: the button's data-* attributes arrive as `data.target.data`.
    onDeleteItem(data) {
        let itemId = Number(data.target.data.itemId);

        this.records = this.records.filter(record => record.id !== itemId);
        this.fire('deleteItem', {itemId}) // Fire a component-level event
    }
}

ListComponent = Neo.setupClass(ListComponent);


class MainView extends Container {
    static config = {
        className: 'Guides.vdom4.MainView',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module : Button,
            handler: 'up.onAddTask',
            iconCls: 'fa fa-plus',
            text   : 'Add task'
        }, {
            module   : ListComponent,
            reference: 'tasks'
        }]
    }

    onAddTask() {
        let tasks = this.getReference('tasks');

        tasks.addRecord(`Task ${tasks.records.length + 1}`)
    }
}

export default Neo.setupClass(MainView);
```

---

## Conclusion

Working with VDom in Neo.mjs provides fine-grained control over DOM manipulation while maintaining the engine's performance benefits. Key takeaways:

* **Separate Concerns**: VDom defines structure/attributes, `domListeners` handle events.
* **Use flags for node references**: More efficient than querying the real DOM.
* **Batch VDom updates**: Minimize DOM operations with `this.update()` or `Neo.applyDeltas()`.
* **Leverage `this.update()`**: Essential for VDom-to-DOM synchronization, letting the engine optimize diffing.
* **`Neo.applyDeltas()` for advanced cases**: Bypass diffing for extreme performance needs.
* **Follow security best practices**: Use `text` over `html` (unless sanitized), use `tag` for safe element creation.
* **Optimize for performance**: Batch updates, use efficient delegation, manage memory.
* **Test thoroughly**: VDom logic benefits from comprehensive testing due to its low-level nature.

The VDom layer is where Neo.mjs's performance optimizations happen, and understanding these patterns enables you to build sophisticated, high-performance custom components that integrate seamlessly with the engine's architecture.

Remember: Most development should happen at the Component Tree layer. Only drop down to VDom manipulation when you need the additional control and performance optimization it provides.
