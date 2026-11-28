import { Controller, Get, Post, Body, Put, Param, Delete, Query, ParseIntPipe } from '@nestjs/common';
import { HolidayService } from '../services/holiday.service';
import { HolidayDto } from '../dto/holiday.dto';
import { ApiBody, ApiTags, ApiResponse, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('holidays')
@Controller('holidays')
@ApiBearerAuth('access-token')
export class HolidayController {
  constructor(
    private readonly holidayService: HolidayService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Roles(ADMIN_ROLE)
  @Post()
  @ApiOperation({ summary: 'Create a holiday in the caller\'s company (admin only)' })
  @ApiBody({ type: HolidayDto })
  @ApiResponse({ status: 201, description: 'Holiday created successfully.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: HolidayDto) {
    this.tenant.company(user, dto?.company_id);
    return this.holidayService.create(user.companyId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller\'s company holidays' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findAll(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.holidayService.findAll(this.tenant.company(user, companyId));
  }

  @Get('year/:year')
  @ApiOperation({ summary: 'List the caller\'s company holidays for a year' })
  @ApiParam({ name: 'year', type: Number, description: 'Year (e.g. 2026)' })
  @ApiQuery({ name: 'companyId', type: Number, required: false, description: 'Optional; must equal your own company' })
  findByYear(
    @CurrentUser() user: AuthUser,
    @Param('year', ParseIntPipe) year: number,
    @Query('companyId') companyId?: string,
  ) {
    return this.holidayService.findByYear(this.tenant.company(user, companyId), year);
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: Number, description: 'Holiday ID' })
  @ApiResponse({ status: 404, description: 'Holiday not found (or in another company).' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.holidayService.findOne(id, user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put(':id')
  @ApiOperation({ summary: 'Update a holiday (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Holiday ID' })
  @ApiBody({ type: HolidayDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: HolidayDto) {
    this.tenant.company(user, dto?.company_id);
    return this.holidayService.update(id, user.companyId, dto);
  }

  @Roles(ADMIN_ROLE)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a holiday (admin only)' })
  @ApiParam({ name: 'id', type: Number, description: 'Holiday ID' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.holidayService.remove(id, user.companyId);
  }
}
