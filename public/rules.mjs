export const types = ['Domain', 'IP', 'URL'];
export const threats = ['Spam', 'Phishing', 'Malware', 'Botnet C&C', 'Fraud / Scam', 'Other'];

export function targetError(type, value, isIP, toASCII) {
  if (type === 'Domain') {
    if (value.length > 253) return 'Domain exceeds the 253-character limit.';
    const name = !/[\s:/?#@\\%]/u.test(value) ? toASCII(value) : '';
    if (name.length > 253) return 'Domain exceeds the 253-character limit after ASCII conversion.';
    if (name && name.includes('.') &&
      name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
      !/^\d+$/.test(name.split('.').at(-1))) return null;
    return 'Invalid domain format. Enter a hostname such as example.com.';
  }
  if (type === 'IP') {
    if (value.length > 64) return 'IP address exceeds the 64-character limit.';
    if (!value.includes('%') && isIP(value)) return null;
    return 'Invalid IP format. Enter an IPv4 or IPv6 address.';
  }
  if (type === 'URL') {
    if (value.length > 2000) return 'URL exceeds the 2,000-character limit.';
    if (/^https?:\/\/[^/\s]/i.test(value) && !/[\s\\]/u.test(value)) {
      try {
        if (new URL(value).hostname) return null;
      } catch {
        // The URL parser rejected the input.
      }
    }
    return 'Invalid URL format. Enter an absolute URL starting with http:// or https://.';
  }
  return 'Choose a submission type.';
}
