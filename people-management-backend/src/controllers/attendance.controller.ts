import { Controller, Post, Body, Get, Query, Param } from '@nestjs/common';
import { AttendanceService } from '../services/attendance.service';
import { ShiftTimingService } from '../services/shift-timing.service';
import { PunchInDto } from '../dto/punch-in.dto';
import { PunchOutDto } from '../dto/punch-out.dto';
import { ApiBody, ApiTags, ApiParam, ApiQuery, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AttendancePercentageQueryDto } from '../dto/attendance-percentage-query.dto';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('attendance')
@ApiBearerAuth('access-token')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly shifts: ShiftTimingService,
    private readonly tenant: TenantAccessService,
  ) { }

  @Post('punch-in')
  @ApiOperation({ summary: 'Punch in. The employee is always the caller; an employee_id for anyone else is rejected' })
  @ApiBody({ type: PunchInDto })
  async punchIn(@CurrentUser() user: AuthUser, @Body() dto: PunchInDto) {
    const employee_id = this.tenant.self(user, dto?.employee_id);
    if (dto?.shift_id != null) await this.shifts.findOne(Number(dto.shift_id), user.companyId);
    return this.attendanceService.punchIn({ ...dto, employee_id });
  }

  @Post('punch-out')
  @ApiOperation({ summary: 'Punch out. The employee is always the caller; an employee_id for anyone else is rejected' })
  @ApiBody({ type: PunchOutDto })
  async punchOut(@CurrentUser() user: AuthUser, @Body() dto: PunchOutDto) {
    const employee_id = this.tenant.self(user, dto?.employee_id);
    return this.attendanceService.punchOut({ ...dto, employee_id });
  }

  @Get('session-status/:employeeId')
  @ApiOperation({ summary: 'Today\'s session status: yourself, or (admin) an employee of your company' })
  @ApiParam({ name: 'employeeId', type: Number })
  async getTodaySessionStatus(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
  ) {
    const id = await this.tenant.employee(user, employeeId);
    return this.attendanceService.getTodaySessionStatus(id);
  }

  @Get('location-check')
  @ApiOperation({ summary: 'Would a punch from these coordinates count as "in the office" for your company? (decided by the server)' })
  @ApiQuery({ name: 'latitude', required: false, type: Number })
  @ApiQuery({ name: 'longitude', required: false, type: Number })
  @ApiQuery({ name: 'mock', required: false, description: 'true when the device reports a mock location' })
  async locationCheck(
    @CurrentUser() user: AuthUser,
    @Query('latitude') latitude?: string,
    @Query('longitude') longitude?: string,
    @Query('mock') mock?: string,
  ) {
    const num = (v?: string) => (v === undefined || v === '' ? undefined : Number(v));
    return this.attendanceService.checkLocationFor(user.companyId, num(latitude), num(longitude), mock === 'true');
  }

  @Roles(ADMIN_ROLE)
  @Get('daily-summary')
  @ApiOperation({ summary: 'Company attendance summary for a date (admin only)' })
  @ApiQuery({ name: 'date', required: true, description: 'Date in YYYY-MM-DD format' })
  @ApiQuery({ name: 'company_id', required: false, description: 'Optional; must equal your own company' })
  async getDailySummary(
    @CurrentUser() user: AuthUser,
    @Query('date') date: string,
    @Query('company_id') companyId?: string,
  ) {
    return this.attendanceService.getDailySummary(date, this.tenant.company(user, companyId));
  }

  @Roles(ADMIN_ROLE)
  @Get('by-date')
  @ApiOperation({ summary: 'Every employee\'s attendance for a date (admin only)' })
  @ApiQuery({ name: 'date', required: true, description: 'Date in YYYY-MM-DD format' })
  @ApiQuery({ name: 'company_id', required: false, description: 'Optional; must equal your own company' })
  async getAttendanceByDate(
    @CurrentUser() user: AuthUser,
    @Query('date') date: string,
    @Query('company_id') companyId?: string,
  ) {
    return this.attendanceService.getAttendanceByDate(date, this.tenant.company(user, companyId));
  }

  @Get('percentage')
  @ApiOperation({ summary: 'Monthly attendance percentage: yourself, or (admin) an employee of your company' })
  @ApiQuery({ name: 'employeeId', required: true, description: 'Employee ID' })
  @ApiQuery({ name: 'month', required: true, description: 'Month (1-12)' })
  @ApiQuery({ name: 'year', required: false, description: 'Year (defaults to current year)' })
  @ApiQuery({ name: 'companyId', required: false, description: 'Optional; must equal your own company' })
  async getEmployeePercentage(@CurrentUser() user: AuthUser, @Query() q: AttendancePercentageQueryDto) {
    const employeeId = await this.tenant.employee(user, q.employeeId);
    const companyId = this.tenant.company(user, q.companyId);
    const year = q.year ?? new Date().getFullYear();
    return this.attendanceService.getEmployeeMonthlyPercentage(employeeId, q.month, year, companyId);
  }

  @Get('employee-stats')
  @ApiOperation({ summary: 'Monthly attendance statistics: yourself, or (admin) an employee of your company' })
  @ApiQuery({ name: 'employeeId', required: true })
  @ApiQuery({ name: 'month', required: true })
  @ApiQuery({ name: 'year', required: true })
  async getEmployeeStats(
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId: string,
    @Query('month') month: string,
    @Query('year') year: string,
  ) {
    const id = await this.tenant.employee(user, employeeId);
    return this.attendanceService.getEmployeeStats(id, +month, +year);
  }

  @Get('employee-history')
  @ApiOperation({ summary: 'Attendance history: yourself, or (admin) an employee of your company' })
  @ApiQuery({ name: 'employeeId', required: true })
  @ApiQuery({ name: 'month', required: true })
  @ApiQuery({ name: 'year', required: true })
  async getEmployeeHistory(
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId: string,
    @Query('month') month: string,
    @Query('year') year: string,
  ) {
    const id = await this.tenant.employee(user, employeeId);
    return this.attendanceService.getEmployeeAttendanceHistory(id, +month, +year);
  }

  @Roles(ADMIN_ROLE)
  @Get('company-stats')
  @ApiOperation({ summary: 'Company-wide monthly attendance statistics (admin only)' })
  @ApiQuery({ name: 'companyId', required: false, description: 'Optional; must equal your own company' })
  @ApiQuery({ name: 'month', required: true })
  @ApiQuery({ name: 'year', required: true })
  async getCompanyStats(
    @CurrentUser() user: AuthUser,
    @Query('month') month: string,
    @Query('year') year: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.attendanceService.getCompanyMonthlyStats(this.tenant.company(user, companyId), +month, +year);
  }
}
