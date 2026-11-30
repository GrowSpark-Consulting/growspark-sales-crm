import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES, hasPermission } from '@growspark/shared';

const ADMIN_ONLY = [PERMISSIONS.USERS_MANAGE, PERMISSIONS.AUDIT_READ, PERMISSIONS.SETTINGS_MANAGE];

describe('ROLE_PERMISSIONS', () => {
  it('gives Admin every permission', () => {
    for (const permission of Object.values(PERMISSIONS)) {
      expect(ROLE_PERMISSIONS[ROLES.ADMIN]).toContain(permission);
    }
  });

  it('gives Staff every permission except users:manage, audit:read, settings:manage', () => {
    for (const permission of ADMIN_ONLY) {
      expect(ROLE_PERMISSIONS[ROLES.STAFF]).not.toContain(permission);
    }
    for (const permission of Object.values(PERMISSIONS)) {
      if (!(ADMIN_ONLY as string[]).includes(permission)) {
        expect(ROLE_PERMISSIONS[ROLES.STAFF]).toContain(permission);
      }
    }
  });
});

describe('hasPermission', () => {
  it('matches ROLE_PERMISSIONS exactly for both roles and every permission', () => {
    for (const role of [ROLES.ADMIN, ROLES.STAFF]) {
      for (const permission of Object.values(PERMISSIONS)) {
        expect(hasPermission(role, permission)).toBe(ROLE_PERMISSIONS[role].includes(permission));
      }
    }
  });
});

describe('ai:use (D112)', () => {
  it('exists, and both Admin and Staff hold it by default', () => {
    expect(PERMISSIONS.AI_USE).toBe('ai:use');
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.AI_USE)).toBe(true);
    expect(hasPermission(ROLES.STAFF, PERMISSIONS.AI_USE)).toBe(true);
  });

  it('takes the permission count from 19 to 20, for Admin; Staff has 17 (the three admin-only ones excluded)', () => {
    expect(Object.values(PERMISSIONS)).toHaveLength(20);
    expect(ROLE_PERMISSIONS[ROLES.ADMIN]).toHaveLength(20);
    expect(ROLE_PERMISSIONS[ROLES.STAFF]).toHaveLength(17);
  });
});
