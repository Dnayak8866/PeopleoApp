import { Controller, Get, Post, Body, Put, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { DesignationService } from '../services/designation.service';
import { DesignationDto } from '../dto/designation.dto';
import { ApiBody, ApiTags, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('designations')
@Controller('designations')
@ApiBearerAuth('access-token')
export class DesignationController {
  constructor(
    private readonly designationService: DesignationService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create a designation in the caller\'s company (admin only)' })
  @ApiBody({ type: DesignationDto })
  @ApiResponse({ status: 201, description: 'Designation created successfully.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: DesignationDto) {
    this.tenant.company(user, dto?.company_id);
    return this.designationService.create(user.companyId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller\'s company designations' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findAll(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.designationService.findAll(this.tenant.company(user, companyId));
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: Number, description: 'Designation ID' })
  @ApiResponse({ status: 404, description: 'Designation not found (or in another company).' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.designationService.findOne(id, user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put(':id')
  @ApiOperation({ summary: 'Update a designation (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Designation ID' })
  @ApiBody({ type: DesignationDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: DesignationDto) {
    this.tenant.company(user, dto?.company_id);
    return this.designationService.update(id, user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a designation (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Designation ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.designationService.remove(id, user.companyId);
  }
}
