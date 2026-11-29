import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { AuthUser, isAdminRole } from './auth-user';
import { IS_PUBLIC_KEY } from './decorators';

const INVALID_TOKEN = 'Invalid or expired token';

/**
 * Global authentication guard.
 *
 * 1. Verifies the access token with JWT_ACCESS_SECRET (never the module's default secret).
 * 2. Loads the user from the database on every request and rejects deleted or inactive accounts, so deactivating
 *    someone takes effect immediately instead of when their token expires.
 * 3. Attaches `req.user` (AuthUser) built from the database row: role and company are never trusted from the token.
 *
 * Routes marked @Public() are skipped.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly secret: string;

  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      // Fail closed: without this, jwt.verify({ secret: undefined }) would fall back to the module default secret.
      throw new Error('JWT_ACCESS_SECRET must be set');
    }
    this.secret = secret;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const header: unknown = req.headers?.['authorization'];
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('No token provided or invalid format');
    }
    const token = header.slice('Bearer '.length).trim();

    let payload: { sub?: unknown };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: this.secret });
    } catch {
      throw new UnauthorizedException(INVALID_TOKEN);
    }

    const id = Number(payload?.sub);
    if (!Number.isInteger(id) || id <= 0)
      throw new UnauthorizedException(INVALID_TOKEN);

    const user = await this.users
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.role', 'r')
      .where('u.id = :id', { id })
      .getOne();

    if (!user || user.isDeleted || !user.isActive || user.companyId == null) {
      throw new UnauthorizedException(INVALID_TOKEN);
    }

    const roleName = user.role?.roleName ?? '';
    const authUser: AuthUser = {
      id: user.id,
      companyId: user.companyId,
      roleId: user.roleId,
      roleName,
      isAdmin: isAdminRole(roleName),
    };
    req.user = authUser;
    return true;
  }
}
