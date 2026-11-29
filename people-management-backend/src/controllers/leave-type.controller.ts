import { Controller, Get, Post, Body, Put, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { LeaveTypeService } from '../services/leave-type.service';
import { LeaveTypeDto } from '../dto/leave-type.dto';
import { ApiBody, ApiTags, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('leave-types')
@Controller('leave-types')
@ApiBearerAuth('access-token')
export class LeaveTypeController {
  constructor(
    private readonly leaveTypeService: LeaveTypeService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create a leave type in the caller\'s company (admin only)' })
  @ApiBody({ type: LeaveTypeDto })
  @ApiResponse({ status: 201, description: 'Leave type created successfully.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: LeaveTypeDto) {
    this.tenant.company(user, dto?.company_id);
    return this.leaveTypeService.create(user.companyId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller\'s company leave types' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findAll(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.leaveTypeService.findAll(this.tenant.company(user, companyId));
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: Number, description: 'Leave type ID' })
  @ApiResponse({ status: 404, description: 'Leave type not found (or in another company).' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.leaveTypeService.findOne(id, user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put(':id')
  @ApiOperation({ summary: 'Update a leave type (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Leave type ID' })
  @ApiBody({ type: LeaveTypeDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: LeaveTypeDto) {
    this.tenant.company(user, dto?.company_id);
    return this.leaveTypeService.update(id, user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a leave type (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Leave type ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.leaveTypeService.remove(id, user.companyId);
  }
}
