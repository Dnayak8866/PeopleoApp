import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { AuthUser } from './auth-user';

/**
 * Record-level access rules shared by controllers.
 *
 * Rules of thumb used across the API:
 *  - The tenant is always `user.companyId` (from the database). A company id sent by the client is only ever
 *    compared against it; a mismatch is a 403.
 *  - A resource id that belongs to another company is reported as 404, never 403, so ids cannot be enumerated.
 */
@Injectable()
export class TenantAccessService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  /**
   * Accepts an optional company id supplied by the client and rejects it unless it is the caller's own.
   * Returns the caller's company id for convenient use: `const companyId = this.tenant.company(user, query.companyId)`.
   */
  company(user: AuthUser, supplied?: unknown): number {
    if (supplied !== undefined && supplied !== null && supplied !== '') {
      const n = Number(supplied);
      if (!Number.isInteger(n) || n !== user.companyId) {
        throw new ForbiddenException(
          'Access to another company is not allowed',
        );
      }
    }
    return user.companyId;
  }

  /**
   * The caller may act on `employeeId` if it is themselves, or if they are an admin and the employee belongs to
   * their company. Anyone else gets 403 (employees) or 404 (admins asking about another company's employee).
   */
  async employee(user: AuthUser, employeeId: unknown): Promise<number> {
    const id = Number(employeeId);
    if (!Number.isInteger(id) || id <= 0)
      throw new BadRequestException('A valid employee id is required');
    if (id === user.id) return id;
    if (!user.isAdmin)
      throw new ForbiddenException('You can only access your own records');

    const target = await this.users.findOne({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!target || target.companyId !== user.companyId)
      throw new NotFoundException('Employee not found');
    return id;
  }

  /** The id supplied by the client must be the caller's own (or absent). Returns the caller's id. */
  self(user: AuthUser, supplied?: unknown): number {
    if (
      supplied !== undefined &&
      supplied !== null &&
      supplied !== '' &&
      Number(supplied) !== user.id
    ) {
      throw new ForbiddenException('You can only act on your own account');
    }
    return user.id;
  }
}
