/**
 * Normalizes Indian / international phone numbers to E.164 format.
 * 10-digit mobile numbers starting with 6-9 default to +91 (Hyderabad / India).
 */
export function normalizePhoneE164(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;

  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  if (/^0[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned.slice(1)}`;
  }
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function normalizeEmail(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(trimmed) ? trimmed : null;
}

export function maskContactTarget(channel: 'PHONE' | 'EMAIL', target: string): string {
  if (channel === 'PHONE') {
    if (target.length <= 6) return '***';
    return `${target.slice(0, 3)}••••${target.slice(-4)}`;
  }
  const [local, domain] = target.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}•••@${domain}`;
}
