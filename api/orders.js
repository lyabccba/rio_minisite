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
  if (!res.ok) {
    throw new Error(`Refresh failed: ${res.status} ${text}`);
  }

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
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing bearer token' });
    }

    const token = authHeader.replace('Bearer ', '').trim();

    const {
      data: { user },
      error: userError
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return res.status(401).json({ error: 'Invalid session' });
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('qbo_customer_id')
      .eq('id', user.id)
      .single();

    if (profileError || !profile?.qbo_customer_id) {
      return res.status(404).json({ error: 'No QBO customer linked to this account' });
    }

    const customerId = profile.qbo_customer_id;
    const query = encodeURIComponent(
      `SELECT * FROM Invoice WHERE CustomerRef = '${customerId}' ORDERBY MetaData.CreateTime DESC`
    );
    const urlPath = `/query?query=${query}`;

    // 1. Get current tokens from Supabase instead of process.env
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
      throw new Error(`QBO error: ${result.status} ${result.text}`);
    }

    const data = JSON.parse(result.text);
    const invoices = data.QueryResponse?.Invoice || [];

    return res.status(200).json({
      count: invoices.length,
      orders: invoices.map(inv => {
        const lines = inv.Line || [];
        const salesLines = lines.filter(l => l.DetailType === 'SalesItemLineDetail');
        const subtotalLine = lines.find(l => l.DetailType === 'SubTotalLineDetail');

        const subtotal = Number(
          subtotalLine?.Amount ??
          salesLines.reduce((sum, l) => sum + Number(l.Amount || 0), 0) ??
          0
        );

        const tax = Number(inv.TxnTaxDetail?.TotalTax || 0);
        const total = Number(inv.TotalAmt || 0);
        const balance = Number(inv.Balance || 0);
        const amountPaid = Math.max(total - balance, 0);

        const paymentStatus =
          balance === 0 ? 'Paid' :
          amountPaid > 0 ? 'Partially Paid' :
          'Open';

        return {
          id: inv.Id,
          docNumber: inv.DocNumber,
          date: inv.TxnDate,
          dueDate: inv.DueDate || null,
          status: paymentStatus,
          subtotal,
          tax,
          total,
          balance,
          amountPaid,
          lines: salesLines.map(l => ({
            name: l.Description || l.SalesItemLineDetail?.ItemRef?.name || '',
            qty: l.SalesItemLineDetail?.Qty ?? null,
            unitPrice: l.SalesItemLineDetail?.UnitPrice ?? null,
            amount: Number(l.Amount || 0)
          }))
        };
      })
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};