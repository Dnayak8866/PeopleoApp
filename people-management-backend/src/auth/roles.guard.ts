import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthUser } from './auth-user';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';

/**
 * Enforces @Roles(...). Runs after JwtAuthGuard (registered after it in AppModule), so `req.user` is already set.
 * A route without @Roles is open to any authenticated user; whether the caller may touch a *specific* record
 * (their own, or one in their company) is checked by TenantAccessService.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets))
      return true;

    const required = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      targets,
    );
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest().user as
      | AuthUser
      | undefined;
    if (!user) throw new UnauthorizedException('Not authenticated');

    const have = (user.roleName ?? '').trim().toLowerCase();
    if (!required.some((r) => r.trim().toLowerCase() === have)) {
      throw new ForbiddenException(
        'You do not have permission to perform this action',
      );
    }
    return true;
  }
}
