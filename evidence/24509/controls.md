# Every control of a class page

424 controls on 60 class pages, each one used once through the real page code: the field got the value in "Set to", the config of the component had it afterwards, and the code beside the component held it in a marked line.

Kinds of fields: Switch 148, Number 122, Text 91, Select 44, Range 12, Date 4, Time 3.

Five controls have no row, because the class page does not list what they set. They have no effect in the workbench either.

| Class | Without a row | Reason |
|---|---|---|
| `Neo.functional.button.Base` | `height`, `tooltip`, `ui`, `width` | the class has no such config, so the control sets a plain property and nothing changes |
| `Neo.list.Base` | `activeIndex` | the class has no such config, so the control sets a plain property and nothing changes |

| Class | Config | Field | Limits | At the start | Set to |
|---|---|---|---|---|---|
| `Neo.button.Base` | `badgePosition` | Select | 4 options | 'top-end' | 'bottom-end' |
|  | `badgeText` | Text |  | 'Badge' | 'Neo' |
|  | `disabled` | Switch |  | false | true |
|  | `height` | Number | 30 to 300, step 5 | 50 | 55 |
|  | `iconCls` | Text |  | 'fa fa-home' | 'Neo' |
|  | `iconColor` | Text |  | null | 'Neo' |
|  | `iconPosition` | Select | 4 options | 'start' | 'end' |
|  | `rippleEffectDuration` | Number | 100 to 5000, step 100 | 400 | 500 |
|  | `text` | Text |  | 'Hello World' | 'Neo' |
|  | `tone` | Select |  | null | 'danger' |
|  | `tooltip` | Text |  | null | 'Neo' |
|  | `ui` | Select | 3 options | 'primary' | 'secondary' |
|  | `useRippleEffect` | Switch |  | true | false |
|  | `width` | Number | 100 to 300, step 5 | 150 | 155 |
| `Neo.button.Effect` | `badgePosition` | Select | 4 options | 'top-end' | 'bottom-end' |
|  | `badgeText` | Text |  | 'Badge' | 'Neo' |
|  | `disabled` | Switch |  | false | true |
|  | `height` | Number | 30 to 300, step 5 | 50 | 55 |
|  | `iconCls` | Text |  | 'fa fa-home' | 'Neo' |
|  | `iconColor` | Text |  | null | 'Neo' |
|  | `iconPosition` | Select | 4 options | 'start' | 'end' |
|  | `rippleEffectDuration` | Number | 100 to 5000, step 100 | 400 | 500 |
|  | `text` | Text |  | 'Hello World' | 'Neo' |
|  | `tooltip` | Text |  | null | 'Neo' |
|  | `ui` | Select | 3 options | 'primary' | 'secondary' |
|  | `useRippleEffect` | Switch |  | true | false |
|  | `width` | Number | 100 to 300, step 5 | 150 | 155 |
| `Neo.button.Split` | `height` | Number | 30 to 300, step 5 | null | 30 |
|  | `hideTriggerButton` | Switch |  | false | true |
|  | `iconCls` | Text |  | 'fa fa-floppy-disk' | 'Neo' |
|  | `iconColor` | Text |  | null | 'Neo' |
|  | `iconPosition` | Select | 4 options | 'start' | 'end' |
|  | `text` | Text |  | 'Save' | 'Neo' |
|  | `tone` | Select |  | null | 'danger' |
|  | `ui` | Select | 4 options | 'secondary' | 'ghost' |
|  | `width` | Number | 100 to 300, step 5 | null | 100 |
| `Neo.component.Canvas` | `offscreen` | Switch |  | true | false |
|  | `height` | Number | 100 to 800, step 5 | 400 | 405 |
|  | `width` | Number | 100 to 800, step 5 | 400 | 405 |
| `Neo.component.Carousel` | `height` | Range | 200 to 800 | 400 | 401 |
|  | `width` | Range | 200 to 800 | 320 | 321 |
| `Neo.component.Chip` | `closable` | Switch |  | true | false |
|  | `height` | Number | 20 to 100, step 2 | 30 | 32 |
|  | `iconCls` | Text |  | 'fa fa-home' | 'Neo' |
|  | `text` | Text |  | 'Hello World' | 'Neo' |
|  | `width` | Number | 100 to 300, step 5 | null | 100 |
| `Neo.component.Circle` | `height` | Range | 200 to 800 | 500 | 501 |
|  | `innerRadius` | Range | 30 to 150 | 100 | 101 |
|  | `itemSize` | Range | 20 to 70 | 60 | 61 |
|  | `maxItems` | Range | 1 to 15 | 12 | 13 |
|  | `rotateX` | Range | -180 to 180 | 0 | 1 |
|  | `rotateY` | Range | -180 to 180 | 0 | 1 |
|  | `rotateZ` | Range | 0 to 360 | 0 | 1 |
|  | `width` | Range | 200 to 800 | 500 | 501 |
| `Neo.component.Clock` | `fontSize` | Number | 1 to 30 | 12 | 13 |
|  | `size` | Number | 20 to 600 | 300 | 301 |
|  | `time` | Time | 00:00 to 12:00 | '10:20' | '10:30' |
| `Neo.component.DateSelector` | `dayNameFormat` | Select | 3 options | 'short' | 'narrow' |
|  | `height` | Number | 230 to 800, step 10 | 300 | 310 |
|  | `maxValue` | Date |  | null | '2026-12-24' |
|  | `minValue` | Date |  | null | '2026-12-24' |
|  | `showCellBorders` | Switch |  | false | true |
|  | `showDisabledDays` | Switch |  | true | false |
|  | `useAnimations` | Switch |  | true | false |
|  | `weekStartDay` | Select | 3 options | 0 | 6 |
|  | `width` | Number | 240 to 800, step 10 | 300 | 310 |
| `Neo.component.MagicMoveText` | `autoCycle` | Switch |  | true | false |
|  | `autoCycleInterval` | Number | 0 to 10000, step 1000 | 2000 | 3000 |
|  | `colorFadeIn` | Text |  | null | 'Neo' |
|  | `colorFadeOut` | Text |  | null | 'Neo' |
|  | `colorMove` | Text |  | null | 'Neo' |
|  | `fontFamily` | Text |  | 'Helvetica Neue' | 'Neo' |
|  | `transitionTime` | Number | 50 to 900, step 50 | 500 | 550 |
| `Neo.component.Progress` | `height` | Number | 20 to 100, step 2 | 30 | 32 |
|  | `labelText` | Text |  | 'Hello World' | 'Neo' |
|  | `width` | Number | 100 to 300, step 5 | null | 100 |
|  | `value` | Number | 0 to 100 | 40 | 41 |
| `Neo.component.Slider` | `showFill` | Switch |  | true | false |
|  | `disabled` | Switch |  | false | true |
|  | `readOnly` | Switch |  | false | true |
| `Neo.component.StatusBadge` | `height` | Number | 20 to 100, step 2 | 30 | 32 |
|  | `width` | Number | 100 to 300, step 5 | null | 100 |
|  | `text` | Text |  | null | 'Neo' |
|  | `iconCls` | Text |  | null | 'Neo' |
|  | `trailingIconCls` | Text |  | null | 'Neo' |
|  | `state` | Select | 6 options | 'info' | 'alert' |
| `Neo.component.Video` | `playing` | Switch |  | true | false |
|  | `height` | Number | 135 to 540, step 15 | 180 | 195 |
|  | `width` | Number | 240 to 800, step 20 | 320 | 340 |
| `Neo.component.mwc.Button` | `dense` | Switch |  | false | true |
|  | `disabled` | Switch |  | false | true |
|  | `icon` | Text |  | 'event' | 'Neo' |
|  | `label` | Text |  | 'Hello World' | 'Neo' |
|  | `outlined` | Switch |  | true | false |
|  | `raised` | Switch |  | false | true |
|  | `unelevated` | Switch |  | false | true |
| `Neo.component.mwc.TextField` | `disabled` | Switch |  | false | true |
|  | `helper` | Text |  | 'Helper Text' | 'Neo' |
|  | `icon` | Text |  | 'event' | 'Neo' |
|  | `iconTrailing` | Text |  | 'delete' | 'Neo' |
|  | `label` | Text |  | 'Hello World' | 'Neo' |
|  | `outlined` | Switch |  | true | false |
|  | `placeholder` | Text |  | '' | 'Neo' |
|  | `value` | Text |  | 'Foo' | 'Neo' |
| `Neo.component.wrapper.MonacoEditor` | `contextmenu` | Switch |  | false | true |
|  | `cursorBlinking` | Select | 5 options | 'blink' | 'expand' |
|  | `domReadOnly` | Switch |  | false | true |
|  | `editorTheme` | Select | 4 options | 'vs-dark' | 'hc-black' |
|  | `fontSize` | Number | 8 to 30 | 14 | 15 |
|  | `height` | Number | 300 to 1000, step 10 | 500 | 510 |
|  | `readOnly` | Switch |  | false | true |
|  | `scrollBeyondLastLine` | Switch |  | false | true |
|  | `showLineNumbers` | Switch |  | true | false |
|  | `width` | Number | 300 to 1000, step 10 | 500 | 510 |
| `Neo.container.Accordion` | `maxExpandedItems` | Number | 0 to 4 | 1 | 2 |
|  | `height` | Number | 240 to 800, step 10 | 420 | 430 |
|  | `width` | Number | 240 to 800, step 10 | 320 | 330 |
| `Neo.date.SelectorContainer` | `dayNameFormat` | Select | 3 options | 'short' | 'narrow' |
|  | `height` | Number | 230 to 800, step 10 | 300 | 310 |
|  | `maxValue` | Date |  | null | '2026-12-24' |
|  | `minValue` | Date |  | null | '2026-12-24' |
|  | `showCellBorders` | Switch |  | false | true |
|  | `showDisabledDays` | Switch |  | true | false |
|  | `useAnimations` | Switch |  | true | false |
|  | `weekStartDay` | Select | 3 options | 0 | 6 |
|  | `width` | Number | 240 to 800, step 10 | 300 | 310 |
| `Neo.form.Fieldset` | `collapsible` | Switch |  | true | false |
|  | `height` | Number | 50 to 800, step 5 | null | 50 |
|  | `iconClsChecked` | Text |  | 'far fa-check' | 'Neo' |
|  | `iconClsUnchecked` | Text |  | 'far fa-square' | 'Neo' |
|  | `title` | Text |  | 'My Fieldset' | 'Neo' |
|  | `width` | Number | 50 to 800, step 5 | 300 | 305 |
| `Neo.form.field.CheckBox` | `disabled` | Switch |  | false | true |
|  | `error` | Text |  | null | 'Neo' |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 2 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Updates' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 80 | 85 |
|  | `required` | Switch |  | false | true |
|  | `valueLabel` | Text |  | 'Email me release notes' | 'Neo' |
|  | `width` | Number | 50 to 500, step 5 | 300 | 305 |
| `Neo.form.field.Chip` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `editable` | Switch |  | true | false |
|  | `labelPosition` | Select | 5 options | 'inline' | 'top' |
|  | `labelText` | Text |  | 'US states' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 150 | 155 |
|  | `placeholderText` | Text |  | 'Type a state' | 'Neo' |
|  | `readOnly` | Switch |  | false | true |
|  | `width` | Number | 50 to 300, step 5 | 300 | 295 |
| `Neo.form.field.Color` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `hidePickerOnSelect` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'inline' | 'top' |
|  | `labelText` | Text |  | 'Accent color' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 150 | 155 |
|  | `placeholderText` | Text |  | 'Pick a color' | 'Neo' |
|  | `typeAhead` | Switch |  | true | false |
|  | `width` | Number | 50 to 300, step 5 | 240 | 245 |
| `Neo.form.field.ComboBox` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `editable` | Switch |  | true | false |
|  | `forceSelection` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `hidePickerOnSelect` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'inline' | 'top' |
|  | `labelText` | Text |  | 'State' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 150 | 155 |
|  | `placeholderText` | Text |  | 'Type or pick a state' | 'Neo' |
|  | `readOnly` | Switch |  | false | true |
|  | `typeAhead` | Switch |  | true | false |
|  | `width` | Text | 50 to 300, step 5 | 300 | 'Neo' |
| `Neo.form.field.Country` | `labelText` | Text |  | 'Country' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | 'Pick a country' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 80 | 85 |
|  | `width` | Number | 150 to 500, step 10 | 300 | 310 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
|  | `showFlags` | Switch |  | true | false |
| `Neo.form.field.Currency` | `labelText` | Text |  | 'Price (EUR)' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | '0.00' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 90 | 95 |
|  | `width` | Number | 150 to 500, step 10 | 260 | 270 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
|  | `maxValue` | Number | 100 to 1000000, step 100 | 100000 | 100100 |
| `Neo.form.field.Date` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `hidePickerOnSelect` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Start date' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 90 | 95 |
|  | `placeholderText` | Text |  | 'Pick a date' | 'Neo' |
|  | `width` | Number | 50 to 300, step 5 | 290 | 295 |
| `Neo.form.field.Display` | `labelText` | Text |  | 'Order number' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 110 | 115 |
|  | `width` | Number | 150 to 500, step 10 | 300 | 310 |
|  | `hideLabel` | Switch |  | false | true |
| `Neo.form.field.Email` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Email' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 70 | 75 |
|  | `placeholderText` | Text |  | 'name@example.com' | 'Neo' |
|  | `required` | Switch |  | false | true |
|  | `width` | Number | 50 to 300, step 5 | 300 | 295 |
| `Neo.form.field.FileUpload` | `width` | Number | 240 to 400, step 10 | 340 | 350 |
| `Neo.form.field.IBAN` | `labelText` | Text |  | 'IBAN' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | 'DE00 0000 0000 0000 0000 00' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 60 | 65 |
|  | `width` | Number | 150 to 500, step 10 | 340 | 350 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
| `Neo.form.field.Number` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelText` | Text |  | 'Quantity' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 10 | 80 | 90 |
|  | `maxValue` | Number | 5 to 100 | 100 | 99 |
|  | `minValue` | Number | -100 to 50 | 1 | 2 |
|  | `placeholderText` | Text |  | 'How many?' | 'Neo' |
|  | `stepSize` | Number | 0.01 to 10, step 0.01 | 1 | 1.01 |
|  | `triggerPosition` | Select | 2 options | 'right' | 'sides' |
|  | `useSpinButtons` | Switch |  | true | false |
|  | `wrapValue` | Switch |  | true | false |
|  | `width` | Number | 50 to 300, step 5 | 220 | 225 |
| `Neo.form.field.Password` | `labelText` | Text |  | 'Password' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | 'At least 8 characters' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 90 | 95 |
|  | `width` | Number | 150 to 500, step 10 | 300 | 310 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
|  | `minLength` | Number | 1 to 20 | 8 | 9 |
| `Neo.form.field.Phone` | `labelText` | Text |  | 'Phone' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | '+49 30 1234567' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 70 | 75 |
|  | `width` | Number | 150 to 500, step 10 | 280 | 290 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
| `Neo.form.field.Picker` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Label' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 70 | 75 |
|  | `placeholderText` | Text |  | null | 'Neo' |
|  | `width` | Number | 50 to 300, step 5 | 200 | 205 |
| `Neo.form.field.Radio` | `disabled` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 2 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Delivery' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 80 | 85 |
|  | `required` | Switch |  | false | true |
|  | `valueLabel` | Text |  | 'Express' | 'Neo' |
|  | `width` | Number | 50 to 500, step 5 | 300 | 305 |
| `Neo.form.field.Range` | `labelText` | Text |  | 'Volume' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 100 | 105 |
|  | `width` | Number | 150 to 500, step 10 | 300 | 310 |
|  | `hideLabel` | Switch |  | false | true |
|  | `minValue` | Number | -100 to 200, step 10 | 0 | 10 |
|  | `maxValue` | Number | -100 to 200, step 10 | 100 | 110 |
| `Neo.form.field.Search` | `labelText` | Text |  | 'Search' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | 'Search examples' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 70 | 75 |
|  | `width` | Number | 150 to 500, step 10 | 300 | 310 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | true | false |
|  | `required` | Switch |  | false | true |
| `Neo.form.field.Select` | `customizable` | Switch |  | true | false |
|  | `required` | Switch |  | false | true |
|  | `disabled` | Switch |  | false | true |
|  | `labelText` | Text |  | 'Fruit' | 'Neo' |
| `Neo.form.field.Slider` | `labelText` | Text |  | 'Volume' | 'Neo' |
|  | `labelWidth` | Number | 60 to 220, step 10 | 120 | 130 |
|  | `hideLabel` | Switch |  | false | true |
|  | `readOnly` | Switch |  | false | true |
|  | `disabled` | Switch |  | false | true |
| `Neo.form.field.Switch` | `checked` | Switch |  | true | false |
|  | `disabled` | Switch |  | false | true |
|  | `error` | Text |  | null | 'Neo' |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 2 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Notifications' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 100 | 105 |
|  | `required` | Switch |  | false | true |
|  | `valueLabel` | Text |  | null | 'Neo' |
|  | `width` | Number | 50 to 500, step 5 | 200 | 205 |
| `Neo.form.field.Text` | `autoComplete` | Switch |  | false | true |
|  | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `disabled` | Switch |  | false | true |
|  | `error` | Text |  | null | 'Neo' |
|  | `errorTextRequired` | Text |  | 'Required' | 'Neo' |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'inline' | 'top' |
|  | `labelText` | Text |  | 'Project name' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 150 | 155 |
|  | `maxLength` | Number | 1 to 50 | 40 | 41 |
|  | `minLength` | Number | 1 to 50 | 3 | 4 |
|  | `placeholderText` | Text |  | 'Name your project' | 'Neo' |
|  | `readOnly` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
|  | `showCharacterCount` | Switch |  | true | false |
|  | `showOptionalText` | Switch |  | false | true |
|  | `spellCheck` | Switch |  | false | true |
|  | `subLabelText` | Text |  | null | 'Neo' |
|  | `width` | Number | 50 to 300, step 5 | 300 | 295 |
| `Neo.form.field.TextArea` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `cols` | Number | 0 to 100 | null | 0 |
|  | `showCharacterCount` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'top' | 'right' |
|  | `labelText` | Text |  | 'Message' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 150 | 155 |
|  | `placeholderText` | Text |  | 'What can we help with?' | 'Neo' |
|  | `resizable` | Switch |  | false | true |
|  | `autoGrow` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
|  | `rows` | Number | 0 to 100 | 3 | 4 |
|  | `width` | Number | 50 to 800, step 5 | 360 | 365 |
|  | `wrap` | Select | 4 options | null | 'hard' |
| `Neo.form.field.Time` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Start time' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 90 | 95 |
|  | `maxValue` | Time |  | '16:00' | '10:30' |
|  | `minValue` | Time |  | '08:00' | '10:30' |
|  | `placeholderText` | Text |  | 'Pick a time' | 'Neo' |
|  | `required` | Switch |  | false | true |
|  | `stepSize` | Number | 1 to 10800 | 300 | 301 |
|  | `width` | Number | 50 to 300, step 5 | 230 | 235 |
| `Neo.form.field.Url` | `clearable` | Switch |  | true | false |
|  | `clearToOriginalValue` | Switch |  | false | true |
|  | `hideLabel` | Switch |  | false | true |
|  | `labelPosition` | Select | 5 options | 'left' | 'top' |
|  | `labelText` | Text |  | 'Website' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 80 | 85 |
|  | `placeholderText` | Text |  | 'https://domain.com' | 'Neo' |
|  | `required` | Switch |  | false | true |
|  | `width` | Number | 50 to 300, step 5 | 300 | 295 |
| `Neo.form.field.ZipCode` | `labelText` | Text |  | 'ZIP code' | 'Neo' |
|  | `labelPosition` | Select | 3 options | 'left' | 'top' |
|  | `placeholderText` | Text |  | '10115' | 'Neo' |
|  | `labelWidth` | Number | 50 to 200, step 5 | 80 | 85 |
|  | `width` | Number | 150 to 500, step 10 | 220 | 230 |
|  | `clearable` | Switch |  | true | false |
|  | `hideLabel` | Switch |  | false | true |
|  | `required` | Switch |  | false | true |
| `Neo.functional.button.Base` | `badgePosition` | Select | 4 options | 'top-end' | 'bottom-end' |
|  | `badgeText` | Text |  | '0' | 'Neo' |
|  | `disabled` | Switch |  | false | true |
|  | `height` (no row) | Number | 30 to 300, step 5 | 50 | 55 |
|  | `iconCls` | Text |  | 'fa fa-home' | 'Neo' |
|  | `iconColor` | Text |  | null | 'Neo' |
|  | `iconPosition` | Select | 4 options | 'start' | 'end' |
|  | `rippleEffectDuration` | Number | 100 to 5000, step 100 | 400 | 500 |
|  | `text` | Text |  | 'Hello World' | 'Neo' |
|  | `tooltip` (no row) | Text |  | not set | 'Neo' |
|  | `ui` (no row) | Select | 3 options | 'primary' | 'secondary' |
|  | `useRippleEffect` | Switch |  | true | false |
|  | `width` (no row) | Number | 100 to 300, step 5 | 150 | 155 |
| `Neo.grid.Container` | `rowHeight` | Number | 20 to 60 | 32 | 33 |
| `Neo.list.Base` | `activeIndex` (no row) | Number | 0 to 5 | not set | 0 |
|  | `disableSelection` | Switch |  | false | true |
|  | `draggable` | Switch |  | true | false |
|  | `height` | Number | 30 to 300, step 5 | null | 30 |
|  | `useCheckBoxes` | Switch |  | false | true |
|  | `width` | Number | 100 to 300, step 5 | 100 | 105 |
| `Neo.list.Buffered` | `bufferRowRange` | Number | 0 to 20 | 3 | 4 |
|  | `itemHeight` | Number | 20 to 120, step 10 | 40 | 50 |
|  | `height` | Number | 120 to 800, step 40 | 400 | 440 |
| `Neo.list.Chip` | `disableSelection` | Switch |  | false | true |
|  | `height` | Number | 30 to 800, step 5 | null | 30 |
|  | `stacked` | Switch |  | true | false |
|  | `width` | Number | 100 to 800, step 5 | null | 100 |
| `Neo.list.Circle` | `disableSelection` | Switch |  | false | true |
|  | `height` | Number | 300 to 1000, step 5 | 560 | 565 |
|  | `width` | Number | 300 to 1000, step 5 | 800 | 805 |
| `Neo.list.Color` | `disableSelection` | Switch |  | false | true |
|  | `height` | Number | 30 to 300, step 5 | null | 30 |
|  | `width` | Number | 100 to 300, step 5 | 100 | 105 |
| `Neo.menu.List` | `height` | Number | 30 to 800, step 5 | null | 30 |
|  | `width` | Number | 100 to 800, step 5 | null | 100 |
| `Neo.menu.Panel` | `height` | Number | 30 to 800, step 5 | null | 30 |
|  | `subMenuGap` | Number | 0 to 20 | 0 | 1 |
|  | `width` | Number | 100 to 800, step 5 | null | 100 |
| `Neo.sitemap.Component` | `height` | Range | 160 to 800 | 200 | 201 |
|  | `width` | Range | 224 to 800 | 460 | 461 |
| `Neo.tab.Container` | `activeIndex` | Number | 0 to 2 | 0 | 1 |
|  | `height` | Number | 300 to 800, step 5 | 300 | 305 |
|  | `dragResortable` | Switch |  | true | false |
|  | `width` | Number | 250 to 800, step 5 | 500 | 505 |
|  | `useActiveTabIndicator` | Switch |  | true | false |
| `Neo.table.Container` | `sortable` | Switch |  | true | false |
|  | `showHeaderFilters` | Switch |  | false | true |
| `Neo.tree.Accordion` | `rootParentsAreCollapsible` | Switch |  | true | false |
|  | `firstParentIsVisible` | Switch |  | true | false |
|  | `showIcon` | Switch |  | true | false |
|  | `height` | Number | 250 to 1200, step 10 | 270 | 280 |
|  | `width` | Number | 200 to 1200, step 10 | 320 | 330 |
| `Neo.tree.List` | `disableSelection` | Switch |  | false | true |
|  | `draggable` | Switch |  | true | false |
|  | `height` | Number | 200 to 1200, step 5 | 350 | 355 |
|  | `width` | Number | 200 to 1200, step 5 | 320 | 325 |
