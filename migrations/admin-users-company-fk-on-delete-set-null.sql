-- Allow deleting admin_users without manual FK cleanup on companies.
-- Application code (admin-auth deleteAdmin) also clears these before delete.

ALTER TABLE companies
  DROP CONSTRAINT IF EXISTS companies_assigned_manager_id_fkey,
  DROP CONSTRAINT IF EXISTS companies_assigned_hs_person_id_fkey,
  DROP CONSTRAINT IF EXISTS companies_manager_approved_by_fkey,
  DROP CONSTRAINT IF EXISTS companies_hs_approved_by_fkey;

ALTER TABLE companies
  ADD CONSTRAINT companies_assigned_manager_id_fkey
    FOREIGN KEY (assigned_manager_id) REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD CONSTRAINT companies_assigned_hs_person_id_fkey
    FOREIGN KEY (assigned_hs_person_id) REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD CONSTRAINT companies_manager_approved_by_fkey
    FOREIGN KEY (manager_approved_by) REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD CONSTRAINT companies_hs_approved_by_fkey
    FOREIGN KEY (hs_approved_by) REFERENCES admin_users(id) ON DELETE SET NULL;