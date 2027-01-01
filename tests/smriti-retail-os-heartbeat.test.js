import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { computeLicenseVersion, handleLicenseHeartbeat } from "../functions/api/[[path]].js";

const migration039 = fs.readFileSync(
  new URL("../migrations/0039_smriti_retail_os_commercial_editions.sql", import.meta.url),
  "utf8",
);

function b64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function unb64url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(str.length / 4) * 4, "=");
  return new Uint8Array(Buffer.from(padded, "base64"));
}

async function createEd25519SignerHarness() {
  const keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const keyId = "smriti-test-ed25519-k1";
  const signer = {
    calls: 0,
    async fetch(req) {
      this.calls += 1;
      const body = await req.json();
      assert.equal(body.algorithm, "Ed25519");
      assert.equal(body.key_id, keyId);
      const sig = new Uint8Array(
        await crypto.subtle.sign({ name: "Ed25519" }, keyPair.privateKey, unb64url(body.payload)),
      );
      return new Response(JSON.stringify({ key_id: keyId, signature: b64url(sig) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  };
  return {
    keyId,
    publicKey: keyPair.publicKey,
    publicKeysJson: JSON.stringify({ [keyId]: b64url(rawPub) }),
    signer,
  };
}

function createMockDb({ license, activation, entitlements = [], policy = null }) {
  const artifacts = [];
  const heartbeatUpdates = [];

  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...params) {
        args = params;
        return stmt;
      },
      async first() {
        if (sql.includes("FROM licenses l")) {
          const target = args[0];
          if (license && (String(license.id) === String(target) || license.serial_number === target)) {
            return { ...license };
          }
          return null;
        }
        if (sql.includes("FROM license_activations")) {
          const [licId, devId] = args;
          if (activation && activation.license_id === licId && activation.installation_id === devId) {
            return { ...activation };
          }
          return null;
        }
        if (sql.includes("FROM product_edition_license_policies")) {
          return policy;
        }
        if (sql.includes("rate_limits")) {
          return null;
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM license_entitlements")) {
          return { results: entitlements.map((e) => ({ ...e })) };
        }
        return { results: [] };
      },
      async run() {
        if (sql.includes("UPDATE license_activations")) {
          heartbeatUpdates.push({
            last_heartbeat_at: args[0],
            last_seen_at: args[1],
            app_version: args[2],
            activation_id: args[3],
          });
          return { meta: { changes: 1 } };
        }
        if (sql.includes("INSERT INTO license_artifacts")) {
          artifacts.push({
            document_id: args[0],
            license_id: args[1],
            installation_id: args[2],
            activation_identifier: args[3],
            key_id: args[4],
            payload: args[5],
            signature: args[6],
            issued_at: args[7],
          });
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      },
    };
    return stmt;
  };

  return { DB: { prepare }, artifacts, heartbeatUpdates };
}

function makeHeartbeatRequest(payload) {
  return new Request("https://smritisys.com/api/license/heartbeat", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "127.0.0.1" },
    body: JSON.stringify(payload),
  });
}

test("migration 0039 seeds smriti-retail-os editions, entitlements, and heartbeat columns", () => {
  for (const code of ["single_computer", "store_server", "enterprise"]) {
    assert.match(migration039, new RegExp(`'${code}'`));
  }
  assert.match(migration039, /"max_terminals":1.*"wan_access":false/);
  assert.match(migration039, /"max_terminals":5.*"wan_access":true/);
  assert.match(migration039, /"max_terminals":25.*"branches":10.*"strict_offline_override_allowed":true/);
  assert.match(migration039, /ALTER TABLE license_activations ADD COLUMN last_heartbeat_at TEXT/);
  assert.match(migration039, /ALTER TABLE license_activations ADD COLUMN app_version TEXT/);
});

test("heartbeat returns ACTIVE, updates D1 heartbeat metadata, and skips re-signing when unchanged", async () => {
  const harness = await createEd25519SignerHarness();
  const license = {
    id: 101,
    customer_id: 1,
    product_id: 2,
    serial_number: "SMR-LIC-00000101",
    offline_validity_days: 30,
    status: "ACTIVE",
    starts_at: "2026-01-01",
    expires_at: "2028-12-31",
    seats: 5,
    organization_id: 10,
    product_code: "smriti-retail-os",
    billing_period: "annual",
    edition_id: 20,
    edition_code: "store_server",
  };
  const entitlements = [
    { entitlement_key: "company.binding", value_type: "text", value_text: "COMP-001", value_number: null },
    { entitlement_key: "max_terminals", value_type: "number", value_text: null, value_number: 5 },
  ];
  const parsedMap = {
    "company.binding": { key: "company.binding", value: "COMP-001" },
    max_terminals: { key: "max_terminals", value: 5 },
  };
  const currentVersion = await computeLicenseVersion(license, parsedMap);
  const mock = createMockDb({
    license,
    entitlements,
    activation: {
      id: 501,
      license_id: 101,
      installation_id: "a".repeat(64),
      activation_identifier: "11111111-1111-1111-1111-111111111111",
      status: "active",
      review_status: "cleared",
    },
  });

  const env = {
    DB: mock.DB,
    LICENSE_SIGNER: harness.signer,
    LICENSE_ACTIVE_KEY_ID: harness.keyId,
    LICENSE_SIGNING_PUBLIC_KEYS: harness.publicKeysJson,
  };
  const res = await handleLicenseHeartbeat(
    makeHeartbeatRequest({
      license_id: 101,
      device_id: "a".repeat(64),
      product_code: "smriti-retail-os",
      app_version: "6.99.33",
      current_license_version: currentVersion,
    }),
    env,
    null,
  );
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.status, "ACTIVE");
  assert.equal(data.license_artifact, undefined);
  assert.equal(harness.signer.calls, 0);
  assert.ok(Date.parse(data.server_utc));
  assert.equal(mock.heartbeatUpdates.length, 1);
  assert.equal(mock.heartbeatUpdates[0].app_version, "6.99.33");
});

test("heartbeat returns UPGRADED with valid Ed25519-signed artifact when entitlements change", async () => {
  const harness = await createEd25519SignerHarness();
  const license = {
    id: 102,
    customer_id: 1,
    product_id: 2,
    serial_number: "SMR-LIC-00000102",
    offline_validity_days: 30,
    status: "ACTIVE",
    starts_at: "2026-01-01",
    expires_at: "2028-12-31",
    seats: 25,
    organization_id: 10,
    product_code: "smriti-retail-os",
    billing_period: "annual",
    edition_id: 21,
    edition_code: "enterprise",
  };
  const mock = createMockDb({
    license,
    entitlements: [
      { entitlement_key: "company.binding", value_type: "text", value_text: "COMP-002", value_number: null },
      { entitlement_key: "max_terminals", value_type: "number", value_text: null, value_number: 25 },
    ],
    activation: {
      id: 502,
      license_id: 102,
      installation_id: "b".repeat(64),
      activation_identifier: "22222222-2222-2222-2222-222222222222",
      status: "active",
      review_status: "cleared",
    },
    policy: {
      subscription_grace_days: 30,
      rollout_stage: "enforced",
      evaluation_policy_json: '{"offline_grace_days":30}',
    },
  });

  const env = {
    DB: mock.DB,
    LICENSE_SIGNER: harness.signer,
    LICENSE_ACTIVE_KEY_ID: harness.keyId,
    LICENSE_SIGNING_PUBLIC_KEYS: harness.publicKeysJson,
  };
  const res = await handleLicenseHeartbeat(
    makeHeartbeatRequest({
      license_id: 102,
      device_id: "b".repeat(64),
      product_code: "smriti-retail-os",
      app_version: "6.99.33",
      current_license_version: "outdated-version-hash",
    }),
    env,
    null,
  );
  const rawText = await res.text();
  const data = JSON.parse(rawText);
  assert.equal(res.status, 200);
  assert.equal(data.status, "UPGRADED");
  assert.equal(harness.signer.calls, 1);
  assert.equal(mock.artifacts.length, 1);
  assert.doesNotMatch(rawText, /privateKey|pkcs8|BEGIN PRIVATE/i);

  const payloadBytes = unb64url(data.license_artifact.payload);
  const sigBytes = unb64url(data.license_artifact.signature);
  const verified = await crypto.subtle.verify({ name: "Ed25519" }, harness.publicKey, sigBytes, payloadBytes);
  assert.equal(verified, true);
  const decoded = JSON.parse(Buffer.from(payloadBytes).toString("utf8"));
  assert.equal(decoded.product_code, "smriti-retail-os");
  assert.equal(decoded.edition, "enterprise");
  assert.equal(decoded.entitlements.max_terminals, 25);
});

test("heartbeat returns REVOKED and blocks cross-product or unbound device mismatches", async () => {
  const harness = await createEd25519SignerHarness();
  const envBase = {
    LICENSE_SIGNER: harness.signer,
    LICENSE_ACTIVE_KEY_ID: harness.keyId,
    LICENSE_SIGNING_PUBLIC_KEYS: harness.publicKeysJson,
  };

  // REVOKED activation
  const revokedMock = createMockDb({
    license: {
      id: 103,
      status: "ACTIVE",
      starts_at: "2026-01-01",
      expires_at: "2028-12-31",
      product_code: "smriti-retail-os",
      organization_id: 10,
    },
    activation: {
      id: 503,
      license_id: 103,
      installation_id: "c".repeat(64),
      activation_identifier: "33333333-3333-3333-3333-333333333333",
      status: "revoked",
    },
  });
  const revRes = await handleLicenseHeartbeat(
    makeHeartbeatRequest({ license_id: 103, device_id: "c".repeat(64), product_code: "smriti-retail-os" }),
    { DB: revokedMock.DB, ...envBase },
    null,
  );
  assert.equal(revRes.status, 200);
  assert.equal((await revRes.json()).status, "REVOKED");

  // Cross-product mismatch (prathamone-eduos license called as smriti-retail-os)
  const crossMock = createMockDb({
    license: {
      id: 104,
      status: "ACTIVE",
      starts_at: "2026-01-01",
      expires_at: "2028-12-31",
      product_code: "prathamone-eduos",
      organization_id: 10,
    },
    activation: null,
  });
  const crossRes = await handleLicenseHeartbeat(
    makeHeartbeatRequest({ license_id: 104, device_id: "d".repeat(64), product_code: "smriti-retail-os" }),
    { DB: crossMock.DB, ...envBase },
    null,
  );
  assert.equal(crossRes.status, 403);
  assert.equal((await crossRes.json()).code, "PRODUCT_CODE_MISMATCH");

  // Unbound device_id rejected
  const unboundMock = createMockDb({
    license: {
      id: 105,
      status: "ACTIVE",
      starts_at: "2026-01-01",
      expires_at: "2028-12-31",
      product_code: "smriti-retail-os",
      organization_id: 10,
    },
    activation: {
      id: 505,
      license_id: 105,
      installation_id: "e".repeat(64),
      status: "active",
    },
  });
  const unboundRes = await handleLicenseHeartbeat(
    makeHeartbeatRequest({ license_id: 105, device_id: "f".repeat(64), product_code: "smriti-retail-os" }),
    { DB: unboundMock.DB, ...envBase },
    null,
  );
  assert.equal(unboundRes.status, 403);
  assert.equal((await unboundRes.json()).code, "DEVICE_NOT_BOUND");
});
