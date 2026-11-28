import { Injectable, UnauthorizedException, BadRequestException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes, timingSafeEqual } from 'crypto';
import { PASSWORD_SALT_ROUNDS, UserService } from '../services/user.service';
import { CompanyService } from '../services/company.service';
import { RoleService } from '../services/role.service';
import { DepartmentService } from '../services/department.service';
import { DesignationService } from '../services/designation.service';
import { LeaveTypeService } from '../services/leave-type.service';
import { ShiftTimingService } from '../services/shift-timing.service';
import { LoginResponseDto, UserDetailsDto } from '../dto/login.dto';
import { HomePageDetailsDto, CompanyDetailsDto, MasterDataDto } from '../dto/home-page.dto';

// One message for every login failure so the API doesn't reveal which phone numbers exist.
const INVALID_CREDENTIALS = 'Invalid phone number or password';

// Matches a bcrypt hash ($2a$/$2b$/$2y$ + cost + 53 chars). Anything else in the column is legacy plaintext.
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

// Compared against when the phone number is unknown, so response time doesn't reveal whether an account exists.
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), PASSWORD_SALT_ROUNDS);

@Injectable()
export class AuthService {
  constructor(
    private jwtService: JwtService,
    private usersService: UserService,
    private companyService: CompanyService,
    private roleService: RoleService,
    private departmentService: DepartmentService,
    private designationService: DesignationService,
    private leaveTypeService: LeaveTypeService,
    private shiftTimingService: ShiftTimingService,
  ) { }

  /**
   * Compares a candidate password with the stored value.
   * - bcrypt hash  -> bcrypt.compare
   * - anything else -> legacy plaintext from before passwords were hashed (compared in constant time)
   * Missing / non-string / empty candidates and accounts without a stored password never match.
   */
  private async matchesStoredPassword(
    candidate: unknown,
    stored: string | null | undefined,
  ): Promise<{ matches: boolean; isLegacyPlaintext: boolean }> {
    if (typeof candidate !== 'string' || candidate.length === 0 || !stored) {
      return { matches: false, isLegacyPlaintext: false };
    }
    if (BCRYPT_HASH.test(stored)) {
      return { matches: await bcrypt.compare(candidate, stored), isLegacyPlaintext: false };
    }
    const a = Buffer.from(candidate);
    const b = Buffer.from(stored);
    return { matches: a.length === b.length && timingSafeEqual(a, b), isLegacyPlaintext: true };
  }

  async validatePassword(user: { id: number; password?: string | null }, password: unknown) {
    const { matches, isLegacyPlaintext } = await this.matchesStoredPassword(password, user.password);
    if (!matches) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (isLegacyPlaintext) {
      // Transparent migration: replace the plaintext value with a bcrypt hash after a successful login.
      await this.usersService.updatePassword(
        user.id,
        await bcrypt.hash(password as string, PASSWORD_SALT_ROUNDS),
      );
    }
    return true;
  }

  async validateUser(phone: string, password: string) {
    const user = typeof phone === 'string' ? await this.usersService.findByPhone(phone) : null;
    if (!user) {
      await bcrypt.compare(typeof password === 'string' ? password : '', DUMMY_HASH); // equalise timing
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    await this.validatePassword(user, password);

    if (user.isDeleted || !user.isActive) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    return user;
  }

  generateRefreshToken(phone: string, userId: number, companyId: number) {
    const payload = { sub: userId, phone: phone, companyId: companyId };
    const refreshToken = this.jwtService.sign(
      payload,
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: '1D',
      }
    );
    return refreshToken;
  }

  generateAccessToken(refreshToken: string) {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
      const accessToken = this.jwtService.sign(
        { sub: payload.sub, companyId: payload.companyId },
        {
          secret: process.env.JWT_ACCESS_SECRET,
          expiresIn: '1D',
        }
      );

      return accessToken;
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        throw new UnauthorizedException('Refresh token has expired');
      }
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  private mapUserToDto(user: any): UserDetailsDto {
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      roleId: user.roleId,
      departmentId: user.departmentId,
      designationId: user.designationId,
      employeeCode: user.employeeCode,
      companyId: user.companyId,
      avatar: user.avatar || null,
    };
  }

  async login(phone: string, password: string): Promise<LoginResponseDto> {
    const user = await this.validateUser(phone, password);
    const refreshToken = this.generateRefreshToken(user.phoneNumber, user.id, user.companyId);
    const accessToken = this.generateAccessToken(refreshToken);
    return {
      refreshToken,
      accessToken,
    };
  }

  async getHomePageDetails(userId: number, companyId: number): Promise<HomePageDetailsDto> {
    try {
      // All independent reads, fetched concurrently (a missing user still fails the whole call with 404).
      const [user, company, roles, departments, designations, leaveTypes, shiftTimings] = await Promise.all([
        this.usersService.findOne(userId, companyId),
        this.companyService.findOne(companyId),
        this.roleService.findAll(),
        this.departmentService.findAll(companyId),
        this.designationService.findAll(companyId),
        this.leaveTypeService.findAll(companyId),
        this.shiftTimingService.findAll(companyId),
      ]);

      const companyDetails: CompanyDetailsDto = {
        id: company.id,
        name: company.name,
        email: company.email,
        contactNumber: company.contactNumber,
        address: company.address,
      };

      const masterData: MasterDataDto = {
        roles,
        departments,
        designations,
        leaveTypes,
        shiftTimings,
      };

      return {
        user: this.mapUserToDto(user),
        company: companyDetails,
        masterData,
      };
    } catch (error) {
      console.error('Error fetching home page details:', error);
      throw error;
    }
  }

  async resetPassword(userId: number, currentPassword: string, newPassword: string) {
    if (!userId || !currentPassword || !newPassword) {
      throw new BadRequestException('User ID, current password, and new password are required');
    }
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 6) {
      throw new BadRequestException('New password must be a string of at least 6 characters');
    }

    const user = await this.usersService.findOneWithPassword(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.password) {
      const { matches } = await this.matchesStoredPassword(currentPassword, user.password);
      if (!matches) {
        throw new BadRequestException('Current password does not match');
      }
    }

    const hashedPassword = await bcrypt.hash(newPassword, PASSWORD_SALT_ROUNDS);
    await this.usersService.updatePassword(userId, hashedPassword);

    return { message: 'Password reset successfully' };
  }
}
