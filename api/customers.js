async function refreshTokens() {
  const tokenUrl = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

  const basicAuth = Buffer.from(
    `${process.env.INTUIT_CLIENT_ID}:${process.env.INTUIT_CLIENT_SECRET}`
  ).toString('base64');

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: process.env.QBO_REFRESH_TOKEN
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
  return JSON.parse(text);
}

async function qboFetch(urlPath, accessToken) {
  const baseUrl = `https://sandbox-quickbooks.api.intuit.com/v3/company/${process.env.QBO_REALM_ID}`;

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

    let result = await qboFetch(urlPath, process.env.QBO_ACCESS_TOKEN);

    if (result.status === 401) {
      const refreshed = await refreshTokens();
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