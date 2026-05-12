const { qboRequest } = require('./_qbo_service');

module.exports = async (req, res) => {
  try {
    const query = encodeURIComponent('SELECT Id, DisplayName, PrimaryEmailAddr FROM Customer MAXRESULTS 100');
    const data = await qboRequest(`/query?query=${query}`);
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