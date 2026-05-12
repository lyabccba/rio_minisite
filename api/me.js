const { createClient } = require('@supabase/supabase-js');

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
      .select('id, email, full_name, role, qbo_customer_id')
      .eq('id', user.id)
      .single();

    if (profileError) {
      // If the profile simply doesn't exist yet, return 200 with a null profile 
      // so the frontend can handle the "Not Configured" state gracefully.
      if (profileError.code === 'PGRST116') {
        return res.status(200).json({ user: { id: user.id, email: user.email }, profile: null });
      }
      return res.status(500).json({ error: profileError.message });
    }

    return res.status(200).json({
      user: {
        id: user.id,
        email: user.email
      },
      profile
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};