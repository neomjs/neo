# ComboBox Field

The `Neo.form.field.ComboBox` is a powerful and flexible input component that provides a dropdown list for selecting one item. It combines the functionality of a text input field with a list, allowing users to either type to filter options or select directly from a predefined set of choices. For an array-valued multi-select with removable selections, use `Neo.form.field.Chip` (section 4).

## 1. Basic Usage

At its simplest, a `ComboBox` can be configured with a static array of data.

```javascript live-preview
import ComboBox      from '../../src/form/field/ComboBox.mjs';
import FormContainer from '../../src/form/Container.mjs';

class MainView extends FormContainer {
    static config = {
        className: 'MyComboBoxForm',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module       : ComboBox,
            labelPosition: 'inline',
            labelText    : 'Select a Fruit',
            name         : 'selectedFruit',
            width        : 200,

            store: { // Inline store configuration
                data: [
                    {id: 'apple',  name: 'Apple'},
                    {id: 'banana', name: 'Banana'},
                    {id: 'orange', name: 'Orange'},
                    {id: 'grape',  name: 'Grape'}
                ]
            }
        }]
    }
}

export default Neo.setupClass(MainView);
```

In this example:
*   The `store` config is an inline object that gets automatically converted into a `Neo.data.Store`.
*   The `id` property of each data item is used as the internal value, and `name` is used for display by default.
*   **Note**: If your data uses different property names for the unique identifier or display value (e.g., `cityId` instead of `id`), you must explicitly define a `model` (even inline) within the `store` config and set the `keyProperty` to match your unique identifier.

### What the field keeps when you leave it

The field value is the selected record itself. The `displayField` value supplies the text you see. The `valueField` value supplies the scalar the form submits. In the fruit example the record for Apple shows as `Apple` and submits as `'apple'` under `selectedFruit`.

Try these steps in the live preview above. The example uses the default `forceSelection: true`.

1. Choose Apple. Replace the text with `Zzzzz` and leave the field. Apple comes back and the form still submits `'apple'`. Text that matches no record is not a new choice so the field returns to the record it held before you typed.
2. Choose Apple again. Type `Ban` over it and wait for the Banana suggestion. Leave the field. Banana stays and the form submits `'banana'`. A suggestion that matches a record can replace the earlier record when you leave.
3. Choose Banana. Delete the text and leave the field. It stays empty and submits `null`. Type `Zzzzz` in the empty field and leave again. It stays empty and still submits `null`. Clearing the field removes the record first so no earlier record is waiting to return. Later unmatched text in that empty field has nothing to restore.

## 2. Data Integration with `Neo.data.Store`

For more complex scenarios, especially when dealing with large datasets or remote data, it's best practice to use a separate `Neo.data.Store` instance.

```javascript readonly
import ComboBox from '../../src/form/field/ComboBox.mjs';
import Store    from '../../src/data/Store.mjs';
import Model    from '../../src/data/Model.mjs';

// Define a Model for your data
class CountryModel extends Model {
    static config = {
        className: 'CountryModel',
        fields: [
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}

// Define a Store class
class CountriesStore extends Store {
    static config = {
        className: 'CountriesStore',
        model    : CountryModel,
        autoLoad : true,
        url      : '/path/to/your/countries.json' // Example: fetch data from a URL
    }
}

class CountryComboBoxForm extends Neo.form.Container {
    static config = {
        className: 'CountryComboBoxForm',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module   : ComboBox,
            labelText: 'Select a Country',
            name     : 'selectedCountry',
            store    : CountriesStore // Pass the Store Class
        }]
    }
}
```

### Passing Models and Stores: Flexibility in Configuration

Neo.mjs offers significant flexibility in how you configure models and stores for your components. For both the `model` config within a `Store` and the `store` config within a data-bound component (like `ComboBox`), you can typically pass one of three types:

1.  **Configuration Object**: A plain JavaScript object containing the properties for the model or store. Neo.mjs will automatically create an instance from this object. This is convenient for inline, simple definitions.
    ```javascript readonly
    // Example: Inline Store config for ComboBox
    store: {
        model: { // Model config object
            fields: [{name: 'id'}, {name: 'name'}]
        },
        data: [{id: 1, name: 'Item 1'}]
    }
    ```

2.  **Class Reference**: A direct reference to the class (e.g., `MyStoreClass`, `MyModelClass`). Neo.mjs will automatically instantiate this class when the component or store is created. This is the most common and recommended approach for reusable definitions.
    ```javascript readonly
    // Example: Passing a Store Class to ComboBox
    import MyStoreClass from './MyStoreClass.mjs';

    // ...
    items: [{
        module: ComboBox,
        store : MyStoreClass // Pass the Store Class
    }]
    ```
    ```javascript readonly
    // Example: Passing a Model Class to a Store
    import MyModelClass from './MyModelClass.mjs';

    class MyStoreClass extends Neo.data.Store {
        static config = {
            model: MyModelClass // Pass the Model Class
        }
    }
    ```

3.  **Instance**: A pre-created instance of the model or store. This is useful when you need a single, shared instance across multiple components (e.g., a singleton store for application-wide settings or a store that's managed externally).
    ```javascript readonly
    // Example: Passing a Store Instance to ComboBox
    const mySharedStore = Neo.create({
        module: Neo.data.Store,
        // ... store configs
    });

    // ...
    items: [{
        module: ComboBox,
        store : mySharedStore // Pass the Store Instance
    }]
    ```
    While less common for `model` configs (as models are typically instantiated by stores), you could theoretically pass a `Model` instance if a custom scenario required it.

Choosing the appropriate method depends on your application's architecture, reusability needs, and whether you require shared or independent data instances.

## 3. Key Configuration Options

The `ComboBox` offers several configurations to control its behavior and appearance:

*   **`displayField`**: (Default: `'name'`) This names the record property shown in the dropdown list and in the input field.
*   **`valueField`**: (Default: `'id'`) The field value stays the selected record. This names the record property the form submits through `getSubmitValue()`.
*   **`forceSelection`**: (Default: `true`) Only a matching record can stay when focus leaves. Unmatched text returns to the record held before typing or to empty when no record was held. Partial text with a matching suggestion accepts the suggested record. A field cleared on purpose stays empty.
*   **`editable`**: (Default: `true`) If `true`, the user can type into the input field. If `false`, the input field is read-only, and selection can only be made from the dropdown list.
*   **`filterDelay`**: (Default: `50`) The time in milliseconds to delay between user input and applying the filter to the dropdown list. Useful for performance with large stores.
*   **`typeAhead`**: (Default: `true`) If `true`, as the user types, the `ComboBox` will attempt to complete the input with the first matching record from the store, displaying the suggestion as a hint.
*   **`triggerAction`**: (Default: `'all'`) Controls what happens when the dropdown trigger is clicked.
    *   `'all'`: Shows all list items, regardless of current input.
    *   `'filtered'`: Shows only items that match the current input field's value.
*   **`listConfig`**: An object that allows you to configure the underlying `Neo.list.Base` component used for the dropdown. Checkboxes change the list presentation only; they do not change ComboBox's scalar value contract. `Neo.form.field.Chip` owns the multi-select contract.

```javascript live-preview
import ComboBox      from '../../src/form/field/ComboBox.mjs';
import FormContainer from '../../src/form/Container.mjs';

class MainView extends FormContainer {
    static config = {
        className: 'AdvancedComboBox',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module        : ComboBox,
            displayField  : 'cityName',
            editable      : true,
            filterDelay   : 200,
            forceSelection: false, // Allow custom input
            labelText     : 'Search for a City',
            name          : 'citySearch',
            triggerAction : 'filtered',
            typeAhead     : true,
            valueField    : 'cityId',
            width         : 300,

            store: {
                keyProperty: 'cityId',
                model      : {fields: [{name: 'cityId', type: 'String'}, {name: 'cityName', type: 'String'}]},

                data: [
                    {cityId: 'ny',  cityName: 'New York'},
                    {cityId: 'la',  cityName: 'Los Angeles'},
                    {cityId: 'chi', cityName: 'Chicago'},
                    {cityId: 'hou', cityName: 'Houston'}
                ]
            }
        }]
    }
}

export default Neo.setupClass(MainView);
```

Passing a saved city back is safe in this example because `keyProperty` and `valueField` both name `cityId`. A saved `'ny'` can be assigned to the field value and the store key lookup finds the New York record. Keep that agreement when you design your own data. Assignment looks up a store key first and display text next. If `valueField` named a different property then a submitted code could match the key of another record and restore the wrong city. In that case assign the record itself or assign its store key.

## 4. Multi-select with `Neo.form.field.Chip`

`Neo.form.field.Chip` reuses ComboBox filtering and picker navigation, but its `value` is an array of Store records and its submit value is an array of `valueField` values. Selected records render through `Neo.list.Chip`; each native close button removes one selection, and Backspace removes the last chip when the text input is empty.

Keyboard focus follows the rendered value order: Tab visits each selected chip's remove button, then the filter input, then the next control; Shift+Tab reverses that path. Picker navigation keeps focus in the input and uses `aria-activedescendant`, so Arrow keys and Enter toggle options without moving DOM focus into the popup.

```javascript live-preview
import ChipField     from '../../src/form/field/Chip.mjs';
import FormContainer from '../../src/form/Container.mjs';

class TagForm extends FormContainer {
    static config = {
        className: 'MyTagForm',
        items: [{
            module       : ChipField,
            displayField : 'name',
            labelText    : 'Tags',
            name         : 'tags',
            value        : ['engine', 'forms'],
            valueField   : 'id',
            store        : ['engine', 'forms', 'workers']
        }]
    }
}

export default Neo.setupClass(TagForm);
```

A `TagForm` instance returns `{tags: ['engine', 'forms']}` from `getSubmitValues()`. Typing filters the remaining picker options without clearing the selected chips.

## 5. Events

The `ComboBox` field emits several events that you can listen to for custom logic:

*   **`change`**: Inherited from `Neo.form.field.Base`. It fires when the field `value` config changes. Its `data.value` holds the new record or `null`. Its `data.oldValue` holds the previous record or `null`.
*   **`userChange`**: Inherited from `Neo.form.field.Base`. It fires from typing in the text input. Picking an option from the dropdown does not fire it.
*   **`select`**: Specific to `ComboBox`. It fires when an item is picked from the dropdown list. The selected record sits in `data.value` so read its name with `data.value.name`. There is no `data.record` property.

```javascript live-preview
import ComboBox      from '../../src/form/field/ComboBox.mjs';
import FormContainer from '../../src/form/Container.mjs';

class MainView extends FormContainer {
    static config = {
        className: 'ComboBoxWithEvents',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module       : ComboBox,
            labelPosition: 'top',
            labelText    : 'Choose an Option',
            name         : 'option',

            store: {
                data: [
                    {id: 1, name: 'Option A'},
                    {id: 2, name: 'Option B'}
                ]
            },
            listeners: {
                select: function(data) {
                    Neo.Main.log({value: `Selected record: ${data.value.name}`}); // data.value is the selected record
                },
                change: function(data) {
                    Neo.Main.log({value: `Field value changed (record or null): ${data.value?.name || data.value}`});
                },
                userChange: function(data) { // typing only
                    Neo.Main.log({value: `User typed. Field value now: ${data.value?.name || data.value}`});
                }
            }
        }]
    }
}

export default Neo.setupClass(MainView);
```

Pick Option B in the live preview above. The `select` and `change` listeners fire. The `select` listener reads the name with `data.value.name`. The `userChange` listener stays quiet for that picker click because no text was typed. Type in the field instead and `userChange` fires from the input path.
