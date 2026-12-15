const { getSupabaseAdmin } = require('../supabaseAdmin');

async function assertAdminUser(requestingAdminId) {
  if (!requestingAdminId) {
    return { error: 'Admin session is required', status: 401 };
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return { error: 'Supabase service role is not configured on the server', status: 500 };
  }

  const { data: adminUser, error } = await admin
    .from('admin_users')
    .select('id, role, email, name')
    .eq('id', requestingAdminId)
    .maybeSingle();

  if (error) {
    return { error: error.message, status: 500 };
  }
  if (!adminUser) {
    return { error: 'Invalid admin session', status: 403 };
  }

  return { admin, adminUser };
}

async function assertSuperAdmin(requestingAdminId) {
  const access = await assertAdminUser(requestingAdminId);
  if (access.error) {
    return access;
  }
  if (access.adminUser.role !== 'super_admin') {
    return { error: 'Super admin access is required', status: 403 };
  }
  return access;
}

module.exports = {
  assertAdminUser,
  assertSuperAdmin,
};