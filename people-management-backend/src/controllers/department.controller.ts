import { Controller, Get, Post, Body, Put, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { DepartmentService } from '../services/department.service';
import { DepartmentDto } from '../dto/department.dto';
import { ApiBody, ApiTags, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('departments')
@Controller('departments')
@ApiBearerAuth('access-token')
export class DepartmentController {
  constructor(
    private readonly departmentService: DepartmentService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create a department in the caller\'s company (admin only)' })
  @ApiBody({ type: DepartmentDto })
  @ApiResponse({ status: 201, description: 'Department created successfully.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: DepartmentDto) {
    this.tenant.company(user, dto?.company_id);
    return this.departmentService.create(user.companyId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller\'s company departments' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findAll(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.departmentService.findAll(this.tenant.company(user, companyId));
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: Number, description: 'Department ID' })
  @ApiResponse({ status: 404, description: 'Department not found (or in another company).' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.departmentService.findOne(id, user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put(':id')
  @ApiOperation({ summary: 'Update a department (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Department ID' })
  @ApiBody({ type: DepartmentDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: DepartmentDto) {
    this.tenant.company(user, dto?.company_id);
    return this.departmentService.update(id, user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a department (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Department ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.departmentService.remove(id, user.companyId);
  }
}
