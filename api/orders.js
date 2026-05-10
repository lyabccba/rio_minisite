const { createClient } = require('@supabase/supabase-js');

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function qboFetch(urlPath) {
  const baseUrl = `https://sandbox-quickbooks.api.intuit.com/v3/company/${process.env.QBO_REALM_ID}`;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${process.env.QBO_ACCESS_TOKEN}`,
      Accept: 'application/json'
    }
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`QBO error: ${res.status} ${text}`);
  return JSON.parse(text);
}

module.exports = async (req, res) => {
  try {
    // 1. Verify user token
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing bearer token' });
    }

    const token = authHeader.replace('Bearer ', '').trim();
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user) {
      return res.status(401).json({ error: 'Invalid session' });
    }

    // 2. Get qbo_customer_id from profile
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('qbo_customer_id')
      .eq('id', user.id)
      .single();

    if (profileError || !profile?.qbo_customer_id) {
      return res.status(404).json({ error: 'No QBO customer linked to this account' });
    }

    // 3. Query QBO invoices for this customer
    const customerId = profile.qbo_customer_id;
    const query = encodeURIComponent(
      `SELECT * FROM Invoice WHERE CustomerRef = '${customerId}' ORDERBY MetaData.CreateTime DESC`
    );
    const data = await qboFetch(`/query?query=${query}`);
    const invoices = data.QueryResponse?.Invoice || [];

    // 4. Return formatted orders
    return res.status(200).json({
      count: invoices.length,
      orders: invoices.map(inv => ({
        id: inv.Id,
        docNumber: inv.DocNumber,
        date: inv.TxnDate,
        dueDate: inv.DueDate || null,
        status: inv.Balance === 0 ? 'Paid' : 'Open',
        subtotal: inv.SubTotalAmt || 0,
        tax: inv.TxnTaxDetail?.TotalTax || 0,
        total: inv.TotalAmt || 0,
        balance: inv.Balance || 0,
        lines: (inv.Line || [])
          .filter(l => l.DetailType === 'SalesItemLineDetail')
          .map(l => ({
            name: l.Description || l.SalesItemLineDetail?.ItemRef?.name || '',
            qty: l.SalesItemLineDetail?.Qty ?? null,
            unitPrice: l.SalesItemLineDetail?.UnitPrice ?? null,
            amount: l.Amount
          }))
      }))
    });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};