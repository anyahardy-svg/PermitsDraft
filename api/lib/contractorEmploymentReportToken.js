const crypto = require('crypto');

const DEFAULT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function getSigningSecret() {
  const explicit = process.env.EMPLOYMENT_REPORT_TOKEN_SECRET;
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim();
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey && String(serviceKey).length >= 16) {
    return crypto.createHash('sha256').update(String(serviceKey)).digest('hex');
  }
  return null;
}

function signPayload(encodedPayload, secret) {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

function issueEmploymentReportToken(contractorId, { ttlMs = DEFAULT_TTL_MS } = {}) {
  const secret = getSigningSecret();
  if (!secret) {
    throw new Error('Employment report token secret is not configured');
  }
  const exp = Date.now() + ttlMs;
  const payload = JSON.stringify({ contractorId: String(contractorId), exp });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const signature = signPayload(encoded, secret);
  return `${encoded}.${signature}`;
}

function verifyEmploymentReportToken(token) {
  const secret = getSigningSecret();
  if (!secret) {
    return { error: 'Employment report token secret is not configured' };
  }

  const parts = String(token || '').split('.');
  if (parts.length !== 2) {
    return { error: 'Invalid token format' };
  }

  const [encoded, signature] = parts;
  const expected = signPayload(encoded, secret);
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    signatureBuffer.length !== expectedBuffer.length
    || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return { error: 'Invalid token signature' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { error: 'Invalid token payload' };
  }

  if (!payload?.contractorId) {
    return { error: 'Invalid token payload' };
  }
  if (!payload.exp || Date.now() > payload.exp) {
    return { error: 'This link has expired' };
  }

  return { contractorId: payload.contractorId };
}

module.exports = {
  issueEmploymentReportToken,
  verifyEmploymentReportToken,
};