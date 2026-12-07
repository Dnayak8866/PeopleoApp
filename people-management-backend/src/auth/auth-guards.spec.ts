import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { isAdminRole } from './auth-user';

const contextFor = (req: any): ExecutionContext =>
  ({
    getHandler: () => 'handler',
    getClass: () => 'class',
    switchToHttp: () => ({ getRequest: () => req }),
  }) as unknown as ExecutionContext;

const reflectorWith = (meta: Record<string, unknown>): Reflector =>
  ({ getAllAndOverride: (key: string) => meta[key] }) as unknown as Reflector;

describe('JwtAuthGuard', () => {
  const dbUser = {
    id: 7,
    companyId: 3,
    roleId: 2,
    isActive: true,
    isDeleted: false,
    role: { roleName: 'Employee' },
  };
  let verifyAsync: jest.Mock;
  let getOne: jest.Mock;
  let guard: JwtAuthGuard;

  const build = (meta: Record<string, unknown> = {}) => {
    verifyAsync = jest.fn().mockResolvedValue({ sub: 7 });
    getOne = jest.fn().mockResolvedValue(dbUser);
    const qb: any = { leftJoinAndSelect: () => qb, where: () => qb, getOne };
    const repo: any = { createQueryBuilder: () => qb };
    return new JwtAuthGuard(
      reflectorWith(meta),
      { verifyAsync } as unknown as JwtService,
      repo,
    );
  };

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'unit-test-secret';
    guard = build();
  });

  it('refuses to start without JWT_ACCESS_SECRET (fail closed)', () => {
    delete process.env.JWT_ACCESS_SECRET;
    expect(() => build()).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('lets @Public() routes through without a token', async () => {
    guard = build({ [IS_PUBLIC_KEY]: true });
    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(
      true,
    );
    expect(verifyAsync).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'Bearer', 'Basic abc', 'bearer abc', 123])(
    'rejects a missing or malformed header (%p)',
    async (header) => {
      await expect(
        guard.canActivate(contextFor({ headers: { authorization: header } })),
      ).rejects.toThrow(UnauthorizedException);
    },
  );

  it('verifies with the access secret, never the default one, and builds req.user from the database row', async () => {
    const req: any = { headers: { authorization: 'Bearer abc.def.ghi' } };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(verifyAsync).toHaveBeenCalledWith('abc.def.ghi', {
      secret: 'unit-test-secret',
    });
    expect(req.user).toEqual({
      id: 7,
      companyId: 3,
      roleId: 2,
      roleName: 'Employee',
      isAdmin: false,
    });
  });

  it('treats the role "Admin" case-insensitively as an administrator', async () => {
    getOne.mockResolvedValue({ ...dbUser, role: { roleName: ' ADMIN ' } });
    const req: any = { headers: { authorization: 'Bearer t' } };
    await guard.canActivate(contextFor(req));
    expect(req.user.isAdmin).toBe(true);
  });

  it('ignores any role or company in the token payload', async () => {
    verifyAsync.mockResolvedValue({
      sub: 7,
      roleName: 'Admin',
      companyId: 999,
    });
    const req: any = { headers: { authorization: 'Bearer t' } };
    await guard.canActivate(contextFor(req));
    expect(req.user.companyId).toBe(3);
    expect(req.user.isAdmin).toBe(false);
  });

  it('rejects an invalid or expired token', async () => {
    verifyAsync.mockRejectedValue(new Error('jwt expired'));
    await expect(
      guard.canActivate(contextFor({ headers: { authorization: 'Bearer t' } })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it.each([undefined, null, 0, -1, 'abc', 1.5, {}])(
    'rejects a token whose subject is not a positive integer (%p)',
    async (sub) => {
      verifyAsync.mockResolvedValue({ sub });
      await expect(
        guard.canActivate(
          contextFor({ headers: { authorization: 'Bearer t' } }),
        ),
      ).rejects.toThrow(UnauthorizedException);
      expect(getOne).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['unknown user', null],
    ['deleted user', { ...dbUser, isDeleted: true }],
    ['inactive user', { ...dbUser, isActive: false }],
    ['user without a company', { ...dbUser, companyId: null }],
  ])('rejects a %s', async (_label, row) => {
    getOne.mockResolvedValue(row);
    await expect(
      guard.canActivate(contextFor({ headers: { authorization: 'Bearer t' } })),
    ).rejects.toThrow(UnauthorizedException);
  });
});

describe('RolesGuard', () => {
  const user = (roleName: string) => ({
    user: {
      id: 1,
      companyId: 1,
      roleId: 1,
      roleName,
      isAdmin: isAdminRole(roleName),
    },
  });

  it('allows any authenticated user when no role is required', () => {
    const guard = new RolesGuard(reflectorWith({}));
    expect(guard.canActivate(contextFor(user('Employee')))).toBe(true);
  });

  it('allows @Public() routes', () => {
    const guard = new RolesGuard(
      reflectorWith({ [IS_PUBLIC_KEY]: true, [ROLES_KEY]: ['Admin'] }),
    );
    expect(guard.canActivate(contextFor({}))).toBe(true);
  });

  it('allows a matching role (case-insensitive) and forbids others', () => {
    const guard = new RolesGuard(reflectorWith({ [ROLES_KEY]: ['Admin'] }));
    expect(guard.canActivate(contextFor(user('admin')))).toBe(true);
    expect(() => guard.canActivate(contextFor(user('Employee')))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(contextFor(user('')))).toThrow(
      ForbiddenException,
    );
  });

  it('refuses a role-protected route when nobody is authenticated', () => {
    const guard = new RolesGuard(reflectorWith({ [ROLES_KEY]: ['Admin'] }));
    expect(() => guard.canActivate(contextFor({}))).toThrow(
      UnauthorizedException,
    );
  });
});

describe('isAdminRole', () => {
  it.each([
    ['Admin', true],
    ['admin', true],
    [' ADMIN ', true],
    ['Employee', false],
    ['', false],
    [undefined, false],
    [null, false],
  ])('%p -> %p', (name, expected) =>
    expect(isAdminRole(name as any)).toBe(expected),
  );
});
