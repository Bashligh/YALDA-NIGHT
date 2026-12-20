/**
 * از دانه‌ای تا ستاره‌ای — پیکربندی اصلی
 * همه‌ی گزینه‌هایی که ممکن است بعداً بخواهید تغییر دهید اینجا جمع شده‌اند.
 */
export const CONFIG = {
  title: 'از دانه‌ای تا ستاره‌ای',
  year: '۱۴۰۵',

  /** کلید نشست برای نگه‌داشتن فال انتخاب‌شده در همین مرورگر */
  storageKey: 'yalda-1405:fortune',

  /** پیش‌فرض صدا روشن است، اما فقط بعد از کلیک روی «آغاز شب» شروع می‌شود. */
  sound: {
    enabledByDefault: true,
    masterVolume: 0.72,
  },

  /** طول بخش نمایشی داستان (حدود ۴۵ تا ۶۰ ثانیه با اسکرول پیوسته) */
  story: {
    heightDesktop: '700vh',
    heightMobile: '650vh',
    /** مرز صحنه‌ها روی محور ۰ تا ۱ */
    thresholds: [0, 0.2, 0.39, 0.62, 0.84],
    /** کتاب کامل باز شده و دکمه‌ی فال آماده است */
    bookReady: 0.743,
    /** بعد از این نقطه، پنل فال خودکار بسته می‌شود */
    scene4End: 0.842,
  },

  /**
   * همراهان تجربه.
   * برای فعال/غیرفعال کردن انجمن کتاب فقط book.enabled را تغییر دهید.
   * logo: مسیر فایل لوگوی محلی (مثلاً 'assets/images/logo-book.png') یا '' برای جای‌نگهدار متنی.
   */
  associations: {
    ayandeh: {
      enabled: true,
      name: 'AYANDEH',
      subtitle: 'Student Scientific Association',
      dir: 'ltr',
      logo: '',
    },
    astronomy: {
      enabled: true,
      name: 'SUMS Astronomy Association',
      subtitle: 'انجمن نجوم دانشگاه سمنان',
      dir: 'rtl',
      logo: '',
    },
    book: {
      enabled: false,
      name: 'SUMS Book Association',
      subtitle: 'انجمن کتاب دانشگاه سمنان',
      dir: 'rtl',
      logo: '',
    },
  },

  /**
   * تنظیمات کیفیت.
   * mode: 'auto' | 'low' | 'medium' | 'high'
   * برای آزمون دستی می‌توانید به نشانی صفحه ?quality=low را هم اضافه کنید.
   */
  performance: {
    mode: 'auto',
    tiers: {
      high: {
        bodyNodes: 640,
        seedCount: 150,
        orbitCount: 62,
        constellationCount: 22,
        starCount: 1100,
        dustCount: 80,
        dprMax: 1.75,
        antialias: true,
      },
      medium: {
        bodyNodes: 480,
        seedCount: 112,
        orbitCount: 48,
        constellationCount: 22,
        starCount: 760,
        dustCount: 56,
        dprMax: 1.5,
        antialias: true,
      },
      low: {
        bodyNodes: 300,
        seedCount: 76,
        orbitCount: 36,
        constellationCount: 22,
        starCount: 430,
        dustCount: 34,
        dprMax: 1.3,
        antialias: false,
      },
    },
  },
};

/** چیدمان موبایل/تبلت عمودی؛ باید با @media در style.css هم‌خوان بماند. */
export function isCompactLayout(width = window.innerWidth, height = window.innerHeight) {
  return width / Math.max(height, 1) < 1.05 || width <= 700;
}

/**
 * انتخاب سطح کیفیت بر اساس دستگاه.
 * @param {string} search معمولاً window.location.search
 */
export function resolveQuality(config = CONFIG, search = window.location.search) {
  const params = new URLSearchParams(search);
  const forced = (params.get('quality') || config.performance.mode || 'auto').toLowerCase();
  const valid = ['low', 'medium', 'high'];
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;
  const width = window.innerWidth;

  let tier = valid.includes(forced) ? forced : null;
  const isMobile = width <= 900 || (coarse && width <= 1100);

  if (!tier) {
    if (isMobile) tier = 'low';
    else if (cores <= 4 || memory <= 4 || width < 1200) tier = 'medium';
    else tier = 'high';
    if (memory <= 2 || cores <= 2) tier = 'low';
  }

  const base = config.performance.tiers[tier];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return {
    ...base,
    tier,
    isMobile,
    coarse,
    reducedMotion,
    forceFallback: params.get('fallback') === '1',
  };
}
