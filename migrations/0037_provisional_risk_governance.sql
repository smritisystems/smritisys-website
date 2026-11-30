-- Phase 12: 7-day optimistic provisional activation, automated risk suspend/surrender,
-- Day-7 silent timeout auto-approval, and delegated admin/partner/customer review RBAC.

ALTER TABLE licenses ADD COLUMN suspension_reason_code TEXT;
ALTER TABLE licenses ADD COLUMN suspension_reason TEXT;
ALTER TABLE licenses ADD COLUMN suspended_by TEXT;
ALTER TABLE licenses ADD COLUMN suspended_at TEXT;
ALTER TABLE licenses ADD COLUMN risk_score INTEGER NOT NULL DEFAULT 0;

ALTER TABLE license_activations ADD COLUMN review_status TEXT NOT NULL DEFAULT 'cleared'
  CHECK (review_status IN ('cleared', 'provisional', 'flagged', 'auto_surrendered', 'suspended'));
ALTER TABLE license_activations ADD COLUMN provisional_expires_at TEXT;
ALTER TABLE license_activations ADD COLUMN risk_reasons_json TEXT;
ALTER TABLE license_activations ADD COLUMN decision_reason TEXT;
ALTER TABLE license_activations ADD COLUMN reviewed_by_person_id INTEGER REFERENCES people(id);
ALTER TABLE license_activations ADD COLUMN reviewed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_license_activations_provisional
  ON license_activations(review_status, provisional_expires_at, status);

INSERT OR IGNORE INTO permissions (name, description) VALUES
  ('license.reactivation.review', 'Review provisional licenses, risk suspensions, and reactivation requests'),
  ('partner.license.review', 'Review provisional licenses and conflicts for assigned customer organizations');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.name IN ('super_admin', 'admin', 'staff')
  AND p.name = 'license.reactivation.review';

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.name = 'partner_admin'
  AND p.name = 'partner.license.review';
