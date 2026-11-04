/**
 * Remove what a rule can recognize from free text: phone numbers, email
 * addresses and 12-digit national IDs. Names can't be found by a rule, so
 * appeal text stays staff-only and is never shown publicly.
 */
export function scrubPersonalData(text) {
  if (typeof text !== 'string') return null;
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b\d{12}\b/g, '[ИИН]')
    .replace(/(?:\+?\d[\s()-]*){10,}/g, (match) => {
      const trailingSpace = /\s$/.test(match) ? ' ' : '';
      return `[телефон]${trailingSpace}`;
    })
    .trim();
}
