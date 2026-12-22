---
seoTitle: "Localize a Neo.mjs App: Locale Providers, Plural Rules and Right-to-Left Layouts | Neo.mjs"
seoDescription: "Give each part of a Neo.mjs app its own language and writing direction: subtree-scoped locale providers, a deterministic fallback chain, Intl.PluralRules plurals, VDOM i18n and RTL overlays."
---
# Localization and Right-to-Left Layouts

The usual way to translate a web app is one global switch. A library holds the current language, every string reads it, and changing it re-renders the page. That works until the page is more than one app. Two dashboards can share one SharedWorker and one `appName`, a popup window can belong to one of them, and a support agent can want Arabic in one view while a colleague's view on the same screen stays in English. A global switch flips all of them. It also tends to write `lang` and `dir` onto `document.documentElement`, which a host page may own.

Neo.mjs scopes the language instead. A locale belongs to a component subtree, the way a theme or a state provider does. Each subtree resolves its messages through the same fixed chain, picks plural forms with the browser's own `Intl.PluralRules`, and sets `lang` and `dir` only on the roots it owns. This guide shows how to use it in your own app, from the first catalog to overlays and companion windows.

## A Locale Belongs to a Subtree

The owner of a language is a `Neo.localization.Provider`. You rarely create one by hand: any component accepts a `localeProvider` config, and everything inside that component finds it through `getLocaleProvider()`.

```javascript readonly
import Messages from './Messages.mjs';

class MainContainer extends Container {
    static config = {
        className     : 'Booking.view.MainContainer',
        // The booking view owns its language and writing direction
        localeProvider: {catalogs: Messages, dir: 'auto', locale: 'en-US'}
    }
}
```

That is the whole setup of the date range selector example (`examples/date/rangeSelector/`). The provider holds three things for its subtree:

- `locale`: the active BCP 47 tag. When it is `null`, the provider asks its `parent` provider, then falls back to `Neo.config.locale` without ever writing to it.
- `catalogs`: your app's plain dictionaries, keyed by locale tag.
- `dir`: the writing direction policy, covered below.

Because the provider lives on a component, two app roots get two providers, even when they run in the same SharedWorker under the same `appName`. Switching one of them to Arabic leaves the other in English. The provider marks `lang` on its owning component's root and never touches `document.documentElement`, so an app embedded in someone else's page leaves that page's attributes alone.

Changing the language is a config change on the provider:

```javascript readonly
let provider = this.getLocaleProvider();

provider.set({dir: 'auto', locale: 'ar'})
```

The provider then notifies only the components that take part in localization. It keeps them in a `Set`: a component joins when it calls `t()` or renders a VDOM `i18n` declaration (or sets `localized: true`), and leaves when it is destroyed. A grid with hundreds of non-localized cells does not walk those cells on a switch.

## Try It

The preview below gives one view three catalogs: English, German and Arabic. The view owns the provider, so the buttons switch its language and, through `dir: 'auto'`, its direction. Add messages to watch the plural forms change: English and German have two forms, while Arabic has six (try 0, 1, 2, 3, 11 and 100). The number itself is formatted with `Intl.NumberFormat` in the active locale.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Component from '../component/Base.mjs';
import Toolbar   from '../toolbar/Base.mjs';
import Viewport  from '../container/Viewport.mjs';

const catalogs = {
    en: {
        'inbox.add'  : 'Add a message',
        'inbox.clear': 'Mark all read',
        'inbox.count': {one: '{number} unread message', other: '{number} unread messages'},
        'inbox.title': 'Inbox'
    },
    de: {
        'inbox.add'  : 'Nachricht hinzufügen',
        'inbox.clear': 'Alle als gelesen markieren',
        'inbox.count': {one: '{number} ungelesene Nachricht', other: '{number} ungelesene Nachrichten'},
        'inbox.title': 'Posteingang'
    },
    ar: {
        'inbox.add'  : 'أضف رسالة',
        'inbox.clear': 'تعليم الكل كمقروء',
        'inbox.count': {
            zero : 'لا توجد رسائل غير مقروءة',
            one  : 'رسالة واحدة غير مقروءة',
            two  : 'رسالتان غير مقروءتين',
            few  : '{number} رسائل غير مقروءة',
            many : '{number} رسالة غير مقروءة',
            other: '{number} رسالة غير مقروءة'
        },
        'inbox.title': 'البريد الوارد'
    }
};

class MainView extends Viewport {
    static config = {
        className     : 'Guide.localization.MainView',
        layout        : {ntype: 'vbox', align: 'start'},
        localeProvider: {catalogs, dir: 'auto', locale: 'en'},
        style         : {gap: '1em', padding: '1em'},
        unread        : 0,

        items: [{
            module: Toolbar,
            items : [
                {module: Button, handler: 'up.onLanguageClick', lang: 'en', reference: 'en', text: 'English'},
                {module: Button, handler: 'up.onLanguageClick', lang: 'de', reference: 'de', text: 'Deutsch'},
                {module: Button, handler: 'up.onLanguageClick', lang: 'ar', reference: 'ar', text: 'العربية'}
            ]
        }, {
            // A raw VDOM leaf: the App Worker resolves i18n before the render leaves it
            module: Component,
            vdom  : {tag: 'h2', i18n: {text: 'inbox.title'}}
        }, {
            module   : Component,
            reference: 'count',
            vdom     : {tag: 'p'}
        }, {
            module: Toolbar,
            items : [
                {module: Button, handler: 'up.onAddClick',   reference: 'add'},
                {module: Button, handler: 'up.onClearClick', reference: 'clear'}
            ]
        }]
    }

    onAddClick() {
        this.unread++;
        this.refreshText()
    }

    onClearClick() {
        this.unread = 0;
        this.refreshText()
    }

    onConstructed() {
        super.onConstructed();
        this.refreshText()
    }

    onLanguageClick({component}) {
        this.getLocaleProvider().locale = component.reference
    }

    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.isConstructed && this.refreshText()
    }

    // Widget configs (button text, paragraph text) are set through their owners
    refreshText() {
        let me     = this,
            number = new Intl.NumberFormat(me.getLocaleProvider().getLocale()).format(me.unread);

        me.getReference('add').text   = me.t('inbox.add');
        me.getReference('clear').text = me.t('inbox.clear');
        me.getReference('count').text = me.t('inbox.count', {count: me.unread, params: {number}})
    }
}

export default Neo.setupClass(MainView);
```

In Arabic, the view lines up on the right and both toolbars reverse their order. Nothing in the view handles direction: the provider sets `dir="rtl"` and `lang="ar"` on the view's root, and the layout follows them.

## How a Key Resolves

Every message has a stable, namespaced key such as `inbox.count` or `neo.grid.searchToolbar.query.placeholder`. Namespaces keep identical English wording apart: an Engine control's "records" and your app's "bookings" never collide. When a component asks for a key, its provider tries six places in a fixed order and takes the first one that defines it:

```mermaid
flowchart TD
    Ask["component.t('inbox.count', {count: 3})"] --> Chain
    subgraph Chain["The first level that defines the key wins"]
        L1["1. Instance override<br/>(i18nOverrides)"] -- "missing" --> L2["2. App catalog<br/>exact tag<br/>(de-AT)"]
        L2 -- "missing" --> L3["3. App catalog<br/>base language<br/>(de)"]
        L3 -- "missing" --> L4["4. Engine catalog<br/>exact tag"]
        L4 -- "missing" --> L5["5. Engine catalog<br/>base language"]
        L5 -- "missing" --> L6["6. Owning class<br/>default<br/>(static i18n)"]
    end
    Chain -- "found" --> Plural["A plural map? Intl.PluralRules picks the form<br/>for the locale the message came from"]
    Plural --> Fill["Named {param} placeholders filled in"]
    L6 -- "missing everywhere" --> Miss["The key itself is returned,<br/>with a warning in development"]
```

Each level has an owner:

- **Instance overrides** are the `i18nOverrides` config of one component. They win over everything and survive locale switches, which is what you want when an app renames one control in one place.
- **App catalogs** are the provider's `catalogs`. A partial dictionary is enough: override the keys you care about, and the rest keep resolving further down. A `de-AT` dictionary only needs the words that differ from `de`. A provider with a `parent` also looks in its parent's catalogs.
- **Engine catalogs** hold translations for Engine controls. They are plain dictionaries that you register once with the `Neo.localization.Catalog` singleton; German ships in `src/localization/catalogs/de.mjs`:

  ```javascript readonly
  import Catalog from '../../src/localization/Catalog.mjs';
  import de      from '../../src/localization/catalogs/de.mjs';

  Catalog.registerEngineCatalog('de', de);
  ```

- **Owning class defaults** are the English strings a class declares in `static i18n`, beside the code that uses them. `Neo.grid.SearchToolbar`, `Neo.date.RangeSelector` and the Gantt and grid header menus all declare theirs this way, so an app can translate them without subclassing their internals.

A key that no level defines never throws, in development or production. The call returns the key itself (or a `fallback` you pass), so the screen shows `inbox.count` rather than breaking. In development the catalog also emits one structured `console.warn` with the key, the locale and the owner. It runs in the App Worker: with a SharedWorker, open that worker's DevTools to see it, because its console does not reach the page's. In production the warning is off unless you give the provider a `diagnosticHandler`.

## Placeholders and Plurals

Placeholders are named, never positional: `'{start} to {end} · {nights}'`, not `'{0} to {1}'`. A translator can move them, and a reviewer can see what each one holds.

A message that depends on a number is a plural map instead of a string. The keys are the CLDR categories `zero`, `one`, `two`, `few`, `many` and `other`, and `other` is required in every map. The provider asks `Intl.PluralRules` which category a count falls into for the locale the message was found in, so a German message falling back from `de-AT` to `de` is still counted by German rules. English needs `one` and `other`; Arabic uses all six. `Catalog.validateCatalog(locale, messages)` reports a map without `other`, or with a category the locale never produces.

Pass the count separately from the parameters, so the displayed number can be formatted for the locale while the rules see the plain number. The date range selector example does exactly that for its night count:

```javascript readonly
let duration = me.t('stay.nights', {count: nights, params: {number: me.summaryNumbers.format(nights)}});
```

Here `summaryNumbers` is an `Intl.NumberFormat` built for the active locale, and the catalog entry is `{one: '{number} night', other: '{number} nights'}`.

Plain dictionaries, named placeholders and plural maps are the whole message syntax. There is no ICU MessageFormat parser to load.

## Two Ways a String Reaches the Screen

A translated string ends up either in a widget's config or directly in VDOM, and each has its own path.

**Widget configs.** A button's `text`, a field's `labelText` and `placeholderText`, a `tooltip`: these are reactive configs, and other parts of the engine read them, from lazy tooltips to the Neural Link. Set them through the owner. Override `onLocaleChange()`, call `t()`, and assign the result, as the preview's `refreshText()` does. Calling `t()` also signs the component up for future switches.

**Raw VDOM leaves.** For a heading or a paragraph that no config owns, declare the key in the VDOM with the reserved `i18n` pseudo-attribute:

```javascript readonly
{module: Component, vdom: {tag: 'h2', i18n: {text: 'daybook.slip.title'}}}
```

The keys of `i18n` are the slots to fill (`text`, or an attribute such as `'aria-label'`), and it can carry `params` and a `count`. The App Worker resolves these declarations on the snapshot it is about to render and deletes `i18n` from it, both when the component mounts and on every update. What leaves the App Worker is ordinary VDOM with ordinary text, so the optional VDom Worker, the renderers and the DOM never see a translation object. A locale switch re-renders only the components that declared one.

```mermaid
flowchart TD
    Declared["Component VDOM<br/>{tag: 'h2', i18n: {text: 'inbox.title'}}"] --> Snapshot["App Worker builds the render snapshot"]
    Snapshot --> Resolve["Resolve each i18n slot through<br/>the component's locale provider"]
    Resolve --> Strip["Write the text into the node,<br/>delete the i18n property"]
    Strip --> Handoff["Diff in the App Worker,<br/>or hand off to the VDom Worker"]
    Handoff --> DOM["Main thread applies deltas:<br/>plain text, no i18n metadata"]
    Switch["provider.locale = 'ar'"] --> Notify["Only registered components update"]
    Notify --> Snapshot
```

One caveat follows from this. A subtree marked `static: true` produces no deltas after its first render, by design. An `i18n` declaration inside one would keep its first language forever, so in development the engine reports it with an `I18N_STATIC_ANCESTOR` diagnostic. Keep localized regions dynamic.

## Writing Direction

The provider's `dir` config has three meanings:

- `null`, the default, leaves direction alone. The view inherits it from the host page or an ancestor.
- `'ltr'` or `'rtl'` is an explicit direction. It stays when the locale changes.
- `'auto'` derives the direction from the active locale, through `Intl.Locale` text info where the browser has it, with a built-in list of right-to-left languages as the fallback.

`provider.getEffectiveDir()` returns the direction in force. The date range selector uses it for its "Right to left" toggle: picking a language resets `dir` to `'auto'`, and the toggle then sets an explicit `'rtl'` or `'ltr'` on top, so you can test either direction in any language.

Direction is one input; locale-aware formatting is another. `Neo.form.field.Number` with `useLocalizedFormat` formats its value with `Intl.NumberFormat` in its owning provider's locale (or its own `locale` config), and accepts either decimal separator while you type. `Neo.form.field.Currency` takes the option too, and always shows two decimals.

## Overlays and Other Windows

Menus, pickers, dialogs and toasts float under `document.body`, outside the DOM root that carries `lang` and `dir`. The provider follows them there: a component rendered outside its locale owner's root gets the owner's active `lang` and effective `dir` on its own root, and keeps following switches while it is shown. The window's shared tooltip does the same for the target under the pointer, so one tooltip singleton can speak German over one app and English over the next. An explicit `lang` or `dir` configured on the overlay itself wins, and an overlay with no locale owner gets no attributes at all.

A companion window opened by your app can share its opener's language. Link its provider to the opener's:

```javascript readonly
localeProvider: {parent: opener.getLocaleProvider()}
```

With `locale` left unset, the companion follows the opener, and it inherits the opener's catalogs and direction. A companion whose state provider is linked to the opener's (`{parent: primaryView.getStateProvider()}`) finds the opener's locale provider through that link as well. Two primary windows that you did not link stay independent.

## Where to Go Next

- `examples/date/rangeSelector/` is a full booking view: an app catalog in `Messages.mjs` with English and Arabic, plural night counts, Arabic translations of the Engine range selector's own keys, and a direction toggle.
- `examples/theme/daybook/` uses VDOM `i18n` declarations for its headings and notes.
- `src/localization/Provider.mjs` and `src/localization/Catalog.mjs` document every config and method, and `src/grid/SearchToolbar.mjs` shows an Engine control declaring its defaults in `static i18n`.
- The decision behind this design, including the measurements that chose a per-provider component set over a per-node index, is [ADR 0046](../../agentos/decisions/0046-neo-native-localization.md).
- [Styling and Theming](../uibuildingblocks/StylingAndTheming.md) covers the other half of adapting a view to its reader.
