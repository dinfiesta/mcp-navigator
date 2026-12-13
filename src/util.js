/** Small pure helpers shared by the session and the tools. */

/** "1.234,56 €", "Precio de la oferta: 29,99 €" → 1234.56 / 29.99 (null if no number). */
export function parseEuro(text) {
  const m = String(text ?? '').match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/);
  if (!m) return null;
  return Number(`${m[1].replace(/\./g, '')}.${m[2] ?? '0'}`);
}

/** "3,7 de 5 estrellas" → 3.7 (null if absent). */
export function parseRating(text) {
  const m = String(text ?? '').match(/(\d(?:[,.]\d)?)\s*de\s*5/i);
  return m ? Number(m[1].replace(',', '.')) : null;
}

/** Percentage off, rounded: (list 100, price 75) → 25. */
export function discountPct(price, listPrice) {
  if (!price || !listPrice || listPrice <= price) return null;
  return Math.round((1 - price / listPrice) * 100);
}
