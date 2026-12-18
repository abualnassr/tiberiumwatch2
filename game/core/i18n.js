// ============================================================================
// TIBERIUM WATCH V2 — Bilingual English & Arabic (RTL) Localization
// ============================================================================

let currentLang = 'en';

const DICT = {
  en: {
    title: 'TIBERIUM WATCH 2',
    subtitle: 'NEXT-GEN TACTICAL COMMAND · C&C 3 RULESET',
    playSkirmish: 'LAUNCH SKIRMISH',
    quickEpic: 'EPIC CLASH (TIER 3)',
    faction: 'FACTION',
    battlefield: 'THEATER OF WAR',
    difficulty: 'AI COMMANDER',
    controls: 'CONTROLS',
    ctrlModern: 'Modern (Right-Click)',
    ctrlClassic: 'Classic C&C (Left-Click)',
    gdi: 'GDI',
    nod: 'Brotherhood of Nod',
    easy: 'Easy',
    normal: 'Medium',
    hard: 'Hard',
    brutal: 'Brutal',
    power: 'POWER',
    lowPower: 'LOW POWER',
    radarOffline: 'RADAR OFFLINE',
    buildRadar: 'Build Command Post / Ops Center',
    tabStructures: 'BLDG',
    tabDefenses: 'DEF',
    tabInfantry: 'INF',
    tabVehicles: 'VEH',
    tabAircraft: 'AIR',
    repair: 'REPAIR',
    sell: 'SELL',
    powerToggle: 'PWR',
    upgrades: 'UPGRADES',
    powers: 'SUPPORT POWERS',
    stanceAggressive: 'Aggressive',
    stanceGuard: 'Guard',
    stanceHold: 'Hold Ground',
    stanceHoldFire: 'Hold Fire',
    victory: 'VICTORY',
    defeat: 'MISSION FAILED',
    playAgain: 'PLAY AGAIN',
    mainMenu: 'MAIN MENU',
    archiveV1: 'Play Classic V1',
    evaOnline: 'Battlefield control established.',
    lowFunds: 'Insufficient funds.',
    silosNeeded: 'Silos needed.',
    constructionComplete: 'Construction complete.',
    unitReady: 'Unit ready.',
    baseUnderAttack: 'Base under attack!',
    harvUnderAttack: 'Harvester under attack!',
    huskRevived: 'Walker husk captured!',
    bridgeDestroyed: 'Bridge destroyed!',
    bridgeRepaired: 'Bridge repaired!',
    superReady: 'Superweapon ready!',
  },
  ar: {
    title: 'تايبيريوم ووتش',
    subtitle: 'الإصدار الثاني · القيادة التكتيكية الحديثة',
    playSkirmish: 'ابدأ المعركة',
    quickEpic: 'معركة شاملة (مستوى 3)',
    faction: 'الفصيل',
    battlefield: 'ساحة المعركة',
    difficulty: 'قائد الذكاء الاصطناعي',
    controls: 'التحكم',
    ctrlModern: 'حديث (زر أيمن)',
    ctrlClassic: 'كلاسيكي (زر أيسر)',
    gdi: 'قوات GDI',
    nod: 'أخوية نود',
    easy: 'سهل',
    normal: 'متوسط',
    hard: 'صعب',
    brutal: 'شرس',
    power: 'الطاقة',
    lowPower: 'طاقة منخفضة',
    radarOffline: 'الرادار متوقف',
    buildRadar: 'ابنِ مركز القيادة / العمليات',
    tabStructures: 'مباني',
    tabDefenses: 'دفاع',
    tabInfantry: 'مشاة',
    tabVehicles: 'مدرعات',
    tabAircraft: 'طيران',
    repair: 'إصلاح',
    sell: 'بيع',
    powerToggle: 'طاقة',
    upgrades: 'تطويرات',
    powers: 'قوى الدعم',
    stanceAggressive: 'هجومي',
    stanceGuard: 'حراسة',
    stanceHold: 'ثبات',
    stanceHoldFire: 'وقف النار',
    victory: 'نصر ساحق',
    defeat: 'فشلت المهمة',
    playAgain: 'العب مجدداً',
    mainMenu: 'القائمة الرئيسية',
    archiveV1: 'النسخة الكلاسيكية V1',
    evaOnline: 'تم تفعيل السيطرة الميدانية.',
    lowFunds: 'الرصيد غير كافٍ.',
    silosNeeded: 'مطلوب صوامع تخزين.',
    constructionComplete: 'اكتمل البناء.',
    unitReady: 'الوحدة جاهزة.',
    baseUnderAttack: 'القاعدة تتعرض للهجوم!',
    harvUnderAttack: 'الحصادة تتعرض للهجوم!',
    huskRevived: 'تم الاستيلاء على حطام الآلي!',
    bridgeDestroyed: 'تم تدمير الجسر!',
    bridgeRepaired: 'تم إصلاح الجسر!',
    superReady: 'السلاح الخارق جاهز!',
  },
};

export function setLang(lang) {
  currentLang = lang === 'ar' ? 'ar' : 'en';
  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
}

export function getLang() {
  return currentLang;
}

export function isRtl() {
  return currentLang === 'ar';
}

export function t(key, fallback) {
  return (DICT[currentLang] && DICT[currentLang][key]) || DICT.en[key] || fallback || key;
}
