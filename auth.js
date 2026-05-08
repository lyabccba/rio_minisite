// auth.js — include in every protected page
const SUPABASE_URL = 'https://kdetekpjggejwimwjqza.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rF8mS97K7-yrj8YY9ZvSNQ_X-VzIRgu';

const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

async function requireAuth() {
  const { data } = await sb.auth.getSession();
  if (!data.session) {
    window.location.href = 'login.html';
    return null;
  }
  return data.session;
}

async function signOut() {
  await sb.auth.signOut();
  window.location.href = 'login.html';
}
