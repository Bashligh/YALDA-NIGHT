/**
 * داده‌ی فال‌ها از فایل `fortunes.json` در ریشه‌ی پروژه بارگذاری می‌شود.
 *
 * ساختار هر ورودی در fortunes.json:
 *   id             شناسه‌ی یکتا
 *   poem           شعر حافظ (عیناً؛ خط‌ها و فاصله‌ها حفظ می‌شوند)
 *   interpretation تعبیر فال (عیناً)
 *
 * برای ویرایش متن‌ها فقط همان فایل fortunes.json را تغییر دهید.
 */

/** @type {Array<{id: (string|number), title: string, text: string, interpretation: string}>} */
export const FORTUNES = [];

/**
 * بارگذاری و نگاشت ورودی‌های fortunes.json به شکل داخلی.
 * هیچ متنی بازنویسی، خلاصه یا حذف نمی‌شود.
 * @param {string} url
 */
export async function loadFortunes(url = 'fortunes.json') {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const entries = Array.isArray(data)
      ? data
      : Array.isArray(data && data.fortunes)
        ? data.fortunes
        : [];

    const mapped = entries
      .filter((entry) => entry && typeof entry.poem === 'string')
      .map((entry, index) => ({
        id: entry.id !== undefined && entry.id !== null ? entry.id : `fortune-${index + 1}`,
        title: typeof entry.title === 'string' && entry.title ? entry.title : 'فال حافظ',
        text: entry.poem,
        interpretation: typeof entry.interpretation === 'string' ? entry.interpretation : '',
      }));

    FORTUNES.length = 0;
    FORTUNES.push(...mapped);
    return mapped;
  } catch (error) {
    console.warn('بارگذاری fortunes.json ممکن نشد:', error);
    return [];
  }
}

/**
 * انتخاب یک فال تصادفی که در صورت امکان با فال قبلی یکی نباشد.
 * @param {string|number|null} previousId شناسه‌ی فال قبلی
 * @param {() => number} random تابع تصادفی (برای آزمون قابل جایگزینی است)
 * @param {Array} list فهرست فال‌ها
 */
export function pickFortune(previousId = null, random = Math.random, list = FORTUNES) {
  if (!Array.isArray(list) || list.length === 0) return null;

  const pool = list.filter((item) => item && item.id !== previousId);
  const candidates = pool.length > 0 ? pool : list;
  const roll = Number(random());
  const safeRoll = Number.isFinite(roll) ? Math.min(Math.max(roll, 0), 0.999999999) : 0;
  return candidates[Math.floor(safeRoll * candidates.length)];
}
