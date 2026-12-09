// =========================================================================
// Bilingual Localization Engine (English Default + Full Arabic عربي Support)
// =========================================================================
let LANG = 'en';
try {
  const saved = localStorage.getItem('tw_lang');
  if (saved === 'ar' || saved === 'en') LANG = saved;
} catch (e) {}
if (typeof HASH !== 'undefined' && (HASH.lang === 'ar' || HASH.lang === 'en')) LANG = HASH.lang;

function isAr() { return LANG === 'ar'; }

function setLang(l) {
  LANG = l === 'ar' ? 'ar' : 'en';
  try { localStorage.setItem('tw_lang', LANG); } catch (e) {}
  if (document.documentElement) document.documentElement.lang = LANG;
}

const STR_AR = {
  // Title & Modes
  'TIBERIUM WATCH': 'تايبيريوم ووتش',
  'GDI · NOD · SCRIN  |  1v1 · 1v1v1 · 2v2 · P2P': 'GDI · نود · سكرين  |  1×1 · ثلاثية · 2×2 · مباشر',
  'GDI · NOD · SCRIN  |  1v1 · 2v2 · DIRECT P2P': 'GDI · نود · سكرين  |  1 ضد 1 · 2 ضد 2 · لعب مباشر',
  'SPECTATE': 'مشاهدة',
  'SHOW MENU': 'إظهار القائمة',
  'HD PBR': 'دقة HD',
  'RETRO': 'كلاسيك',
  'GDI': 'GDI',
  'NOD': 'نود',
  'SCRIN': 'سكرين',
  'Rail · Ion': 'رايلجن · أيون',
  'Stealth · Nuke': 'تخفّي · نووي',
  'Tripod · Rift': 'ترايبود · صدع',
  'YELLOW': 'صفراء',
  'BLUE': 'زرقاء',
  'RED': 'حمراء',
  'INDUS': 'صناعية',
  'CANYON': 'أخدود',
  'Dustbowl': 'الغبار',
  'Small Town': 'البلدة',
  'Town': 'البلدة',
  'Rampage': 'الحمراء',
  'Pipeline': 'الأنابيب',
  'Badlands': 'بارستو',
  'EPIC CLASH': 'معركة شاملة',
  'Full Tech · Superweapons': 'تقنية كاملة · أسلحة خارقة',
  'CLASSIC 1v1': 'كلاسيكي 1 ضد 1',
  'Build Base · Fog of War': 'بناء قاعدة · ضباب الحرب',
  '1v1v1 FFA': 'ثلاثية 1×1×1',
  '1v1v1': 'ثلاثية',
  '2v2 ALLIED SKIRMISH': 'معركة حلفاء 2 ضد 2',
  'VS BROTHER · P2P': 'ضد أخوك · مباشر',
  'VS BROTHER': 'ضد أخوك',
  'PLAY TUTORIAL': 'تدريب تفاعلي للمبتدئين',
  'Learn Controls · Build Base · Command Army': 'تعلّم التحكم · ابنِ قاعدتك · قُد جيشك خطوة بخطوة',
  'CAMPAIGN (3)': 'الحملة (3 مهام)',
  '3 Story Missions · GDI vs Nod & Scrin': '3 مهام قصصية · ضد نود والسكرين',
  'CAMPAIGN': 'الحملة',
  'TARGET': 'الهدف',
  'Auto-Parallel Factories · Tech Upgrades · Garrisons · Support Powers': 'مصانع متوازية · تطويرات تقنية · تحصين المباني · قدرات القيادة',
  'LIVE AI SKIRMISH · PINCH/TWIST OR Q/E TO ORBIT': 'معركة ذكاء اصطناعي مباشرة · Q/E لتدوير الكاميرا',

  // Top HUD & Utility
  'PWR': 'طاقة',
  'LOW': 'طاقة منخفضة',
  'SKIRMISH': 'إعدادات',
  'FOG:ON': 'ضباب:نعم',
  'FOG:OFF': 'ضباب:لا',
  'FOG': 'ضباب',
  'MAP': 'خريطة',
  'CAM': 'كاميرا',
  'PLAY': 'تشغيل',
  'MUTE': 'صامت',
  'SFX': 'صوت',
  'BUILD': 'بناء',
  'CLOSE': 'إغلاق',
  'MENU': 'قائمة',
  'EXIT CAM': 'خروج الكاميرا',
  'HD': 'HD',
  'RET': 'كلاسيك',

  // Sidebar & Tabs
  'GDI COMMAND': 'قيادة GDI',
  'NOD BROTHERHOOD': 'أخوية نود',
  'SCRIN OVERLORD': 'سيادة السكرين',
  'RADAR OFFLINE': 'الرادار متوقف',
  'LOW POWER': 'طاقة منخفضة!',
  'Build Power Plant': 'ابنِ محطة طاقة',
  'REPAIR': 'إصلاح',
  'SELL': 'بيع',
  'HQ': 'المقر',
  'BLDG': 'مباني',
  'DEF': 'دفاع',
  'INF': 'مشاة',
  'VEH': 'مدرعات',
  'UPG': 'تطوير',
  'PLACE': 'ضع المبنى',
  'RESEARCHED ✓': 'تم التطوير ✓',
  'FIRE ION CANNON!': 'أطلق مدفع الأيون!',
  'OPEN RIFT!': 'افتح الصدع الفضائي!',
  'LAUNCH NUKE!': 'أطلق النووي!',

  // Selection & Commands
  'ARMY': 'الجيش',
  'PING': 'تنبيه',
  'CHAT': 'دردشة',
  'SEND': 'إرسال',
  'BOX': 'تحديد',
  'BOX:ON': 'تحديد:نعم',
  'MOVE': 'تحرك',
  'ATK-MOVE': 'هجوم',
  'ATK-MV': 'هجوم',
  'STOP': 'توقف',
  'RETREAT': 'انسحاب',
  'REV': 'تراجع',
  'JUMP': 'قفز',
  'MIND CTRL': 'سيطرة',
  'RAGE': 'غضب',
  'BLINK': 'انتقال',
  'MAX 1': 'مكتمل',
  'RALLY': 'تجمع',
  'DEPLOY': 'نشر',
  'CANCEL': 'إلغاء',
  'PACK MCV': 'طي المقر',
  'PRIMARY': 'رئيسي',
  '★ PRIMARY': '★ رئيسي',
  '★ PRI': '★ رئيسي',
  'DEFENSE': 'دفاع',
  'TRAIN': 'تدريب',
  'HARVESTER': 'الحصّادة',
  'HARVEST': 'حصاد',
  'RETURN': 'عودة',
  'FIRE ION': 'إطلاق الأيون',
  'OPEN RIFT': 'فتح الصدع',
  'LAUNCH': 'إطلاق',
  'EVACUATE': 'إخلاء',
  'CONFIRM SELL': 'تأكيد البيع',
  'REPAIRING': 'جاري الإصلاح',
  'LOW PWR': 'طاقة منخفضة',
  'STEALTH': 'متخفّي',
  'CAPTURING': 'جاري السيطرة',
  'GARRISONABLE': 'قابل للتحصين',
  'URBAN BUILDING': 'مبنى مدني',
  'TACTICAL BUNKER': 'مخبأ تكتيكي',
  'EMPTY': 'فارغ',
  'SEND INFANTRY TO GARRISON': 'أرسل مشاة للتحصين',
  'ENEMY SPIKE': 'برج العدو',
  'SPIKE +$18/s': 'برج +$18/ث',
  'MINING': 'يحصد',
  'RETURNING': 'عائد',
  'UNLOADING': 'تفريغ',
  'SEEKING': 'يبحث',
  'MOVING': 'يتحرك',
  'HOLD': 'ثابت',
  'REVERSING': 'يتراجع',
  'ENGAGING': 'يشتبك',
  'CLOAKED': 'متخفّي',
  'READY': 'جاهز',
  'ACTIVE': 'نشط',

  // World Popups & Cinema Tag
  'CAPTURED!': 'تمت السيطرة!',
  'GARRISON CLEARED!': 'تم تطهير المبنى!',
  'FLANK!': 'التفاف!',
  'REPAIRED 100%!': 'إصلاح كامل!',
  'SPIKE CAPTURED!': 'السيطرة على البرج!',
  'SPIKE LOST!': 'فقدنا البرج!',
  'C4 DETONATED!': 'انفجار C4!',
  'MIND CONTROLLED!': 'سيطرة ذهنية!',
  'RAGE GENERATOR!': 'مولّد الغضب!',
  'PHASE BLINK!': 'انتقال فضائي!',
  '★★★ HEROIC!': '★★★ بطل!',
  '★★ ELITE!': '★★ نخبة!',
  '★ VETERAN!': '★ مخضرم!',
  'TIBERIUM WATCH · 100% EDITION': 'تايبيريوم ووتش · النسخة الكاملة',

  // Targeting Banners
  'MOVE · Tap destination on map': 'تحرك · اضغط الوجهة على الخريطة',
  'ATTACK-MOVE · Tap target or ground': 'هجوم · اضغط الهدف أو الأرض',
  'REVERSE MOVE · Back up facing enemy': 'تراجع تكتيكي · ارجع للخلف بدرعك الأمامي',
  'JUMPJETS · Tap landing zone': 'محركات القفز · اختر نقطة الهبوط',
  'MIND CONTROL · Tap an enemy unit': 'السيطرة الذهنية · اضغط على وحدة للعدو',
  'PHASE BLINK · Tap teleport destination': 'انتقال فضائي · اختر نقطة الانتقال الفوري',
  'PING · Tap map or radar to signal': 'تنبيه تكتيكي · اضغط الخريطة أو الرادار للإشارة',
  'RALLY POINT · Tap spawn destination': 'نقطة التجمع · اختر مكان تجمع الوحدات الجديدة',
  'REPAIR · Tap a friendly structure': 'إصلاح · اضغط على مبنى صديق لإصلاحه',
  'SELL · Tap a friendly structure': 'بيع · اضغط على مبنى صديق لبيعه',

  // Quick Battle Chat & Taunts
  'Attack now!': 'اهجم الآن!',
  'Need backup!': 'أحتاج دعماً!',
  'Defend base!': 'دافع عن القاعدة!',
  'On my way!': 'أنا في الطريق!',
  'Watch out — Epic!': 'احذر — وحدة عملاقة!',
  'GG! Well played!': 'مباراة رائعة! أحسنت!',
  '[YOU]': '[أنت]',
  '[ALLY]': '[حليف]',
  '[FOE]': '[خصم]',
  'PING!': 'تنبيه!',

  // Skirmish Setup & Debrief
  'SKIRMISH COMMAND SETUP': 'إعدادات المعركة',
  'MODE · PRESET · FOG OF WAR': 'النمط · البداية · ضباب الحرب',
  '2v2 ALLY': '2 ضد 2 حلفاء',
  '1v1 DUEL': '1 ضد 1 فردي',
  'EPIC TECH': 'تقنية كاملة',
  'CLASSIC': 'كلاسيكي',
  'FOG: ON': 'الضباب: مفعل',
  'FOG: OFF': 'الضباب: معطل',
  'FACTION': 'الفصيل',
  'MAP LAYOUT': 'خريطة المعركة',
  'DIFFICULTY & AI PERSONALITY': 'الصعوبة وأسلوب الذكاء الاصطناعي',
  'EASY': 'سهل',
  'NORMAL': 'متوسط',
  'HARD': 'صعب',
  'BALANCED': 'متوازن',
  'RUSHER': 'هجوم سريع',
  'TURTLE': 'دفاعي',
  'STEAM': 'زحف ثقيل',
  'GUERRILLA': 'حرب عصابات',
  'LAUNCH SKIRMISH': 'ابدأ المعركة',
  'VS BROTHER (P2P)': 'لعب مباشر مع أخوك',
  'TITLE': 'الرئيسية',
  'SECTOR SECURED · VICTORY': 'تم تأمين القطاع · انتصار!',
  'BASE LOST · DEFEAT': 'سقطت القاعدة · هزيمة',
  'DESTROYED': 'وحدات مدمرة',
  'HARVESTED': 'تايبيريوم محصود',
  'PEAK ARMY': 'أقصى جيش',
  'UPGRADES': 'تطويرات',
  'ARMY STRENGTH TIMELINE (YOU vs ENEMY)': 'تطور قوة الجيش (أنت ضد العدو)',
  'NEXT SECTOR': 'القطاع التالي',
  'NEXT MISSION': 'المهمة التالية',
  'SKIRMISH SETUP': 'إعداد معركة',
  'TUTORIAL': 'التدريب',

  // Map Names
  'Tournament Dustbowl': 'وادي الغبار',
  'Small Town USA': 'البلدة الصغيرة',
  'Redzone Rampage': 'المنطقة الحمراء',
  'Pipeline Problems': 'مشكلة الأنابيب',
  'Barstow Badlands': 'براري بارستو',

  // Production & Economy status
  'NO $': 'لا رصيد',
  'INSUFFICIENT FUNDS · Waiting for Tiberium': 'لا يوجد رصيد كافٍ · بانتظار التايبيريوم',
  'Emergency Harvester deployed!': 'تم إرسال حصّادة طوارئ مجانية!',

  // Bottom hint
  'Right-click: Move/Attack · V: Reverse · J: Jumpjet · F: Fog · Q/E: Orbit': 'زر أيمن: تحرك/هجوم · V: تراجع · J: قفز · F: ضباب · Q/E: تدوير',
};

const BLDG_AR = {
  gdi: {
    cyard: 'مركز البناء', outpost: 'مركز توسّع', power: 'محطة طاقة', refinery: 'مصفاة تايبيريوم',
    barracks: 'ثكنة مشاة', factory: 'مصنع مدرعات', tech: 'مركز قيادة', turret1: 'برج رشاش',
    turret2: 'مدفع حارس', obelisk: 'مدفع صوتي', super: 'مدفع الأيون',
  },
  nod: {
    cyard: 'مركز البناء', outpost: 'مركز توسّع', power: 'محطة طاقة', refinery: 'مصفاة تايبيريوم',
    barracks: 'يد نود', factory: 'مصنع حرب', tech: 'مركز عمليات', turret1: 'برج رشاش',
    turret2: 'برج ليزر', obelisk: 'مسلة النور', super: 'معبد نود',
  },
  scrin: {
    cyard: 'منصة الدرون', outpost: 'بوابة توسّع', power: 'مفاعل طاقة', refinery: 'مستخلص',
    barracks: 'بوابة نقل', factory: 'كرة النقل', tech: 'مركز عصبي', turret1: 'برج طنين',
    turret2: 'برج فوتون', obelisk: 'عمود العاصفة', super: 'مولد الصدع',
  },
};

const UNIT_AR = {
  gdi_harv: 'حصّادة GDI', gdi_rifle: 'فرقة مشاة', gdi_missile: 'فرقة صواريخ', gdi_zone: 'جنود الزون',
  gdi_commando: 'كوماندو GDI', gdi_eng: 'مهندس', gdi_pitbull: 'مدرعة بيتبول', gdi_predator: 'دبابة بريداتور', gdi_jugg: 'مدفعية جاغرنوت',
  gdi_mammoth: 'دبابة ماموث', gdi_orca: 'مروحية أوركا', gdi_surveyor: 'عربة مسح', gdi_marv: 'عملاق مارف', gdi_mcv: 'مقر متنقل MCV',
  nod_harv: 'حصّادة نود', nod_militant: 'مسلحو نود', nod_rocket: 'صواريخ نود', nod_blackhand: 'اليد السوداء',
  nod_commando: 'كوماندو نود', nod_eng: 'مخرّب نود', nod_bike: 'دراجة هجومية', nod_scorpion: 'دبابة العقرب', nod_stealth: 'دبابة التخفي',
  nod_flame: 'دبابة اللهب', nod_avatar: 'عملاق أفاتار', nod_venom: 'طائرة فينوم', nod_emissary: 'عربة توسّع', nod_redeemer: 'عملاق ريديمر', nod_mcv: 'مقر متنقل MCV',
  scrin_harv: 'حصّادة سكرين', scrin_buzzer: 'سرب طنان', scrin_disint: 'مفتّت سكرين', scrin_shock: 'جنود الصدمة',
  scrin_mastermind: 'العقل المدبّر', scrin_eng: 'مستوعب', scrin_seeker: 'دبابة باحث', scrin_devourer: 'دبابة ملتهم', scrin_tripod: 'عملاق ترايبود',
  scrin_stormrider: 'مقاتلة عاصفة', scrin_explorer: 'مستكشف', scrin_hexapod: 'عملاق هيكسابود', scrin_mcv: 'منصة متنقلة',
};

const UPG_AR = {
  gdi_railgun:   { name: 'مدافع الرايلجن', short: 'رايلجن', desc: '+35% ضرر وشعاع أزرق للـ بريداتور والماموث' },
  gdi_armor:     { name: 'درع مركّب', short: 'درع مركّب', desc: '+30% صحة للمشاة والبيتبول' },
  nod_laser:     { name: 'مكثّف الليزر', short: 'ليزر العقرب', desc: '+35% ضرر وشعاع ليزر للعقرب والفينوم' },
  nod_tibmiss:   { name: 'صواريخ تايبيريوم', short: 'صواريخ خضراء', desc: '+30% ضرر صواريخ وانفجار أخضر' },
  scrin_shield:  { name: 'دروع الطاقة', short: 'دروع طاقة', desc: '+35% صحة وشحن ذاتي للترايبود والملتهم' },
  scrin_plasma:  { name: 'أقراص البلازما', short: 'أقراص بلازما', desc: '+35% ضرر بلازما للباحث والمقاتلات' },
};

const POW_AR = {
  gdi_scan:     { name: 'مسح راداري', short: 'رادار' },
  gdi_droppods: { name: 'إنزال زون', short: 'إنزال' },
  nod_cloak:    { name: 'حقل التخفي', short: 'تخفي' },
  nod_catalyst: { name: 'صاروخ كاتاليست', short: 'كاتاليست' },
  scrin_storm:  { name: 'عاصفة أيونية', short: 'عاصفة' },
  scrin_phase:  { name: 'حقل الطور', short: 'طور' },
};

const ALERT_AR = {
  'Harvester mining Tiberium': 'الحصّادة تحصد التايبيريوم',
  'Returning to Refinery': 'العائد إلى المصفاة لتفريغ التايبيريوم',
  'No active Refinery available': 'لا توجد مصفاة تايبيريوم نشطة',
  'Units reversing back to base': 'الوحدات تتراجع نحو القاعدة',
  'Cannot deploy here · Needs flat base ground': 'لا يمكن البناء هنا · يلزم أرض مسطحة قرب القاعدة',
  'Cannot deploy here — move to clear flat ground': 'لا يمكن النشر هنا · تحرك إلى أرض مسطحة',
  'Tap valid flat ground near your base first': 'اضغط أرضاً مسطحة صالحة قرب قاعدتك أولاً',
  'Repair paused': 'تم إيقاف الإصلاح مؤقتاً',
  'Rally point set': 'تم تحديد نقطة التجمع',
  'No combat units · Train from Barracks or War Factory': 'لا توجد وحدات قتالية · درّب من الثكنة أو المصنع',
  'Train a Harvester in War Factory': 'درّب حصّادة من مصنع المدرعات',
  'Build a War Factory first': 'ابنِ مصنع المدرعات أولاً',
  'LOW POWER · Build Power Plant': 'طاقة منخفضة! ابنِ محطة طاقة',
  'MCV packed — relocate & DEPLOY': 'تم طي المقر المتنقل — انقله ثم اضغط نشر',
  'Infantry moving to garrison': 'المشاة يتجهون لتحصين المبنى',
  'Garrison evacuated': 'تم إخلاء المبنى المحصّن',
  'Zone Troopers jumpjetting!': 'جنود الزون يقفزون بالمحركات النفاثة!',
  'Commando jumpjetting!': 'الكوماندو يقفز بالمحركات النفاثة!',
  'Tap a non-epic enemy unit to mind-control': 'اضغط على وحدة عادية للعدو للسيطرة عليها',
  'Hero & Epic units resist Mind Control!': 'الوحدات البطولية والعمالقة تقاوم السيطرة الذهنية!',
  'Move Mastermind closer to mind-control': 'اقترب بالعقل المدبّر أكثر لتفعيل السيطرة الذهنية',
  'Cannot blink onto blocked terrain': 'لا يمكن الانتقال الفوري إلى تضاريس مغلقة',
  'Hexapod Phase Blink complete!': 'اكتمل الانتقال الفضائي لعملاق هيكسابود!',
  'Radar Scan active · Stealth revealed': 'المسح الراداري نشط · تم كشف الوحدات المتخفية',
  'Zone Trooper Drop Pods deployed!': 'تم إنزال كبسولات جنود الزون!',
  'Catalyst Missile detonated!': 'انفجر صاروخ الكاتاليست!',
  'Ion Storm unleashed!': 'انطلقت العاصفة الأيونية!',
  'Base under attack!': 'القاعدة تتعرض للهجوم!',
  'Units under attack!': 'وحداتنا تتعرض للهجوم!',
  'ION CANNON ACTIVATED!': 'تم تفعيل مدفع الأيون!',
  'RIFT GENERATOR OPENED!': 'تم فتح مولد الصدع الفضائي!',
  'NUCLEAR MISSILE LAUNCHED!': 'تم إطلاق الصاروخ النووي!',
  'ION CANNON READY!': 'مدفع الأيون جاهز للإطلاق!',
  'RIFT GENERATOR READY!': 'مولد الصدع جاهز للإطلاق!',
  'NUCLEAR MISSILE READY!': 'الصاروخ النووي جاهز للإطلاق!',
  'Tiberium Spike captured · +$18/s': 'تمت السيطرة على برج التايبيريوم · +$18/ث',
  'Enemy captured a Tiberium Spike!': 'سيطر العدو على برج تايبيريوم!',
  'P2P Link Lost · Switching to local control': 'انقطع الاتصال المباشر · العودة للتحكم المحلي',
  'BROTHER CONNECTED · 1v1 MATCH LIVE!': 'تم الاتصال بأخوك · معركة 1 ضد 1 بدأت!',
  'BROTHER CONNECTED · 2v2 CO-OP LIVE!': 'تم الاتصال بأخوك · معركة حلفاء 2 ضد 2 بدأت!',
  'CONNECTED TO HOST · 1v1 BATTLE!': 'تم الاتصال بالمضيف · المعركة بدأت!',
  'CONNECTED TO HOST · 2v2 CO-OP!': 'تم الاتصال بالمضيف · اللعب التعاوني بدأ!',
  'Fog of War: ON': 'ضباب الحرب: مفعل',
  'Fog of War: OFF': 'ضباب الحرب: معطل',
  'Tactical Ping!': 'تنبيه تكتيكي على الخريطة!',
  'Ally Ping!': 'إشارة تكتيكية من حليفك!',
  'Enemy Signal!': 'إشارة معادية!',
  'Nod Wave 1/3 incoming across the bridge!': 'الموجة الأولى (1/3) من نود تعبر الجسر!',
  'Nod Wave 2/3 · Armor & Flame Tanks!': 'الموجة الثانية (2/3) · مدرعات ودبابات لهب!',
  'Nod Final Wave 3/3 · Avatar Mech detected!': 'الموجة الأخيرة (3/3) · رصد عملاق أفاتار!',
  'GDI Mammoth Reinforcements arrived!': 'وصلت تعزيزات دبابات الماموث!',
};

let _enToArMap = null;
function tEnNameToAr(name) {
  if (!name) return name;
  if (!_enToArMap) {
    _enToArMap = Object.create(null);
    if (typeof BDEF !== 'undefined') {
      for (const k in BDEF) {
        for (const f of ['gdi', 'nod', 'scrin']) {
          if (BDEF[k][f] && BLDG_AR[f] && BLDG_AR[f][k]) {
            _enToArMap[BDEF[k][f].name.toLowerCase()] = BLDG_AR[f][k];
          }
        }
      }
    }
    if (typeof UDEF !== 'undefined') {
      for (const k in UDEF) {
        if (UNIT_AR[k]) _enToArMap[UDEF[k].name.toLowerCase()] = UNIT_AR[k];
      }
    }
    if (typeof UPGDEF !== 'undefined') {
      for (const k in UPGDEF) {
        if (UPG_AR[k]) _enToArMap[UPGDEF[k].name.toLowerCase()] = UPG_AR[k].name;
      }
    }
    if (typeof POWDEF !== 'undefined') {
      for (const k in POWDEF) {
        if (POW_AR[k]) _enToArMap[POWDEF[k].name.toLowerCase()] = POW_AR[k].name;
      }
    }
  }
  const hit = _enToArMap[String(name).toLowerCase()];
  if (hit) return hit;
  return STR_AR[name] || name;
}

function tAlert(msg) {
  if (!isAr() || !msg) return msg;
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  if (ALERT_AR[msg]) return ALERT_AR[msg];
  let m;
  if ((m = msg.match(/^(.+?) EPIC UNIT ONLINE!$/))) return 'العملاق ' + tEnNameToAr(m[1]) + ' دخل المعركة!';
  if ((m = msg.match(/^(.+?) deployed!$/))) return 'تم نشر البطل ' + tEnNameToAr(m[1]) + '!';
  if ((m = msg.match(/^Commando C4 destroyed (.+?)!$/))) return 'دمّر الكوماندو ' + tEnNameToAr(m[1]) + ' بمتفجرات C4!';
  if ((m = msg.match(/^Enemy (.+?) mind-controlled!$/))) return 'تمت السيطرة الذهنية على ' + tEnNameToAr(m[1]) + ' للعدو!';
  if ((m = msg.match(/^Enemy mind-controlled our (.+?)!$/))) return 'سيطر العدو ذهنياً على ' + tEnNameToAr(m[1]) + '!';
  if ((m = msg.match(/^Rage Generator unleashed \((\d+) enemies berserk\)!$/))) return 'تم تفعيل مولّد الغضب (' + m[1] + ' أعداء في حالة هياج)!';
  if ((m = msg.match(/^(.+?) ready — place in base$/))) return 'اكتمل بناء ' + tEnNameToAr(m[1]) + ' — ضعه في القاعدة';
  if ((m = msg.match(/^(.+?) ready$/))) return 'تم تدريب ' + tEnNameToAr(m[1]) + '!';
  if ((m = msg.match(/^(.+?) deployed · Build radius expanded!$/))) return 'تم نشر ' + tEnNameToAr(m[1]) + ' · توسّع نطاق البناء!';
  if ((m = msg.match(/^(.+?) deployed$/))) return 'تم بناء ' + tEnNameToAr(m[1]);
  if ((m = msg.match(/^(.+?) lost!$/))) return 'تم تدمير ' + tEnNameToAr(m[1]) + '!';
  if ((m = msg.match(/^(.+?) set as PRIMARY$/))) return 'تم تعيين ' + tEnNameToAr(m[1]) + ' كمبنى رئيسي';
  if ((m = msg.match(/^(.+?) is at full health$/))) return tEnNameToAr(m[1]) + ' بصحة كاملة بالفعل';
  if ((m = msg.match(/^Repairing (.+)$/))) return 'جاري إصلاح ' + tEnNameToAr(m[1]);
  if ((m = msg.match(/^Sold \+(\d+) cr$/))) return 'تم البيع +$' + m[1];
  if ((m = msg.match(/^Captured enemy (.+?)!$/))) return 'تمت السيطرة على ' + tEnNameToAr(m[1]) + ' للعدو!';
  if ((m = msg.match(/^Enemy captured our (.+?)!$/))) return 'سيطر العدو على ' + tEnNameToAr(m[1]) + '!';
  if ((m = msg.match(/^Researching (.+?)\.\.\.$/))) return 'جاري تطوير ' + tEnNameToAr(m[1]) + '...';
  if ((m = msg.match(/^UPGRADE COMPLETE · (.+)$/))) return 'اكتمل التطوير · ' + tEnNameToAr(m[1]);
  if ((m = msg.match(/^Cloaking Field engaged \((\d+) units\)$/))) return 'تم تفعيل حقل التخفي (' + m[1] + ' وحدات)';
  if ((m = msg.match(/^Phase Field active \((\d+) units shielded\)$/))) return 'حقل الطور نشط (' + m[1] + ' وحدات محمية)';
  if ((m = msg.match(/^Structure garrisoned \((\d+)\/2\)$/))) return 'تم تحصين المبنى (' + m[1] + '/2)';
  if ((m = msg.match(/^Group (\d+) assigned$/))) return 'تم حفظ المجموعة ' + m[1];
  if ((m = msg.match(/^(GDI|NOD|SCRIN) ELIMINATED!$/))) return 'تم القضاء على ' + T(m[1]) + '!';
  if ((m = msg.match(/^(.+?) \(1v1v1 FFA\) · EPIC CLASH ONLINE$/))) return tMapName(m[1]) + ' (ثلاثية) · المعركة الشاملة بدأت!';
  if ((m = msg.match(/^(.+?) · EPIC CLASH ONLINE$/))) return tMapName(m[1]) + ' · المعركة الشاملة بدأت!';
  if ((m = msg.match(/^(.+?) \(1v1v1 FFA\) · Battle Control Online$/))) return tMapName(m[1]) + ' (معركة ثلاثية) · التحكم بالمعركة جاهز';
  if ((m = msg.match(/^(.+?) \(2v2\) · Battle Control Online$/))) return tMapName(m[1]) + ' (2 ضد 2) · التحكم بالمعركة جاهز';
  if ((m = msg.match(/^(.+?) · Battle Control Online$/))) return tMapName(m[1]) + ' · التحكم بالمعركة جاهز';
  if ((m = msg.match(/^Custom 3D model loaded: (.+)$/))) return 'تم تحميل مجسم 3D مخصص: ' + m[1];
  return STR_AR[msg] || msg;
}

function T(s) {
  if (!isAr()) return s;
  return STR_AR[s] !== undefined ? STR_AR[s] : s;
}

function tBldgName(type, fac) {
  if (isAr() && BLDG_AR[fac] && BLDG_AR[fac][type]) return BLDG_AR[fac][type];
  const d = BDEF[type];
  return d ? (d[fac] || d.gdi).name : type;
}

function tUnitName(id) {
  if (isAr() && UNIT_AR[id]) return UNIT_AR[id];
  return UDEF[id] ? UDEF[id].name : id;
}

function tUpgShort(id) {
  if (isAr() && UPG_AR[id]) return UPG_AR[id].short;
  return UPGDEF[id] ? UPGDEF[id].short : id;
}

function tUpgDesc(id) {
  if (isAr() && UPG_AR[id]) return UPG_AR[id].desc;
  return UPGDEF[id] ? UPGDEF[id].desc : '';
}

function tPowShort(id) {
  if (isAr() && POW_AR[id]) return POW_AR[id].short;
  return POWDEF[id] ? POWDEF[id].short : id;
}

function tPowName(id) {
  if (isAr() && POW_AR[id]) return POW_AR[id].name;
  return POWDEF[id] ? POWDEF[id].name : id;
}

function tMapName(name) {
  return isAr() ? (STR_AR[name] || name) : name;
}
