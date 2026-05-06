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
  if (!res.ok) {
    throw new Error(`Refresh failed: ${res.status} ${text}`);
  }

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
  if (!res.ok) {
    throw new Error(`QBO request failed: ${res.status} ${text}`);
  }

  return JSON.parse(text);
}

module.exports = async (req, res) => {
  try {
    let accessToken = process.env.QBO_ACCESS_TOKEN;

    try {
      const query = encodeURIComponent('SELECT * FROM Item');
      const data = await qboFetch(`/query?query=${query}`, accessToken);
      const items = data.QueryResponse.Item || [];

      return res.status(200).json({
        count: items.length,
        items: items.map(item => ({
          id: item.Id,
          name: item.Name,
          sku: item.Sku || '',
          qtyOnHand: item.QtyOnHand ?? null,
          unitPrice: item.UnitPrice ?? null,
          type: item.Type
        }))
      });
    } catch (err) {
      if (!String(err.message).includes('401')) throw err;
    }

    const refreshed = await refreshTokens();
    accessToken = refreshed.access_token;

    const query = encodeURIComponent('SELECT * FROM Item');
    const data = await qboFetch(`/query?query=${query}`, accessToken);
    const items = data.QueryResponse.Item || [];

    return res.status(200).json({
      count: items.length,
      items: items.map(item => ({
        id: item.Id,
        name: item.Name,
        sku: item.Sku || '',
        qtyOnHand: item.QtyOnHand ?? null,
        unitPrice: item.UnitPrice ?? null,
        type: item.Type
      })),
      warning: 'Access token was refreshed in-memory only; refresh token persistence not implemented.'
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};