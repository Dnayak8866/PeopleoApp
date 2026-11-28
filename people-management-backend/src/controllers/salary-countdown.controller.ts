import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/decorators';
import { SalaryCountdownService } from '../services/salary-countdown.service';

@ApiTags('Salary Countdown')
@ApiBearerAuth('access-token')
@Controller('salary-countdown')
export class SalaryCountdownController {
  constructor(private readonly svc: SalaryCountdownService) { }

  @Get()
  @ApiOperation({ summary: 'Days until your company\'s next salary day (set in the company settings)' })
  @ApiResponse({ status: 200, description: '{ salaryDay, nextSalaryDate: "YYYY-MM-DD", daysRemaining }' })
  get(@CurrentUser() user: AuthUser) {
    return this.svc.getCountdown(user.companyId);
  }

  /** Kept so older app versions keep working. The day in the path is ignored: the company's own salary day is used. */
  @Get(':day')
  @ApiOperation({ summary: 'Deprecated: same as GET /salary-countdown (the day in the path is ignored)', deprecated: true })
  getWithParam(@CurrentUser() user: AuthUser) {
    return this.svc.getCountdown(user.companyId);
  }
}
