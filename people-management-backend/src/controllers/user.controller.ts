import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, Query } from '@nestjs/common';
import { UserService } from '../services/user.service';
import { DepartmentService } from '../services/department.service';
import { DesignationService } from '../services/designation.service';
import { ShiftTimingService } from '../services/shift-timing.service';
import { UserDto } from '../dto/user.dto';
import { ApiBody, ApiTags, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('User')
@ApiBearerAuth('access-token')
@Controller('user')
export class UserController {
  constructor(
    private userService: UserService,
    private tenant: TenantAccessService,
    private departments: DepartmentService,
    private designations: DesignationService,
    private shifts: ShiftTimingService,
  ) {}

  /** Department / designation / shift ids come from the client; they must belong to the caller's company. */
  private async assertMasterDataInCompany(dto: Partial<UserDto>, companyId: number): Promise<void> {
    if (dto?.department_id != null) await this.departments.findOne(Number(dto.department_id), companyId);
    if (dto?.designation_id != null) await this.designations.findOne(Number(dto.designation_id), companyId);
    if (dto?.shift_id != null) await this.shifts.findOne(Number(dto.shift_id), companyId);
  }

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create an employee in the caller\'s company (admin only)' })
  @ApiBody({ type: UserDto })
  async create(@CurrentUser() user: AuthUser, @Body() dto: UserDto) {
    this.tenant.company(user, dto?.company_id); // a different company id is rejected; the token decides
    await this.assertMasterDataInCompany(dto, user.companyId);
    return this.userService.create(user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Get()
  @ApiOperation({ summary: 'List the caller\'s company employees (admin only). All of them unless `limit` is given' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Page size, 1-500' })
  @ApiQuery({ name: 'offset', required: false, type: Number, description: 'Rows to skip (with limit)' })
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('offset', new ParseIntPipe({ optional: true })) offset?: number,
  ) {
    return this.userService.findAll(user.companyId, limit, offset);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an employee: yourself, or (admin) anyone in your company' })
  @ApiParam({ name: 'id', type: Number, description: 'User ID' })
  async findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.tenant.employee(user, id);
    return this.userService.findOne(id, user.companyId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update an employee: an admin can change anything in their company; an employee can edit only their own personal details',
  })
  @ApiParam({ name: 'id', type: Number, description: 'User ID' })
  @ApiBody({ type: UserDto })
  async update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UserDto) {
    await this.tenant.employee(user, id);
    if (user.isAdmin) await this.assertMasterDataInCompany(dto, user.companyId);
    return this.userService.update(id, user.companyId, dto, user.isAdmin);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete (deactivate) an employee of the caller\'s company (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'User ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.userService.remove(id, user.companyId, user.id);
  }
}
