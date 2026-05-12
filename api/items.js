const { qboRequest } = require('./_qbo_service');

module.exports = async (req, res) => {
  try {
    const query = encodeURIComponent('SELECT * FROM Item');
    const data = await qboRequest(`/query?query=${query}`);
    const items = data.QueryResponse?.Item || [];

    return res.status(200).json({
      count: items.length,
      items: items.map(item => ({
        id: item.Id,
        name: item.Name,
        sku: item.Sku || item.Name || '',
        qtyOnHand: item.QtyOnHand ?? null,
        unitPrice: item.UnitPrice ?? null,
        type: item.Type
      }))
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};