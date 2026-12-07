import { Controller, Get, Post, Body, Put, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { ShiftTimingService } from '../services/shift-timing.service';
import { ShiftTimingDto } from '../dto/shift-timing.dto';
import { ApiBody, ApiTags, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('shift-timings')
@Controller('shift-timings')
@ApiBearerAuth('access-token')
export class ShiftTimingController {
  constructor(
    private readonly shiftTimingService: ShiftTimingService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create a shift in the caller\'s company (admin only)' })
  @ApiBody({ type: ShiftTimingDto })
  @ApiResponse({ status: 201, description: 'Shift timing created successfully.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: ShiftTimingDto) {
    this.tenant.company(user, dto?.company_id);
    return this.shiftTimingService.create(user.companyId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller\'s company shifts' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findAll(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.shiftTimingService.findAll(this.tenant.company(user, companyId));
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: Number, description: 'Shift ID' })
  @ApiResponse({ status: 404, description: 'Shift not found (or in another company).' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.shiftTimingService.findOne(id, user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put(':id')
  @ApiOperation({ summary: 'Update a shift (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Shift ID' })
  @ApiBody({ type: ShiftTimingDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ShiftTimingDto) {
    this.tenant.company(user, dto?.company_id);
    return this.shiftTimingService.update(id, user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a shift (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Shift ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.shiftTimingService.remove(id, user.companyId);
  }
}
