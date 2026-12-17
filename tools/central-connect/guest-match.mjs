const name = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100 && /^[\p{L}\p{M}][\p{L}\p{M}\p{N} .’'\-]*$/u.test(value.trim()) ? value.trim() : null;
const emailValue = value => typeof value === 'string' && value.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? value.trim().toLowerCase() : null;
const phoneValue = value => {
  if (typeof value !== 'string' || !/^(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}$/.test(value.trim())) return null;
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits.length === 10 ? digits : null;
};
export function normalizeContact(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {firstName: name(value.firstName), lastName: name(value.lastName), email: emailValue(value.email), phone: phoneValue(value.phone)};
  return Object.values(result).every(Boolean) ? result : null;
}
export function matchContact(contact, records) {
  const normalized = normalizeContact(contact);
  if (!normalized || !Array.isArray(records)) return {kind: 'review'};
  const valid = records.every(r => r && typeof r.id === 'string' && r.id.trim() && name(r.firstName) && name(r.lastName) && Array.isArray(r.emails) && r.emails.every(e => emailValue(e) === e) && Array.isArray(r.phones) && r.phones.every(p => phoneValue(p) === p) && ['active', 'inactive'].includes(r.status) && typeof r.child === 'boolean');
  if (!valid || new Set(records.map(r => r.id)).size !== records.length) return {kind: 'review'};
  const sameName = r => r.firstName.trim().toLocaleLowerCase() === normalized.firstName.toLocaleLowerCase() && r.lastName.trim().toLocaleLowerCase() === normalized.lastName.toLocaleLowerCase();
  const emails = records.filter(r => r.emails.includes(normalized.email));
  const phones = records.filter(r => r.phones.includes(normalized.phone));
  const names = records.filter(sameName);
  if (!emails.length && !phones.length && !names.length) return {kind: 'new'};
  if (emails.length === 1 && phones.length === 1 && emails[0] === phones[0] && sameName(emails[0]) && emails[0].status === 'active' && !emails[0].child) return {kind: 'match', personId: emails[0].id};
  return {kind: 'review'};
}
