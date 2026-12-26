/** One key per company: "Acme Labs Pvt. Ltd." and "Acme Labs" are the same; "Meta" and "Metadata" are not. */
export const companyKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:pvt|private|ltd|limited|llp|llc|inc|incorporated|corp|corporation|gmbh|technologies|technology)\b/g, ' ')
    .replace(/\s+/g, '');
