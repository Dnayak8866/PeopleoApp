import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { Role } from '../entities/role.entity';
import { UserDetails } from '../entities/user-details.entity';
import { UserDto } from '../dto/user.dto';
import { isAdminRole } from '../auth/auth-user';
import { dateKeyInTz, isDateKey } from '../calendar/company-calendar';

/** A calendar date from the client (`YYYY-MM-DD`, or an ISO string whose date part is used). Never a JS Date: a Date is an instant and shifts by the server's time zone. */
function dateOnly(value: unknown, field: string): string {
  const key = String(value).slice(0, 10);
  if (!isDateKey(key)) throw new BadRequestException(`${field} must be a valid date (YYYY-MM-DD)`);
  return key;
}

export const PASSWORD_SALT_ROUNDS = 10;

/**
 * Fields only an administrator may change on an employee. A non-admin editing their own profile has these silently
 * ignored (the app's Edit Profile form sends the whole record), so nobody can promote themselves, change their
 * login phone number, or move themselves to another department/shift.
 */
const ADMIN_ONLY_FIELDS = [
  'phone_number',
  'department_id',
  'designation_id',
  'shift_id',
  'role_id',
  'joining_date',
] as const;

/**
 * Every method that reads or writes employees takes the caller's `companyId` (from the authenticated user, never
 * from the request). A record in another company is reported as "not found".
 */
@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(UserDetails)
    private readonly userDetailsRepository: Repository<UserDetails>,
    @InjectRepository(Role)
    private readonly roleRepository: Repository<Role>,
  ) { }

  async create(companyId: number, userDto: UserDto): Promise<User> {
    // Store only a bcrypt hash. Without a password the account cannot log in until one is set.
    const hashedPassword = userDto.password
      ? await bcrypt.hash(userDto.password, PASSWORD_SALT_ROUNDS)
      : undefined;
    const now = new Date();

    if (userDto.role_id === undefined || userDto.role_id === null || !(await this.roleRepository.findOneBy({ id: Number(userDto.role_id) }))) {
      throw new BadRequestException('A valid role is required');
    }

    const employeeCode = await this.nextEmployeeCode(companyId);

    const user = this.userRepository.create({
      companyId,
      departmentId: userDto.department_id,
      designationId: userDto.designation_id,
      email: userDto.email,
      employeeCode: employeeCode,
      fullName: userDto.full_name,
      joiningDate: (userDto.joining_date ? dateOnly(userDto.joining_date, 'joining_date') : await this.todayFor(companyId)) as any,
      phoneNumber: userDto.phone_number,
      roleId: userDto.role_id,
      shiftId: userDto.shift_id,
      dob: ((userDto as any).dob ? dateOnly((userDto as any).dob, 'dob') : await this.todayFor(companyId)) as any,
      gender: (userDto as any).gender || 'Male',
      createdAt: now,
      password: hashedPassword,
    });
    let savedUser: User;
    try {
      savedUser = await this.userRepository.save(user);
    } catch (err: any) {
      // unique violation: e-mail already used in this company, or two admins created an employee at the same moment
      if (err?.code === '23505') {
        throw new ConflictException(
          String(err?.detail || err?.constraint || '').includes('email')
            ? 'An employee with this email already exists in your company'
            : 'Could not allocate an employee code, please try again',
        );
      }
      throw err;
    }

    const dto = userDto as any;
    const details = this.userDetailsRepository.create({
      employeeId: savedUser.id,
      profileImage: dto.avatar || '',
      houseNo: dto.house_no || '',
      landmark: dto.area_landmark || '',
      zipCode: dto.zipcode || '',
      city: dto.city || '',
      state: dto.state || '',
      country: dto.country || '',
      aadharNo: dto.aadhar_number || '',
      panNo: dto.pan_number || '',
    });
    await this.userDetailsRepository.save(details);

    return this.findOne(savedUser.id, companyId);
  }

  /**
   * Next code for THIS company: EMP + (highest number already used in the company + 1). Counting rows (the old way)
   * collides as soon as someone is deleted, and the count used to span every company. The unique key is
   * (company_id, employee_code), so a rare race is rejected by the database instead of creating a duplicate.
   */
  /** Today's date in the company's time zone (not the server's). */
  private async todayFor(companyId: number): Promise<string> {
    const [row] = await this.userRepository.query('SELECT timezone FROM companies WHERE company_id = $1', [companyId]);
    return dateKeyInTz(new Date(), row?.timezone || 'Asia/Kolkata');
  }

  private async nextEmployeeCode(companyId: number): Promise<string> {
    const [row] = await this.userRepository.query(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(employee_code, '\\D', '', 'g'), '')::int), 0) AS max
         FROM employees WHERE company_id = $1`,
      [companyId],
    );
    return `EMP${String(Number(row.max) + 1).padStart(3, '0')}`;
  }

  /**
   * Active (non-deleted) employees of one company, ordered by id. Returns everyone unless `limit` is given
   * (optional paging for large companies: `limit` 1-500 and `offset` >= 0).
   */
  async findAll(companyId: number, limit?: number, offset = 0): Promise<User[]> {
    const employees = await this.userRepository.find({
      where: { companyId, isDeleted: false },
      relations: ['role'],
      order: { id: 'ASC' },
      ...(limit !== undefined ? { take: Math.min(Math.max(1, limit), 500), skip: Math.max(0, offset) } : {}),
    });
    if (employees.length === 0) return employees;

    // One query for all details instead of one per employee.
    const details = await this.userDetailsRepository.find({
      where: { employeeId: In(employees.map((e) => e.id)) },
    });
    const byEmployee = new Map(details.map((d) => [d.employeeId, d]));
    for (const emp of employees) {
      const d = byEmployee.get(emp.id);
      if (d) {
        (emp as any).avatar = d.profileImage;
      }
    }
    return employees;
  }

  async findOne(id: number, companyId: number): Promise<User> {
    const employee = await this.userRepository.findOne({
      where: { id, companyId, isDeleted: false },
      relations: ['role'],
    });
    if (!employee) throw new NotFoundException(`User #${id} not found`);

    const details = await this.userDetailsRepository.findOneBy({ employeeId: id });
    if (details) {
      (employee as any).avatar = details.profileImage;
      (employee as any).houseNo = details.houseNo;
      (employee as any).house_no = details.houseNo;
      (employee as any).areaLandmark = details.landmark;
      (employee as any).area_landmark = details.landmark;
      (employee as any).zipcode = details.zipCode;
      (employee as any).zipCode = details.zipCode;
      (employee as any).city = details.city;
      (employee as any).state = details.state;
      (employee as any).country = details.country;
      (employee as any).aadharNo = details.aadharNo;
      (employee as any).aadharNumber = details.aadharNo;
      (employee as any).aadhar_number = details.aadharNo;
      (employee as any).panNo = details.panNo;
      (employee as any).panNumber = details.panNo;
      (employee as any).pan_number = details.panNo;
    }
    return employee;
  }

  /**
   * @param canEditPrivileged true for an administrator of this company; false for an employee editing themselves.
   *   When false, ADMIN_ONLY_FIELDS in the payload are ignored rather than rejected.
   */
  async update(id: number, companyId: number, updateEmployeeDto: UserDto, canEditPrivileged: boolean): Promise<User> {
    const employee = await this.userRepository.findOne({
      where: { id, companyId, isDeleted: false },
      relations: ['role'],
    });
    if (!employee) throw new NotFoundException(`User #${id} not found`);

    const dto = { ...(updateEmployeeDto as any) };
    if (!canEditPrivileged) {
      for (const field of ADMIN_ONLY_FIELDS) delete dto[field];
    }

    // A role change must target an existing role, and must not remove the company's last administrator.
    if (dto.role_id !== undefined && Number(dto.role_id) !== employee.roleId) {
      const newRole = await this.roleRepository.findOneBy({ id: Number(dto.role_id) });
      if (!newRole) throw new BadRequestException('Unknown role');
      if (isAdminRole(employee.role?.roleName) && !isAdminRole(newRole.roleName)) {
        await this.assertAnotherActiveAdmin(companyId, employee.id);
      }
    }

    // Explicitly update fields from DTO (which are in snake_case) to entity properties (camelCase)
    if (dto.full_name !== undefined) employee.fullName = dto.full_name;
    if (dto.phone_number !== undefined) employee.phoneNumber = dto.phone_number;
    if (dto.email !== undefined) employee.email = dto.email;
    if (dto.gender !== undefined) employee.gender = dto.gender;
    if (dto.dob !== undefined) employee.dob = dto.dob ? (dateOnly(dto.dob, 'dob') as any) : null as any;
    if (dto.department_id !== undefined) employee.departmentId = dto.department_id;
    if (dto.designation_id !== undefined) employee.designationId = dto.designation_id;
    if (dto.shift_id !== undefined) employee.shiftId = dto.shift_id;
    if (dto.role_id !== undefined) employee.roleId = Number(dto.role_id);
    if (dto.joining_date !== undefined) employee.joiningDate = dto.joining_date ? (dateOnly(dto.joining_date, 'joining_date') as any) : null as any;

    // `role` was loaded only to read its name; clear it so TypeORM writes `roleId` rather than the stale relation.
    delete (employee as any).role;
    await this.userRepository.save(employee);

    // Find or create UserDetails record
    let details = await this.userDetailsRepository.findOneBy({ employeeId: id });
    if (!details) {
      details = new UserDetails();
      details.employeeId = id;
    }

    if (dto.house_no !== undefined) details.houseNo = dto.house_no;
    if (dto.area_landmark !== undefined) details.landmark = dto.area_landmark;
    if (dto.zipcode !== undefined) details.zipCode = dto.zipcode;
    if (dto.city !== undefined) details.city = dto.city;
    if (dto.state !== undefined) details.state = dto.state;
    if (dto.country !== undefined) details.country = dto.country;
    if (dto.aadhar_number !== undefined) details.aadharNo = dto.aadhar_number;
    if (dto.pan_number !== undefined) details.panNo = dto.pan_number;
    if (dto.avatar !== undefined) details.profileImage = dto.avatar;

    await this.userDetailsRepository.save(details);

    return this.findOne(id, companyId);
  }

  /** Soft-deletes an employee of `companyId`. An administrator cannot delete themselves or the last admin. */
  async remove(id: number, companyId: number, actorId: number): Promise<void> {
    const employee = await this.userRepository.findOne({
      where: { id, companyId, isDeleted: false },
      relations: ['role'],
    });
    if (!employee) {
      throw new NotFoundException(`User #${id} not found`);
    }
    if (employee.id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }
    if (isAdminRole(employee.role?.roleName)) {
      await this.assertAnotherActiveAdmin(companyId, employee.id);
    }
    employee.isDeleted = true;
    delete (employee as any).role;
    await this.userRepository.save(employee);
  }

  /** Throws unless the company would still have an active administrator other than `excludingId`. */
  private async assertAnotherActiveAdmin(companyId: number, excludingId: number): Promise<void> {
    const others = await this.userRepository
      .createQueryBuilder('u')
      .innerJoin('u.role', 'r')
      .where('u.companyId = :companyId', { companyId })
      .andWhere('u.id != :excludingId', { excludingId })
      .andWhere('u.isDeleted = false')
      .andWhere('u.isActive = true')
      .andWhere('LOWER(r.roleName) = :admin', { admin: 'admin' })
      .getCount();
    if (others === 0) {
      throw new BadRequestException('A company must keep at least one active administrator');
    }
  }

  /** For authentication only: loads the user *including* the password column (hidden by default). */
  async findByPhone(phoneNumber: string): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .where('user.phoneNumber = :phoneNumber', { phoneNumber })
      .getOne();
  }

  /** For authentication only: loads the user *including* the password column (hidden by default). */
  async findOneWithPassword(id: number): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .where('user.id = :id', { id })
      .getOne();
  }

  async updatePassword(id: number, hashedPassword: string): Promise<void> {
    const employee = await this.userRepository.findOneBy({ id });
    if (!employee) throw new NotFoundException(`User #${id} not found`);
    employee.password = hashedPassword;
    await this.userRepository.save(employee);
  }
}
