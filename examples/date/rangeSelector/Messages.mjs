/**
 * @summary App-owned booking copy. The Arabic catalog also translates the Engine range selector's own keys.
 * The plural selector receives the numeric night count; its displayed number follows the active locale.
 */
export default {
    en: {
        'stay.title'       : 'Choose your stay',
        'stay.instructions': 'Pick a check-in and checkout date. Use the arrow keys to move and Enter to select.',
        'stay.language'    : 'Language',
        'stay.oneMonth'    : 'One month',
        'stay.twoMonths'   : 'Two months',
        'stay.rtl'         : 'Right to left',
        'stay.clear'       : 'Clear dates',
        'stay.confirm'     : 'Confirm sample stay',
        'stay.empty'       : 'Choose a check-in date.',
        'stay.draft'       : 'Check-in {date}. Choose checkout.',
        'stay.chooseLater' : 'Choose a checkout date after check-in.',
        'stay.range'       : '{start} to {end} · {nights}',
        'stay.confirmed'   : 'Sample stay confirmed for {nights}. {start} to {end}.',
        'stay.nights'      : {one: '{number} night', other: '{number} nights'}
    },
    ar: {
        'stay.title'       : 'اختر تواريخ إقامتك',
        'stay.instructions': 'اختر تاريخ الوصول وتاريخ المغادرة. استخدم مفاتيح الأسهم للتنقل ومفتاح الإدخال للاختيار.',
        'stay.language'    : 'اللغة',
        'stay.oneMonth'    : 'شهر واحد',
        'stay.twoMonths'   : 'شهران',
        'stay.rtl'         : 'من اليمين إلى اليسار',
        'stay.clear'       : 'مسح التواريخ',
        'stay.confirm'     : 'تأكيد الإقامة التجريبية',
        'stay.empty'       : 'اختر تاريخ الوصول.',
        'stay.draft'       : 'تاريخ الوصول: {date}. اختر تاريخ المغادرة.',
        'stay.chooseLater' : 'اختر تاريخ مغادرة بعد تاريخ الوصول.',
        'stay.range'       : 'من {start} إلى {end} · {nights}',
        'stay.confirmed'   : 'تم تأكيد الإقامة التجريبية من {start} إلى {end}. المدة: {nights}.',
        'stay.nights'      : {
            zero : 'صفر ليالٍ',
            one  : 'ليلة واحدة',
            two  : 'ليلتان',
            few  : '{number} ليالٍ',
            many : '{number} ليلة',
            other: '{number} ليلة'
        },
        'neo.date.rangeSelector.label'   : 'الفترة الزمنية',
        'neo.date.rangeSelector.previous': 'الشهر السابق',
        'neo.date.rangeSelector.next'    : 'الشهر التالي',
        'neo.date.rangeDay.anchor'       : '{date}، بداية الفترة، اختر تاريخ النهاية',
        'neo.date.rangeDay.start'        : '{date}، بداية الفترة',
        'neo.date.rangeDay.end'          : '{date}، نهاية الفترة',
        'neo.date.rangeDay.single'       : '{date}، بداية الفترة ونهايتها'
    }
};
