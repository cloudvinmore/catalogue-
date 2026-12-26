/**
 * Every internal login can open the catalogue in one tap, and Operations (`ops_staff`) sees no price anywhere.
 * Runs purely offline (no database, no network).
 *
 * Usage:
 *   npx tsx scripts/check-staff-catalogue.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CATALOGUE_REASON, OPS_DUTIES, defaultPermissions, effectivePermissions, opsFunctions, permissionStates, togglePermission, type OpsFunction, type PermissionSet } from '../src/lib/auth/permissions';
import { can } from '../src/lib/auth/roles';
import { canOpen, primaryNav, sideExtraNav, workspaceGroups } from '../src/lib/nav';
import { permissionsSchema } from '../src/lib/validation/employee';
import type { UserRole } from '../src/lib/types';

const load = createRequire(__filename);
load.cache[load.resolve('server-only')] = { exports: {} } as NodeJS.Module;
const { priceAccessFor } = load('../src/lib/price-guard') as typeof import('../src/lib/price-guard');

const profileOf = (role: UserRole, department: string, stored: unknown) => ({ role, department, permissions: effectivePermissions(role, department, stored), dealerSelfApproval: false });

/** A stored row with every selling flag wrongly switched on: none of them may survive for Operations. */
const EVERY_SELLING_FLAG = { view_catalogue: true, view_mrp: true, view_dp: true, manage_customers: true, create_orders: true, manage_products: true, manage_team: true, manage_media: true };
const SELLING: (keyof PermissionSet)[] = ['view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_team', 'manage_media'];

const OPS: { name: OpsFunction; department: string; duties: (typeof OPS_DUTIES)[number][] }[] = [
  { name: 'Dispatch', department: 'Warehouse & Logistics', duties: ['ops_dispatch'] },
  { name: 'Receiving', department: 'Warehouse & Logistics', duties: ['ops_receiving'] },
  { name: 'Warehouse Manager', department: 'Warehouse & Logistics', duties: ['ops_warehouse'] },
  { name: 'Service', department: 'Warehouse & Logistics', duties: ['ops_service'] },
  { name: 'Accounts', department: 'Accounts & Admin', duties: ['ops_accounts'] },
  { name: 'Driver', department: 'Warehouse & Logistics', duties: [] },
  { name: 'Production', department: 'Production', duties: [] },
  { name: 'Support', department: 'Accounts & Admin', duties: [] },
];

const OPEN = ['/catalogue', '/catalogue?brand=vesla', '/promotions', '/products/test-id', '/p/TEST-SKU', '/scan'];
const CLOSED = ['/catalogue/lookbook', '/kiosk', '/customers', '/orders', '/complaints', '/demand', '/admin', '/admin/products', '/admin/promotions', '/team'];

for (const sub of OPS) {
  const stored = { ...EVERY_SELLING_FLAG, ...Object.fromEntries(sub.duties.map((d) => [d, true])) };
  const profile = profileOf('ops_staff', sub.department, stored);
  assert.deepEqual(opsFunctions('ops_staff', sub.department, stored), [sub.name], `${sub.name}: fixture is that sub-role`);

  const dock = primaryNav(profile);
  const hrefs = dock.map((i) => i.href);
  assert.ok(hrefs.includes('/catalogue'), `${sub.name}: Catalogue is in the bottom dock`);
  assert.ok(dock.length <= 5, `${sub.name}: at most five dock tabs`);
  if (sub.name === 'Driver') {
    assert.deepEqual(hrefs, ['/pickup', '/catalogue', '/scan', '/account'], 'Driver dock');
    assert.deepEqual(dock.map((i) => i.label), ['Pickups', 'Catalogue', 'Scan', 'Settings'], 'Driver dock labels');
  }

  for (const href of OPEN) assert.ok(canOpen(profile, href), `${sub.name}: may open ${href}`);
  for (const href of CLOSED) assert.equal(canOpen(profile, href), false, `${sub.name}: may not open ${href}`);

  for (const flag of SELLING) assert.equal(profile.permissions[flag], false, `${sub.name}: ${flag} stays off`);
  assert.equal(priceAccessFor(profile), 'none', `${sub.name}: payloads carry no price`);
  assert.equal(can(profile, 'showroom'), false, `${sub.name}: no shortlist, lookbook or Present mode`);

  const menu = [...sideExtraNav(profile).map((i) => i.href), ...workspaceGroups(profile).flatMap((g) => g.items.map((i) => i.href))];
  assert.ok(menu.includes('/promotions'), `${sub.name}: Promotions is in More`);
  for (const href of menu) assert.ok(canOpen(profile, href), `${sub.name}: More never points at a refused page (${href})`);
}

// Every internal role that can sign in browses the catalogue, whatever its department.
for (const role of ['super_admin', 'manager', 'sales_staff', 'marketing_staff', 'ops_staff'] as const) {
  for (const department of ['Sales & Marketing', 'Warehouse & Logistics', 'Accounts & Admin', 'Production', 'Management']) {
    const profile = profileOf(role, department, defaultPermissions(role));
    assert.equal(profile.permissions.view_catalogue, true, `${role} / ${department}: view_catalogue`);
    assert.ok(canOpen(profile, '/catalogue'), `${role} / ${department}: may open the catalogue`);
  }
}

// The switch cannot be turned off, on screen or in a save.
for (const role of ['manager', 'sales_staff', 'marketing_staff', 'ops_staff'] as const) {
  const state = permissionStates(role, 'Sales & Marketing', { view_catalogue: true }).view_catalogue;
  assert.deepEqual(state, { checked: true, disabled: true, reason: CATALOGUE_REASON }, `${role}: catalogue switch is locked on`);
  assert.equal(permissionStates(role, 'Sales & Marketing', {}).view_catalogue.disabled, false, `${role}: one that is off can be turned back on`);
  assert.equal(permissionsSchema.parse({ view_catalogue: false }).view_catalogue, true, 'a save never turns the catalogue off');
}
assert.equal(permissionsSchema.parse({}).view_catalogue, true, 'an empty save keeps the catalogue on');
assert.equal(togglePermission('ops_staff', 'Warehouse & Logistics', { view_catalogue: true }, 'ops_dispatch', true).view_catalogue, true, 'adding a duty keeps the catalogue');

// The middleware gates nothing on the way to the catalogue.
const middleware = fs.readFileSync(path.join(__dirname, '..', 'src', 'middleware.ts'), 'utf8');
const gates = [...middleware.matchAll(/\{ prefix: '([^']+)', roles:/g)].map((m) => m[1]);
assert.ok(gates.includes('/ops'), 'the gate list was read');
for (const prefix of ['/catalogue', '/promotions', '/products', '/p', '/scan', '/api/search']) assert.equal(gates.includes(prefix), false, `middleware does not gate ${prefix}`);

console.log(`Staff catalogue checks passed: ${OPS.length} Operations sub-roles, catalogue in every dock, no price access.`);
