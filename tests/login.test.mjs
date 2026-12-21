import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { defineTestApp } from "convex-test";
import { runnerImport } from "vite";

const { module: auth } = await runnerImport("./convex/auth.ts", { configFile: false });
const { module: { default: schema } } = await runnerImport("./convex/schema.ts", { configFile: false });
const { api, internal, createTest } = defineTestApp({ schema }).defineModules({ auth });
const credentials = { adminId: "test-admin", password: crypto.randomUUID() };
const profile = { adminId: credentials.adminId, name: "Test Admin", plant: "Test Plant" };
const password = bcrypt.hashSync(credentials.password, 12);

async function setup() {
  const t = createTest();
  await t.run(ctx => ctx.db.insert("admins", { ...profile, password }));
  return t;
}

test("login action verifies a cost-12 password and creates a usable session", async () => {
  const t = await setup();
  const before = Date.now();
  const { sessionToken, expiresAt, ...user } = await t.action(api.auth.login, credentials);
  assert.deepEqual(user, profile);
  const lifetime = 8 * 60 * 60 * 1000;
  assert.ok(expiresAt >= before + lifetime && expiresAt <= Date.now() + lifetime);
  const args = { sessionToken, adminId: profile.adminId };
  assert.deepEqual(await t.query(api.auth.getAdmin, args), profile);
  await t.mutation(api.auth.logout, { sessionToken });
  await assert.rejects(t.query(api.auth.getAdmin, args), /Authentication required/);
});

test("unknown ID and incorrect password both return null without a session", async () => {
  const t = await setup();
  assert.equal(await t.action(api.auth.login, { ...credentials, adminId: "unknown" }), null);
  assert.equal(await t.action(api.auth.login, { ...credentials, password: "incorrect" }), null);
  assert.equal(await t.run(ctx => ctx.db.query("adminSessions").first()), null);
});

test("a password change during verification prevents session creation", async () => {
  const t = await setup();
  const { adminId } = profile;
  const verified = await t.query(internal.auth.getCredentials, { adminId });
  await t.run(ctx => ctx.db.patch(verified.id, { password: bcrypt.hashSync(crypto.randomUUID(), 4) }));
  assert.equal(await t.mutation(internal.auth.createSession, { adminId, ...verified }), null);
  assert.equal(await t.run(ctx => ctx.db.query("adminSessions").first()), null);
});
