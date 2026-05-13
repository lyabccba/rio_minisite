const { createClient } = require('@supabase/supabase-js');
const { qboRequest } = require('./_qbo_service');

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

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
    const data = await qboRequest(`/query?query=${query}`);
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

        // Try to get TotalTax, or sum the tax lines if TotalTax is missing
        let tax = Number(inv.TxnTaxDetail?.TotalTax || 0);
        if (tax === 0 && inv.TxnTaxDetail?.TaxLine) {
          tax = inv.TxnTaxDetail.TaxLine.reduce((sum, tl) => sum + Number(tl.Amount || 0), 0);
        }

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
          memo: inv.CustomerMemo?.value || '',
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