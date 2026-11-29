import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { CompanySettingsDto } from '../dto/company-settings.dto';
import { CompanyService } from '../services/company.service';

@ApiTags('company')
@ApiBearerAuth('access-token')
@Controller('company')
export class CompanyController {
  constructor(private readonly companies: CompanyService) { }

  @Roles(ADMIN_ROLE)
  @Get('settings')
  @ApiOperation({ summary: 'Your company\'s time zone, working week, late rule, office location and salary day (admin only)' })
  getSettings(@CurrentUser() user: AuthUser) {
    return this.companies.getSettings(user.companyId);
  }

  @Roles(ADMIN_ROLE)
  @Put('settings')
  @ApiOperation({ summary: 'Change your company\'s settings; send only the fields to change (admin only)' })
  @ApiBody({ type: CompanySettingsDto })
  updateSettings(@CurrentUser() user: AuthUser, @Body() dto: CompanySettingsDto) {
    return this.companies.updateSettings(user.companyId, dto);
  }
}
