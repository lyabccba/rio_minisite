const { createClient } = require('@supabase/supabase-js');

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function refreshTokens(oldRefreshToken) {
  const tokenUrl = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

  const basicAuth = Buffer.from(
    `${process.env.INTUIT_CLIENT_ID}:${process.env.INTUIT_CLIENT_SECRET}`
  ).toString('base64');

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: oldRefreshToken
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`Refresh failed: ${res.status} ${text}`);

  const newTokenData = JSON.parse(text);

  if (!newTokenData.access_token || !newTokenData.refresh_token) {
    throw new Error(`Invalid token response from Intuit: ${text}`);
  }

  // Persist new tokens to Supabase
  await supabaseAdmin
    .from('qbo_tokens')
    .update({
      access_token: newTokenData.access_token,
      refresh_token: newTokenData.refresh_token,
      updated_at: new Date()
    })
    .eq('id', 1);

  return newTokenData;
}

async function qboFetch(urlPath, accessToken) {
  const isSandbox = process.env.QBO_REALM_ID.length > 15 || process.env.QBO_REALM_ID.startsWith('462');
  const baseUrl = isSandbox 
    ? `https://sandbox-quickbooks.api.intuit.com/v3/company/${process.env.QBO_REALM_ID}`
    : `https://quickbooks.api.intuit.com/v3/company/${process.env.QBO_REALM_ID}`;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    }
  });

  const text = await res.text();

  return {
    ok: res.ok,
    status: res.status,
    text
  };
}

module.exports = async (req, res) => {
  try {
    const query = encodeURIComponent('SELECT Id, DisplayName, PrimaryEmailAddr FROM Customer MAXRESULTS 100');
    const urlPath = `/query?query=${query}`;

    // Get current tokens from Supabase
    const { data: qboConfig, error: qboError } = await supabaseAdmin
      .from('qbo_tokens')
      .select('*')
      .single();

    if (qboError || !qboConfig) throw new Error('Could not find QBO tokens in database');

    let result = await qboFetch(urlPath, qboConfig.access_token);

    if (result.status === 401) {
      const refreshed = await refreshTokens(qboConfig.refresh_token);
      result = await qboFetch(urlPath, refreshed.access_token);
    }

    if (!result.ok) {
      throw new Error(`QBO request failed: ${result.status} ${result.text}`);
    }

    const data = JSON.parse(result.text);
    const customers = data?.QueryResponse?.Customer || [];

    return res.status(200).json({
      count: customers.length,
      customers: customers.map(c => ({
        id: c.Id,
        displayName: c.DisplayName,
        email: c.PrimaryEmailAddr?.Address || ''
      }))
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};