// Shared navigation and layout logic
document.addEventListener('DOMContentLoaded', async () => {
  // requireAuth is defined in auth.js
  const session = await requireAuth();
  if (!session) return;

  // Get user profile info for the header
  try {
    const res = await fetch('/api/me', {
      headers: { 'Authorization': `Bearer ${session.access_token}` }
    });
    const data = await res.json();
    const profile = data.profile;

    const nav = document.createElement('nav');
    nav.innerHTML = `
      <div class="logo">Rio Minisite</div>
      <div class="nav-links">
        <a href="index.html">Dashboard</a>
        <a href="orders.html">My Orders</a>
        <a href="items.html">Catalog</a>
        <span style="margin-left: 20px; color: #6c757d;">|</span>
        <span style="margin-left: 20px; font-weight: 500;">
          ${profile?.full_name || profile?.email || 'User'}
        </span>
        <a href="#" id="logout-link" style="color: #ff6b6b;">Logout</a>
      </div>
    `;
    
    // Prepend to body so it appears at the top of every page
    document.body.prepend(nav);

    document.getElementById('logout-link').addEventListener('click', (e) => {
      e.preventDefault();
      // signOut is defined in auth.js
      signOut();
    });
  } catch (err) {
    console.error('Failed to load user profile for navigation:', err);
  }
});