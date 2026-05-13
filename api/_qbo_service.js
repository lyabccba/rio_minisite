const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY; 
const IV_LENGTH = 16;

function encrypt(text) {
  if (!ENCRYPTION_KEY || ENCRYPTION_KEY.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be exactly 32 characters long');
  }
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(ENCRYPTION_KEY), iv);
  let encrypted = cipher.update(text);
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

function decrypt(text) {
  // Fallback for first-time migration: if not in "iv:hex" format, return as is
  if (!text.includes(':')) return text;

  const textParts = text.split(':');
  const iv = Buffer.from(textParts.shift(), 'hex');
  const encryptedText = Buffer.from(textParts.join(':'), 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(ENCRYPTION_KEY), iv);
  let decrypted = decipher.update(encryptedText);
  decrypted = Buffer.concat([decrypted, decipher.final()]);
  return decrypted.toString();
}

async function getTokens() {
  const { data, error } = await supabase.from('qbo_tokens').select('*').single();
  if (error || !data) throw new Error('QBO tokens not found in database');

  return {
    access_token: decrypt(data.access_token),
    refresh_token: decrypt(data.refresh_token)
  };
}

async function updateTokens(access, refresh) {
  await supabase.from('qbo_tokens').update({
    access_token: encrypt(access),
    refresh_token: encrypt(refresh),
    updated_at: new Date()
  }).eq('id', 1);
}

async function refreshAndRetry(oldRefreshToken, urlPath, method, body) {
  const auth = Buffer.from(`${process.env.INTUIT_CLIENT_ID}:${process.env.INTUIT_CLIENT_SECRET}`).toString('base64');
  const res = await fetch('https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', {
    method: 'POST',
    headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: oldRefreshToken })
  });
  
  const text = await res.text();
  if (!res.ok) throw new Error(`Refresh Failed: ${text}`);
  
  const data = JSON.parse(text);
  
  await updateTokens(data.access_token, data.refresh_token);
  return qboRequest(urlPath, method, body, data.access_token);
}

async function qboRequest(urlPath, method = 'GET', body = null, token = null) {
  const currentTokens = token ? { access_token: token } : await getTokens();
  const realmId = process.env.QBO_REALM_ID;
  const isSandbox = realmId.startsWith('462') || realmId.startsWith('913') || realmId.length > 15;
  const baseUrl = isSandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  
  const res = await fetch(`${baseUrl}/v3/company/${realmId}${urlPath}`, {
    method,
    headers: { 
      'Authorization': `Bearer ${currentTokens.access_token}`, 
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : null
  });

  if (res.status === 401 && !token) {
    const tokens = await getTokens();
    return refreshAndRetry(tokens.refresh_token, urlPath, method, body);
  }

  const text = await res.text();
  if (!res.ok) throw new Error(`QBO API Error: ${res.status} ${text}`);
  
  return JSON.parse(text);
}

module.exports = { qboRequest };