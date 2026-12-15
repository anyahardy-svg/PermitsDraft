/**
 * Regression: deleteAdmin must clear company FKs before removing admin_users.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../supabase/functions/admin-auth/index.ts'),
  'utf8',
);

assert.match(source, /detachAdminUserFromCompanies/);
assert.match(source, /assigned_manager_id/);
assert.match(source, /assigned_hs_person_id/);
assert.match(
  source,
  /detachAdminUserFromCompanies\(supabase, userId\)[\s\S]*?\.from\("admin_users"\)\.delete\(\)/,
);

console.log('test-admin-delete-detach-companies: ok');