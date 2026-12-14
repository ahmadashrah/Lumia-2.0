/** Pure normalization helpers used for duplicate detection. Conventional logic only. */

const LEGAL_SUFFIXES = new Set(["inc", "incorporated", "ltd", "limited", "llc", "llp", "lp", "corp", "corporation", "co", "company", "plc", "ltee", "ltée", "sa", "gmbh", "the"]);

/** Free mailbox providers: a shared domain says nothing about the employer. */
export const FREE_EMAIL_DOMAINS = new Set(["gmail.com", "yahoo.com", "yahoo.ca", "hotmail.com", "outlook.com", "live.com", "icloud.com", "me.com", "aol.com", "msn.com", "protonmail.com", "proton.me", "shaw.ca", "telus.net", "rogers.com", "sympatico.ca", "bell.net"]);

function basic(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizeCompanyName(name: string): string {
  const tokens = basic(name).split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  if (tokens.length > 1 && tokens[0] === "the") tokens.shift();
  return tokens.join(" ");
}

/** Order-insensitive person name key ("Smith, John" == "John Smith"). */
export function normalizePersonName(first: string, last: string): string {
  return basic(`${first} ${last}`).split(/\s+/).filter(Boolean).sort().join(" ");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const d = normalizeEmail(email).split("@")[1];
  return d && !FREE_EMAIL_DOMAINS.has(d) ? d : null;
}

/** Digits only; a leading North-American country code "1" on 11 digits is dropped. */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D+/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length >= 7 ? d : null;
}

export function websiteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}
