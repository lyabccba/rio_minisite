const { createClient } = require('@supabase/supabase-js');
const { qboRequest } = require('./_qbo_service');

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace('Bearer ', '').trim();

    // 1. Authenticate User
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user) return res.status(401).json({ error: 'Invalid session' });

    // 2. Get Profile and QBO Customer ID
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('qbo_customer_id')
      .eq('id', user.id)
      .single();

    if (!profile?.qbo_customer_id) {
      return res.status(400).json({ error: 'Your account is not linked to a QBO customer.' });
    }

    const { itemId, quantity } = req.body;
    if (!itemId || !quantity || quantity <= 0) {
      return res.status(400).json({ error: 'Invalid item or quantity.' });
    }

    // 3. Fetch Item details to verify rules (Inventory + Qty > 0)
    const itemData = await qboRequest(`/item/${itemId}`);
    const item = itemData.Item;

    if (!item) return res.status(404).json({ error: 'Item not found in QBO.' });
    
    // Rule: Only Inventory items
    if (item.Type !== 'Inventory') {
      return res.status(400).json({ error: 'Only inventory items can be ordered.' });
    }

    // Rule: Must have stock (Custom rule as QBO allows negatives)
    if ((item.QtyOnHand || 0) <= 0) {
      return res.status(400).json({ error: 'Item is currently out of stock.' });
    }

    if ((item.QtyOnHand || 0) < quantity) {
        return res.status(400).json({ error: `Insufficient stock. Available: ${item.QtyOnHand}` });
    }

    // 4. Calculate hold date (5 days from now)
    const holdDate = new Date();
    holdDate.setDate(holdDate.getDate() + 5);
    const formattedDate = holdDate.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric', 
      year: 'numeric' 
    });

    // 5. Calculate Tax (13% for California) and Transaction Date
    const subtotal = item.UnitPrice * quantity;
    const taxAmount = Math.round(subtotal * 0.13 * 100) / 100;
    const totalWithTax = subtotal + taxAmount;

    // 6. Fetch the internal TaxRate ID for the active tax code
    const taxCodeData = await qboRequest(`/query?query=${encodeURIComponent("SELECT * FROM TaxCode WHERE Active = true")}`);
    const activeTaxCode = taxCodeData.QueryResponse?.TaxCode?.[0];
    const taxRateId = activeTaxCode?.SalesTaxRateList?.TaxRateDetail?.[0]?.TaxRateRef?.value;

    const today = new Date().toISOString().split('T')[0];
    let txnDate = today;
    if (item.InvStartDate && item.InvStartDate > txnDate) {
      txnDate = item.InvStartDate;
    }

    // 7. Create the Invoice in QBO
    const invoiceBody = {
      TxnDate: txnDate,
      GlobalTaxCalculation: 'TaxExcluded',
      TotalAmt: totalWithTax,
      Line: [
        {
          Description: `Order for ${item.Name}`,
          Amount: subtotal,
          DetailType: "SalesItemLineDetail",
          SalesItemLineDetail: {
            ItemRef: { value: item.Id, name: item.Name },
            Qty: quantity,
            UnitPrice: item.UnitPrice,
            TaxCodeRef: { value: 'TAX' }
          }
        }
      ],
      BillAddr: {
        Line1: "Customer Address",
        City: "Los Angeles",
        CountrySubDivisionCode: "CA",
        PostalCode: "90001",
        Country: "USA"
      },
      ShipAddr: {
        Line1: "Customer Address",
        City: "Los Angeles",
        CountrySubDivisionCode: "CA",
        PostalCode: "90001",
        Country: "USA"
      },
      TxnTaxDetail: {
        TotalTax: taxAmount,
        TaxLine: taxRateId ? [
          {
            Amount: taxAmount,
            DetailType: "TaxLineDetail",
            TaxLineDetail: {
              TaxPercent: 13,
              TaxRateRef: { value: taxRateId }
            }
          }
        ] : []
      },
      CustomerMemo: { 
        value: `The placed items will only be held for 5 days (until ${formattedDate}). Either make the payment to confirm or the order will be released.` 
      },
      PrivateNote: `Rio Web Order: Please verify stock and hold until ${formattedDate}. Customer: ${user.email}`,
      CustomerRef: { value: profile.qbo_customer_id }
    };

    const response = await qboRequest('/invoice', 'POST', invoiceBody);

    return res.status(200).json({
      success: true,
      invoiceId: response.Invoice.Id,
      docNumber: response.Invoice.DocNumber
    });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};