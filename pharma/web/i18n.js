/* Language layer.
   - LANGS: the languages we offer, with their direction.
   - STRINGS: keyed strings for chrome that has no English twin.
   - AR_EN: an Arabic string -> English string map used by applyLanguage() to
     translate the many labels that are written inline in the markup.
   A language is only offered in Settings when missing(lang) is empty. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.I18N = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var LANGS = [
    { code: 'ar', name: 'العربية', dir: 'rtl' },
    { code: 'en', name: 'English', dir: 'ltr' },
    { code: 'fr', name: 'Français', dir: 'ltr' },
    { code: 'de', name: 'Deutsch', dir: 'ltr' },
    { code: 'es', name: 'Español', dir: 'ltr' },
    { code: 'it', name: 'Italiano', dir: 'ltr' },
    { code: 'pt', name: 'Português', dir: 'ltr' }
  ];

  var AR_EN = {
    /* tabs + top bar */
    'الرئيسية': 'Home', 'الدعوات': 'Invitations', 'الدعوات القادمة': 'Upcoming',
    'الشركات': 'Companies', 'المنتجات': 'Products', 'لوحة التحكم': 'Dashboard',
    'دعوات شركات الأدوية': 'Pharma Invitations', 'بحث': 'Search',
    'تسجيل دعوة': 'New invitation', 'تسجيل دعوة جديدة': 'New invitation',
    /* home */
    'قائمة مراجعة الشهر': 'Monthly review', 'منتجات مثبتة من كل الشركات': 'Pinned products across companies',
    'مفيش منتجات مثبتة للشهر ده': 'No products pinned for this month',
    'روح تاب «المنتجات» ودوس «ثبّت» جنب أي منتج': 'Open Products and tap Pin next to any product',
    'افتح المنتجات': 'Open Products', 'إزالة': 'Remove',
    'قائمة تذكير للمراجعة فقط، منفصلة عن الدعوات وتكاليفها. قرار وصف الدوا بيفضل حسب حالة المريض.':
      'A reminder list only, separate from invitations and their cost. Prescribing stays a clinical decision.',
    'أحدث الدعوات': 'Recent invitations', 'الكل': 'All',
    'لسه مفيش دعوات مسجّلة': 'No invitations yet', 'ابدأ بتسجيل أول دعوة': 'Start by recording your first invitation',
    'أقرب دعوة قادمة': 'Next invitation', 'بدون تفاصيل': 'No details',
    /* invitations list */
    'ابحث بالشركة أو المنتج': 'Search by company or product',
    'كل الدعوات: ': 'All invitations: ', ' دعوة مطابقة': ' matching invitations',
    'مفيش دعوات مطابقة للبحث': 'No invitations match your search',
    'لسه مفيش دعوات': 'No invitations yet',
    'جرّب اسم شركة أو منتج تاني': 'Try another company or product name',
    'اضغط + لتسجيل أول دعوة': 'Tap + to record your first invitation',
    'تمت': 'Fulfilled', 'وفّت بوعدها': 'Delivered', 'لسه مستنية': 'Pending',
    'ماجتش / خذلتني': 'Missed', 'فات موعده': 'Past due', 'قادمة': 'Upcoming',
    'سجّلها كدعوة كاملة': 'Turn into a full invitation', 'رجّعها للقادمة': 'Send back to Upcoming',
    /* invitation detail */
    'مش لاقي الدعوة دي': 'Invitation not found', 'يمكن اتحذفت': 'It may have been deleted',
    'كل الدعوات': 'All invitations', 'اسم الشركة': 'Company', 'المنتج الرئيسي': 'Main product',
    'المنتجات الأخرى': 'Other products', 'المنتج المطلوب ترويجه': 'Product to promote',
    'المنتج الأشهر': 'Best-known product', 'اسم المندوب الطبي': 'Medical rep',
    'تاريخ الدعوة': 'Invitation date', 'مكان الدعوة': 'Location',
    'التكلفة المتوقعة': 'Expected cost', 'رضاك عن الدعوة': 'Your rating',
    'ملاحظاتك': 'Your notes', 'تعديل الدعوة': 'Edit invitation', 'رجوع': 'Back',
    '+ دعوة لنفس الشركة': '+ Another for this company', 'حذف الدعوة': 'Delete invitation',
    'تعديل': 'Edit', 'حذف': 'Delete', 'حفظ': 'Save', 'إلغاء': 'Cancel', 'تمام': 'OK',
    'بدون تقييم': 'No rating', 'رضاك': 'Rating', 'بدون شركة': 'No company',
    /* form */
    'دعوة جديدة': 'New invitation', 'اختياري': 'optional',
    'مثال: شركة النيل للأدوية': 'e.g. Nile Pharma',
    'مش لازم — تقدر تسجّل بالمنتج وتضيف اسم الشركة بعدين':
      'Not required - save with a product and add the company later',
    'المندوبين الطبيين': 'Medical representatives', '+ أضف مندوب تاني': '+ Add another rep',
    'لحد تلاتة — كل واحد باسمه ورقم تليفونه': 'Up to three, each with a name and phone number',
    'اسم المندوب ': 'Rep name ', 'منتج، منتج': 'product, product',
    'افصل بين المنتجات بفاصلة': 'Separate products with a comma',
    'المنتجات المطلوب ترويجها': 'Products to promote', '+ أضف منتج تاني': '+ Add another product',
    'منتج أو اتنين أو تلاتة — كل واحد في خانة': 'One, two or three products - one per row',
    'المنتج الأشهر للشركة': 'Best-known product',
    'المنتج المشهور بتاع الشركة': "The company's best-known product",
    'اسم المنتج ': 'Product name ', 'اكتب اسم الشركة أو اسم منتج واحد على الأقل':
      'Enter a company name or at least one product',
    'يوم/شهر/سنة — مثال 25/12/2026': 'day/month/year - e.g. 25/12/2026',
    'اكتب التاريخ بصيغة يوم/شهر/سنة': 'Enter the date as day/month/year',
    'مثال: فندق في القاهرة': 'e.g. a hotel in Cairo', 'بالجنيه المصري': 'In Egyptian pounds',
    'أي تفاصيل تحب تفتكرها': 'Anything you want to remember',
    /* companies */
    'لسه مفيش شركات': 'No companies yet', 'أول ما تسجّل دعوة، الشركة تظهر هنا':
      'A company appears here as soon as you record an invitation',
    'بدون منتجات مسجّلة': 'No products recorded', ' شركة': ' companies',
    'لسه مفيش دعوات مسجّلة للشركة دي': 'No invitations recorded for this company yet',
    'التاريخ': 'Date', 'المكان': 'Place', 'التكلفة': 'Cost', 'المندوب': 'Rep',
    'ترويج': 'Promote', 'التقييم': 'Rating',
    'الرعاية': 'Sponsorship',
    'فلوس وحاجات بتاخدها من الشركة، محسوبة لوحدها ومنفصلة تمامًا عن تكلفة الدعوات.':
      'Money and items you receive from the company, counted separately from invitation cost.',
    'فلوس': 'Cash', 'قيمة حاجات': 'Item value', 'إجمالي الرعاية': 'Sponsorship total',
    'مفيش فلوس مسجّلة': 'No cash recorded', '+ فلوس من الشركة': '+ Cash from this company',
    'مفيش حاجات مسجّلة للعيادة': 'No clinic items recorded', '+ حاجة للعيادة': '+ Clinic item',
    'ثبّت في قائمة الشهر': 'Pin to this month', 'ضيف منتجات للشركة من دعوة أو من تعديل بيانات الشركة':
      'Add products from an invitation or by editing the company',
    'كل الشركات': 'All companies', 'المنتج الرئيسي: ': 'Main product: ',
    'المنتج الرئيسي غير محدد': 'Main product not set', 'إجمالي': 'Total', 'متوسط': 'Average',
    'تعديل بيانات الشركة': 'Edit company details', 'منتجات الشركة': 'Company products',
    'التثبيت بيدخل المنتج في قائمة مراجعة الشهر اللي تختاره في الصفحة الرئيسية.':
      'Pinning puts the product into the monthly review list you choose on Home.',
    'دعوات الشركة': 'Company invitations', 'مفيش دعوات لهذه الشركة': 'No invitations for this company',
    /* products */
    'ابحث باسم المنتج أو الشركة': 'Search by product or company',
    'كل المنتجات: ': 'All products: ', ' منتج مطابق': ' matching products',
    'دوس «ثبّت» جنب المنتج عشان يظهر في قائمة مراجعة الشهر على الرئيسية':
      'Tap Pin next to a product to show it in the monthly review on Home',
    'مفيش منتجات لسه': 'No products yet',
    'المنتجات بتيجي من الدعوات اللي بتسجّلها ومن بيانات الشركات':
      'Products come from the invitations you record and from company details',
    'مثبّت ✓': 'Pinned ✓', 'ثبّت': 'Pin',
    /* upcoming */
    'لما تحط «وفّت بوعدها» الدعوة بتتنقل لوحدها لتاب الدعوات تحت «تمت».':
      'Marking Delivered moves the invitation to the Invitations tab under Fulfilled.',
    '+ دعوة قادمة جديدة': '+ New upcoming invitation',
    'مفيش دعوات قادمة مسجّلة': 'No upcoming invitations recorded',
    'سجّل الدعوة بتاريخها ومكانها والتغليف المتوقع، وبعدها علّم إذا وفّت بوعدها أو خذلتك':
      'Record its date, place and expected packaging, then mark it delivered or missed',
    'تعديل دعوة قادمة': 'Edit upcoming invitation', 'دعوة قادمة جديدة': 'New upcoming invitation',
    'اسم الشركة اللي عزمتك': 'The company that invited you',
    'التغليف المتوقع': 'Expected packaging', 'مثال: شنطة هدايا + بروشور': 'e.g. gift bag + brochure',
    'الحالة': 'Status', 'ملاحظات': 'Notes', 'بدون تغليف مسجّل': 'No packaging recorded',
    'القادمة': 'Upcoming',
    /* dashboard */
    'أبرز الأرقام': 'Highlights', 'أكثر الشركات دعوةً': 'Most invitations',
    'أعلى إجمالي تكلفة': 'Highest total cost', 'أغلى دعوة واحدة': 'Highest single invitation',
    'مفيش بيانات': 'No data', 'دعوة': 'invitation', 'دعوات': 'invitations',
    'إجمالي التكلفة': 'Estimated cost', 'عدد الدعوات حسب السنة': 'Invitations per year',
    'إجمالي التكلفة حسب السنة': 'Estimated cost per year',
    'إجمالي كل شركة لوحدها': 'Total per company',
    'كل شركة وعدد دعواتها وإجمالي تكلفتها لوحدها، منفصل عن إجمالي الكل فوق.':
      "Each company with its own invitation count and total, separate from the overall total above.",
    ' • إجمالي الشركة دي لوحدها': ' • this company alone',
    ' • الاسم من المنتج (مفيش اسم شركة)': ' • named after the product (no company)',
    'ترتيب الشركات حسب اللي خدته منها': 'Ranking by value received',
    'الأعلى أولًا: فلوس + قيمة حاجات + قيمة الرحلات. ده اللي جالك من الشركة، ومش نفس تكلفة الدعوات اللي فوق.':
      'Highest first: cash + item value + trip value. This is what came to you, not the invitation cost above.',
    'منتجات': 'Products', 'رحلات': 'Trips',
    'توزيع الدعوات حسب الأماكن': 'By location', 'مفيش أماكن مسجّلة': 'No places recorded',
    'سجل الدعوات حسب السنة والشهر': 'Year / month log', 'الشهر': 'Month',
    'مفيش سجل بعد': 'No log yet', 'شركات تانية': 'Other companies',
    'دوس على أي عمود تشوف كل شركات السنة دي بأرقامها.':
      'Tap any bar to see every company in that year with its numbers.',
    'كل شركة وعدد دعواتها وتكلفتها في السنة دي': 'Each company with its count and cost in that year',
    'مفيش دعوات في السنة دي': 'No invitations in that year', 'سنة ': 'Year ',
    /* search */
    'شركة، منتج، مكان، أو حاجة أخدتها': 'Company, product, place, or an item you received',
    'من تاريخ': 'From', 'لتاريخ': 'To',
    'التواريخ يوم/شهر/سنة، وتقدر تكتبها بأرقام عربية. سيب الخانات فاضية لكل التواريخ.':
      'Dates are day/month/year and can be typed in Arabic digits. Leave them empty for all dates.',
    ' رعاية • ': ' sponsorship • ', 'كل التواريخ': 'All dates', 'من ': 'from ', ' لـ ': ' to ',
    'البداية': 'the beginning', 'النهاية': 'today',
    'مفيش دعوات مطابقة': 'No matching invitations', 'مفيش رعاية مطابقة': 'No matching sponsorship',
    ' • فلوس': ' • cash', ' • حاجة': ' • item',
    /* settings + modals */
    'الحساب': 'Account', ' حساب على الجهاز': ' accounts on this device',
    'تبديل / إضافة': 'Switch / add', 'نسخة احتياطية يدوية': 'Manual backup',
    ' منتج مثبّت': ' pinned products', 'حفظ نسخة احتياطية': 'Save a backup',
    'تختار مكان الملف: Google Drive أو أي مكان على الموبايل.':
      'You choose where the file goes: Google Drive or anywhere on the phone.',
    'استعادة من نسخة احتياطية': 'Restore from a backup',
    'عن التطبيق': 'About', 'حساب Google': 'Google account', 'متصل': 'Connected',
    'نسخة احتياطية على Drive الآن': 'Back up to Drive now', 'استعادة من Drive': 'Restore from Drive',
    'تسجيل الخروج من Google': 'Sign out of Google', 'تسجيل الدخول بجوجل': 'Sign in with Google',
    'تدخل بحسابك، والتطبيق يحفظ نسخة احتياطية في الـDrive بتاعك انت. الصلاحية لملف النسخة بس.':
      'Sign in and the app saves a backup to your own Drive. The permission covers that backup file only.',
    'ثبّت في قائمة الشهر': 'Pin to the monthly list', 'السنة': 'Year',
    'تعديل الفلوس': 'Edit cash', 'فلوس من الشركة': 'Cash from the company',
    'المبلغ': 'Amount', 'بتتكرر إزاي': 'How often',
    'شهري': 'Monthly', 'نصف سنوي': 'Semi-annual', 'مرة واحدة': 'One time',
    'تعديل الحاجة': 'Edit item', 'حاجة للعيادة': 'Clinic item', 'اسم الحاجة': 'Item name',
    'يافطة، برنتر، تلفزيون…': 'sign, printer, TV…', 'النوع': 'Type', 'القيمة': 'Value',
    'يافطة': 'Sign', 'منتج': 'Product', 'برنتر': 'Printer', 'تليفزيون': 'TV',
    'أدوات كيميائية': 'Chemical supplies', 'أدوات جراحية': 'Surgical instruments',
    'أجهزة طبية': 'Medical equipment', 'غير ذلك': 'Other',
    'بيانات الشركة': 'Company details', 'تظهر في صفحة الشركة والبحث': 'Shown on the company page and in search',
    'ملاحظات عامة': 'General notes', 'افصل بينهم بفاصلة': 'Separate with a comma',
    'الحسابات على الجهاز': 'Accounts on this device',
    'كل حساب له دعواته وشركاته لوحده': 'Each account keeps its own invitations and companies',
    'إضافة حساب': 'Add account', 'إغلاق': 'Close', 'حساب جديد': 'New account',
    'بيانات الحساب الجديد على نفس الجهاز': 'A new account on this same device',
    'الاسم': 'Name', 'بريد Google': 'Gmail', 'بريدك على Google': 'Your Gmail address',
    'إضافة': 'Add', 'فتح': 'Open', 'استخدم': 'Use', 'اختار حساب Google': 'Choose a Google account',
    'النسخة الاحتياطية تتحفظ في Drive الحساب ده': "The backup is saved to this account's Drive",
    'ابدأ الآن': 'Get started', 'د. محمد عاصم': 'Dr. Mohamed Assem',
    'سجّل كل دعوة، قيّمها من ١ لـ١٠، وتابع التكاليف والشركات في مكان واحد.':
      'Record every invitation, rate it 1-10, and track costs and companies in one place.',
    'سجّل ببريد Google بتاعك': 'Sign in with your Google email',
    'التطبيق يفتح بعدها على دعواتك انت لوحدك.': 'The app then opens on your own invitations only.',
    'بياناتك على جهازك': 'Your data stays on your phone',
    'مفيش سيرفر بيقرأ دعواتك، والنسخة الاحتياطية انت اللي بتختار مكانها.':
      'No server reads your invitations, and you choose where the backup goes.',
    'نسخة احتياطية على Drive': 'Backup to Drive',
    'ملف واحد تقدر ترجّعه في أي وقت أو على أي جهاز.':
      'One file you can restore at any time, on any device.',
    '+ تسجيل دعوة جديدة': '+ New invitation',
    'أكثر الشركات دعوةً | Most invitations': 'Most invitations',
    'أعلى إجمالي تكلفة | Highest total cost': 'Highest total cost',
    'أغلى دعوة واحدة | Highest single invitation': 'Highest single invitation',
    'شركات تانية': 'Other companies',
    '+ تسجيل دعوة': '+ New invitation', 'تمت ✓': 'Fulfilled ✓', 'خذلتني': 'Missed', 'كل الشركات | All': 'All companies',
    'شركة': 'companies', 'كل التواريخ': 'all dates',
    'لغة التطبيق كلها، والعربي بيفضل من اليمين للشمال.': 'Applies to the whole app. Arabic stays right-to-left.',
    'اللغة': 'Language',
    'الإصدار 1.0 • بياناتك محفوظة على جهازك انت، ومفيش سيرفر بيقراها.':
      'Version 1.0 - your data is stored on your own device; no server reads it.',
    'قائمة مراجعة الشهر تذكير فقط، ومنفصلة عن الدعوات والتكاليف. قرار وصف الدوا بيفضل حسب حالة المريض.':
      'The monthly review list is a reminder only, separate from invitations and costs. Prescribing stays a clinical decision.',
    'النسخة بتتحفظ في ملف واحد اسمه ': 'The backup is saved in a single file named ',
    ' في الـDrive بتاعك، والتطبيق مش بيشوف أي ملف تاني.':
      " in your Drive; the app never sees any other file."
  };

  var AR_EN_PREFIX = {
    'كل الدعوات: ': 'All invitations: ', 'كل المنتجات: ': 'All products: ',
    'من تاريخ': 'From', 'لتاريخ': 'To', 'سنة ': 'Year ',
    'المنتج الرئيسي: ': 'Main product: ', 'أشهر منتج: ': 'Best-known: ',
    'ترويج: ': 'Promote: ', 'اسم المنتج ': 'Product name ', 'اسم المندوب ': 'Rep name ',
    'منتج مطلوب ترويجه ': 'Product to promote ', 'المندوب ': 'Rep ',
    'من دعوة قادمة — التغليف: ': 'From an upcoming invitation - packaging: ',
    'تم التثبيت في ': 'Pinned to ', 'أهلاً ': 'Welcome, ', 'تم حفظ النسخة: ': 'Backup saved: ',
    'تمت الاستعادة: ': 'Restored: ', 'مش قادر أحفظ النسخة: ': 'Could not save the backup: ',
    'مش قادر أقرا الملف: ': 'Could not read the file: ', 'تم تسجيل الدخول: ': 'Signed in: ',
    'فشل الحفظ على Drive (': 'Drive save failed (',
    'من ': 'from ', ' لـ ': ' to '
  };

  /* Last-resort word map for chrome text assembled in pieces. Applied only to
     interface text, never to dir="auto" user data. Longer phrases first. */
  var AR_WORDS = [
    ['تسجيل دعوة جديدة', 'New invitation'], ['تسجيل دعوة', 'New invitation'],
    ['أشهر منتج', 'Best-known product'], ['المنتج الأشهر', 'Best-known product'],
    ['دعوة جديدة', 'New invitation'], ['دعوة قادمة', 'upcoming invitation'],
    ['دعوات قادمة', 'upcoming invitations'], ['دعوة مطابقة', 'matching invitation'],
    ['دعوات مطابقة', 'matching invitations'], ['منتج مطابق', 'matching product'],
    ['منتجات مطابقة', 'matching products'], ['منتج مثبّت', 'pinned product'],
    ['منتجات مثبتة', 'pinned products'], ['حساب على الجهاز', 'account on this device'],
    ['إجمالي الشركة دي لوحدها', 'this company alone'],
    ['الاسم من المنتج', 'named after the product'], ['مفيش اسم شركة', 'no company'],
    ['دعوة', 'invitation'], ['دعوات', 'invitations'], ['شركة', 'company'],
    ['شركات', 'companies'], ['منتج', 'product'], ['منتجات', 'products'],
    ['رعاية', 'sponsorship'], ['مثبّت', 'pinned'], ['كل التواريخ', 'all dates'],
    [' ج.م', ' EGP'], ['في ', 'in '], ['الشركات', 'companies'], ['الشركة', 'company']
  ];

  var AR_MONTHS = {
    'يناير': 'January', 'فبراير': 'February', 'مارس': 'March', 'أبريل': 'April',
    'مايو': 'May', 'يونيو': 'June', 'يوليو': 'July', 'أغسطس': 'August',
    'سبتمبر': 'September', 'أكتوبر': 'October', 'نوفمبر': 'November', 'ديسمبر': 'December'
  };

  var AR_EN_SUFFIX = {
    ' رعاية': ' sponsorship', ' • كل التواريخ': ' • all dates',
    ' شركة': ' companies', ' دعوة مطابقة': ' matching invitations',
    ' منتج مطابق': ' matching products', ' دعوة': ' invitations', ' دعوات': ' invitations',
    ' منتج مثبّت': ' pinned products', ' حساب على الجهاز': ' accounts on this device',
    ' • إجمالي الشركة دي لوحدها': ' • this company alone',
    ' • الاسم من المنتج (مفيش اسم شركة)': ' • named after the product (no company)',
    ' دعوة قادمة كمان': ' more upcoming invitations'
  };

  var current = 'ar';

  function setLang(code) { current = LANGS.some(function (l) { return l.code === code; }) ? code : 'ar'; return current; }
  function lang() { return current; }
  function dirFor(code) {
    var found = LANGS.filter(function (l) { return l.code === (code || current); })[0];
    return found ? found.dir : 'rtl';
  }
  function translateAr(arText) {
    if (current === 'ar') return arText;
    var key = String(arText).trim();
    if (AR_EN[key] !== undefined) return AR_EN[key];
    return arText;
  }
  function t(key) { return translateAr(key); }
  function completeLanguages() {
    /* Scope cut to Arabic and English. The other codes stay in LANGS so more can
       be switched on later, but they are not offered. */
    return ['ar', 'en'];
  }
  function translateChrome(s) {
    if (current === 'ar' || !s || !/[\u0600-\u06FF]/.test(s)) return s;
    var key = String(s).trim();
    if (AR_EN[key] !== undefined) return String(s).replace(key, AR_EN[key]);
    if (/^و[0-9]/.test(key)) return String(s).replace('و', '');
    var out = String(s);
    var prefixes = Object.keys(AR_EN_PREFIX).sort(function (a, b) { return b.length - a.length; });
    var suffixes = Object.keys(AR_EN_SUFFIX).sort(function (a, b) { return b.length - a.length; });
    var months = Object.keys(AR_MONTHS);
    for (var pass = 0; pass < 5; pass++) {
      var before = out;
      for (var i = 0; i < prefixes.length; i++) {
        var k = prefixes[i];
        if (out.trim().indexOf(k) === 0) { out = out.replace(k, AR_EN_PREFIX[k]); break; }
      }
      for (var j = 0; j < suffixes.length; j++) {
        var sk = suffixes[j];
        if (out.trim().slice(-sk.length) === sk) { out = out.replace(sk, AR_EN_SUFFIX[sk]); break; }
      }
      for (var m = 0; m < months.length; m++) {
        if (out.indexOf(months[m]) >= 0) out = out.split(months[m]).join(AR_MONTHS[months[m]]);
      }
      for (var w = 0; w < AR_WORDS.length; w++) {
        if (out.indexOf(AR_WORDS[w][0]) >= 0) out = out.split(AR_WORDS[w][0]).join(AR_WORDS[w][1]);
      }
      if (out === before) break;
    }
    return out;
  }

  return {
    LANGS: LANGS, AR_EN: AR_EN, AR_EN_PREFIX: AR_EN_PREFIX, AR_EN_SUFFIX: AR_EN_SUFFIX,
    t: t, translateAr: translateAr, translateChrome: translateChrome,
    setLang: setLang, lang: lang, dirFor: dirFor, completeLanguages: completeLanguages
  };
});
