import test from "node:test";
import assert from "node:assert/strict";
import type { Database } from "@globe-hiring/database";
import { buildApp } from "./app.js";
const token = "management-test-token";
const jobId = "00000000-0000-4000-8000-000000000001";
const companyPath = "/api/admin/companies/acme";
const jobPath = `/api/admin/jobs/${jobId}`;
const headers = { "x-admin-token": token };
function stub() {
  let writes = 0;
  const database = { delete: () => { writes++; return { where: () => ({ returning: async () => [{ id: "deleted" }] }) }; } } as unknown as Database;
  return { database, writes: () => writes };
}
test("management mutations require admin token and explicit deletion confirmation", async () => {
  const db = stub(); const app = await buildApp({ database: db.database, adminApiToken: token, logger: false });
  try {
    for (const url of [companyPath, jobPath]) {
      assert.equal((await app.inject({ method: "DELETE", url, payload: { confirmId: "acme" } })).statusCode, 401);
      assert.equal((await app.inject({ method: "DELETE", url, headers, payload: { confirmId: "wrong" } })).statusCode, 400);
    }
    assert.equal((await app.inject({ method: "PATCH", url: companyPath, payload: { name: "Acme" } })).statusCode, 401);
    assert.equal((await app.inject({ method: "PATCH", url: companyPath, headers, payload: { verificationStatus: "verified" } })).statusCode, 400);
    assert.equal(db.writes(), 0);
  } finally { await app.close(); }
});
test("confirmed deletion calls the database for company and job independently", async () => {
  const db = stub(); const app = await buildApp({ database: db.database, adminApiToken: token, logger: false });
  try {
    assert.equal((await app.inject({ method: "DELETE", url: companyPath, headers, payload: { confirmId: "acme" } })).statusCode, 200);
    assert.equal((await app.inject({ method: "DELETE", url: jobPath, headers, payload: { confirmId: jobId } })).statusCode, 200);
    assert.equal(db.writes(), 2);
  } finally { await app.close(); }
});
