-- Seed commercial SMRITI Retail OS editions, default entitlements, and heartbeat columns.
-- Preserves all PrathamOne EduOS editions, policies, and licensing flows unchanged.

INSERT OR IGNORE INTO products (name, slug, description, price, billing_period, status)
VALUES ('SMRITI Retail OS', 'smriti-retail-os', 'SMRITI retail operations platform', 0, 'annual', 'active');

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'single_computer', 'Single Computer',
       'Standalone single-PC retail billing edition (1 terminal, 1 branch, local-only access).', 'active'
FROM products
WHERE slug = 'smriti-retail-os';

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'store_server', 'Store Server',
       'Multi-counter store server edition (up to 5 terminals, 1 branch, LAN and secure remote WAN access).', 'active'
FROM products
WHERE slug = 'smriti-retail-os';

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'enterprise', 'Enterprise',
       'Multi-branch enterprise retail edition (up to 25 terminals, 10 branches, WAN access, strict offline override eligible).', 'active'
FROM products
WHERE slug = 'smriti-retail-os';

-- Enforce 30-day offline grace window in edition license policy JSON while keeping schema grace check valid (0..30).
INSERT OR IGNORE INTO product_edition_license_policies
  (edition_id, subscription_grace_days, rollout_stage, evaluation_policy_json)
SELECT e.id, 30, 'enforced',
       CASE e.code
         WHEN 'single_computer' THEN '{"max_terminals":1,"branches":1,"wan_access":false,"strict_offline_override_allowed":false,"offline_grace_days":30,"allow_dashboard":true,"allow_read_only_records":true,"allow_reports":true,"allow_backups":true,"allow_exports":true,"locked_modules":["billing","pos","sales_write"]}'
         WHEN 'store_server'    THEN '{"max_terminals":5,"branches":1,"wan_access":true,"strict_offline_override_allowed":false,"offline_grace_days":30,"allow_dashboard":true,"allow_read_only_records":true,"allow_reports":true,"allow_backups":true,"allow_exports":true,"locked_modules":["billing","pos","sales_write"]}'
         WHEN 'enterprise'      THEN '{"max_terminals":25,"branches":10,"wan_access":true,"strict_offline_override_allowed":true,"offline_grace_days":30,"allow_dashboard":true,"allow_read_only_records":true,"allow_reports":true,"allow_backups":true,"allow_exports":true,"locked_modules":["billing","pos","sales_write"]}'
       END
FROM product_editions e
JOIN products p ON p.id = e.product_id
WHERE p.slug = 'smriti-retail-os'
  AND e.code IN ('single_computer', 'store_server', 'enterprise');

ALTER TABLE license_activations ADD COLUMN last_heartbeat_at TEXT;
ALTER TABLE license_activations ADD COLUMN app_version TEXT;
