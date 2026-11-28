import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

const PASSWORD = 'correct-horse';
const GENERIC = 'Invalid phone number or password';

describe('AuthService credential checks', () => {
  let users: {
    findByPhone: jest.Mock;
    findOneWithPassword: jest.Mock;
    updatePassword: jest.Mock;
  };
  let service: AuthService;
  let hash: string;

  const makeUser = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    phoneNumber: '9876543216',
    companyId: 1,
    isActive: true,
    isDeleted: false,
    password: hash,
    ...overrides,
  });

  beforeAll(async () => {
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    hash = await bcrypt.hash(PASSWORD, 4);
  });

  beforeEach(() => {
    users = {
      findByPhone: jest.fn(),
      findOneWithPassword: jest.fn(),
      updatePassword: jest.fn().mockResolvedValue(undefined),
    };
    const none = {} as never;
    service = new AuthService(
      new JwtService({}),
      users as never,
      none,
      none,
      none,
      none,
      none,
      none,
    );
  });

  describe('login', () => {
    it('accepts the correct password for a bcrypt-hashed account and does not rewrite the hash', async () => {
      users.findByPhone.mockResolvedValue(makeUser());
      const result = await service.login('9876543216', PASSWORD);
      expect(result.accessToken).toEqual(expect.any(String));
      expect(result.refreshToken).toEqual(expect.any(String));
      expect(users.updatePassword).not.toHaveBeenCalled();
    });

    it('rejects a wrong password with the generic message', async () => {
      users.findByPhone.mockResolvedValue(makeUser());
      await expect(
        service.login('9876543216', 'wrong-password'),
      ).rejects.toThrow(new UnauthorizedException(GENERIC));
    });

    it('rejects an unknown phone number with the same generic message', async () => {
      users.findByPhone.mockResolvedValue(null);
      await expect(service.login('0000000000', PASSWORD)).rejects.toThrow(
        new UnauthorizedException(GENERIC),
      );
    });

    it.each([undefined, null, '', 123, {}, ['x']])(
      'rejects a missing or non-string password (%p)',
      async (bad) => {
        users.findByPhone.mockResolvedValue(makeUser());
        await expect(service.login('9876543216', bad as never)).rejects.toThrow(
          UnauthorizedException,
        );
        expect(users.updatePassword).not.toHaveBeenCalled();
      },
    );

    it.each([undefined, null, ''])(
      'rejects accounts that have no password set (%p)',
      async (stored) => {
        users.findByPhone.mockResolvedValue(makeUser({ password: stored }));
        await expect(service.login('9876543216', PASSWORD)).rejects.toThrow(
          UnauthorizedException,
        );
        await expect(service.login('9876543216', '')).rejects.toThrow(
          UnauthorizedException,
        );
      },
    );

    it('rejects inactive and deleted accounts even with the right password', async () => {
      users.findByPhone.mockResolvedValue(makeUser({ isActive: false }));
      await expect(service.login('9876543216', PASSWORD)).rejects.toThrow(
        new UnauthorizedException(GENERIC),
      );
      users.findByPhone.mockResolvedValue(makeUser({ isDeleted: true }));
      await expect(service.login('9876543216', PASSWORD)).rejects.toThrow(
        new UnauthorizedException(GENERIC),
      );
    });

    it('rejects a non-string phone number without querying the database', async () => {
      await expect(
        service.login({ $ne: '' } as never, PASSWORD),
      ).rejects.toThrow(UnauthorizedException);
      expect(users.findByPhone).not.toHaveBeenCalled();
    });

    describe('legacy plaintext passwords', () => {
      it('accepts the right plaintext password once and replaces it with a bcrypt hash', async () => {
        users.findByPhone.mockResolvedValue(makeUser({ password: PASSWORD }));
        await service.login('9876543216', PASSWORD);

        expect(users.updatePassword).toHaveBeenCalledTimes(1);
        const [id, stored] = users.updatePassword.mock.calls[0];
        expect(id).toBe(7);
        expect(stored).not.toBe(PASSWORD);
        expect(stored).toMatch(/^\$2[aby]\$\d{2}\$/);
        await expect(bcrypt.compare(PASSWORD, stored)).resolves.toBe(true);
      });

      it('rejects a wrong password and leaves the stored value untouched', async () => {
        users.findByPhone.mockResolvedValue(makeUser({ password: PASSWORD }));
        await expect(
          service.login('9876543216', PASSWORD + 'x'),
        ).rejects.toThrow(UnauthorizedException);
        await expect(
          service.login('9876543216', PASSWORD.slice(0, -1)),
        ).rejects.toThrow(UnauthorizedException);
        expect(users.updatePassword).not.toHaveBeenCalled();
      });
    });
  });

  describe('resetPassword', () => {
    it('changes the password when the current one is correct (bcrypt)', async () => {
      users.findOneWithPassword.mockResolvedValue(makeUser());
      await expect(
        service.resetPassword(7, PASSWORD, 'brand-new-pass'),
      ).resolves.toEqual({
        message: 'Password reset successfully',
      });
      const [, stored] = users.updatePassword.mock.calls[0];
      await expect(bcrypt.compare('brand-new-pass', stored)).resolves.toBe(
        true,
      );
    });

    it('accepts a legacy plaintext current password', async () => {
      users.findOneWithPassword.mockResolvedValue(
        makeUser({ password: PASSWORD }),
      );
      await expect(
        service.resetPassword(7, PASSWORD, 'brand-new-pass'),
      ).resolves.toBeDefined();
      expect(users.updatePassword).toHaveBeenCalledTimes(1);
    });

    it('rejects a wrong current password', async () => {
      users.findOneWithPassword.mockResolvedValue(makeUser());
      await expect(
        service.resetPassword(7, 'nope', 'brand-new-pass'),
      ).rejects.toThrow(BadRequestException);
      expect(users.updatePassword).not.toHaveBeenCalled();
    });

    it('rejects a too-short or non-string new password', async () => {
      users.findOneWithPassword.mockResolvedValue(makeUser());
      await expect(service.resetPassword(7, PASSWORD, '123')).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.resetPassword(7, PASSWORD, { x: 1 } as never),
      ).rejects.toThrow(BadRequestException);
      expect(users.updatePassword).not.toHaveBeenCalled();
    });
  });
});
