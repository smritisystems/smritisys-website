-- Seed commercial PrathamOne EduOS editions and clean enforced evaluation policies.

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'starter-campus', 'Starter Campus',
       'Single Windows PC edition up to 250 students with Core, CRM, Fees, Attendance & Vault Backups', 'active'
FROM products
WHERE slug = 'prathamone-eduos';

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'professional-institute', 'Professional Institute',
       'Unlimited students, batches, multi-device campus LAN HTTPS, and all 33 PrathamOne EduOS modules', 'active'
FROM products
WHERE slug = 'prathamone-eduos';

INSERT OR IGNORE INTO product_editions (product_id, code, name, description, status)
SELECT id, 'enterprise-network', 'Enterprise Network',
       'Multi-branch deployment, central rollup, custom templates, off-campus replication & priority SLA', 'active'
FROM products
WHERE slug = 'prathamone-eduos';

INSERT OR IGNORE INTO product_edition_license_policies
  (edition_id, subscription_grace_days, rollout_stage, evaluation_policy_json)
SELECT e.id, 7, 'enforced',
       '{"allow_dashboard":true,"allow_read_only_records":true,"allow_reports":true,"allow_backups":true,"allow_exports":true,"locked_modules":["billing","accounting","payroll"]}'
FROM product_editions e
JOIN products p ON p.id = e.product_id
WHERE p.slug = 'prathamone-eduos'
  AND e.code IN ('starter-campus', 'professional-institute', 'enterprise-network');
