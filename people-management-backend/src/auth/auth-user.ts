/** The role name that grants company-administration rights. Compared case-insensitively. */
export const ADMIN_ROLE = 'Admin';

/**
 * The authenticated caller, built by JwtAuthGuard from the **database row** (not from the token), so a stale
 * token can never carry an old role, company or "active" flag.
 *
 * `companyId` is the only source of tenant identity. Never read a company from a query string, path or body.
 */
export interface AuthUser {
  id: number;
  companyId: number;
  roleId: number;
  roleName: string;
  isAdmin: boolean;
}

export const isAdminRole = (roleName: string | null | undefined): boolean =>
  typeof roleName === 'string' &&
  roleName.trim().toLowerCase() === ADMIN_ROLE.toLowerCase();
