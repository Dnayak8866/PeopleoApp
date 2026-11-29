import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from '../services/auth.service';
import { ApiBody, ApiTags, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { LoginRequestDto, LoginResponseDto } from '../dto/login.dto';
import { HomePageDetailsDto } from '../dto/home-page.dto';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser, Public } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly tenant: TenantAccessService,
  ) { }

  @Public()
  @Post('login')
  @ApiBody({ type: LoginRequestDto })
  @ApiResponse({ status: 201, description: 'User logged in successfully.', type: LoginResponseDto })
  @ApiResponse({ status: 401, description: 'Unauthorized.' })
  async login(@Body() loginDto: LoginRequestDto): Promise<LoginResponseDto> {
    return this.authService.login(loginDto.phone, loginDto.password);
  }

  @Public()
  @Post('accessToken')
  @ApiBody({ schema: { properties: { refreshToken: { type: 'string' } } } })
  @ApiResponse({ status: 201, description: 'Access token generated successfully.' })
  @ApiResponse({ status: 401, description: 'Unauthorized.' })
  generateAccessToken(@Body() body: { refreshToken: string }) {
    return { accessToken: this.authService.generateAccessToken(body.refreshToken) };
  }

  @ApiBearerAuth('access-token')
  @Post('home-page-details')
  @ApiBody({ schema: { properties: { userId: { type: 'number', example: 1 }, companyId: { type: 'number', example: 1 } } } })
  @ApiResponse({ status: 200, description: 'Home page details fetched successfully.', type: HomePageDetailsDto })
  @ApiResponse({ status: 401, description: 'Unauthorized.' })
  async getHomePageDetails(
    @CurrentUser() user: AuthUser,
    @Body() body: { userId?: number; companyId?: number },
  ): Promise<HomePageDetailsDto> {
    // The ids in the body are kept for client compatibility but must match the caller; the token decides.
    const userId = this.tenant.self(user, body?.userId);
    const companyId = this.tenant.company(user, body?.companyId);
    return this.authService.getHomePageDetails(userId, companyId);
  }

  @ApiBearerAuth('access-token')
  @Post('reset-password')
  @ApiBody({ schema: { properties: { userId: { type: 'number', example: 1 }, currentPassword: { type: 'string' }, newPassword: { type: 'string' } } } })
  @ApiResponse({ status: 200, description: 'Password reset successfully.' })
  @ApiResponse({ status: 400, description: 'Bad Request.' })
  async resetPassword(
    @CurrentUser() user: AuthUser,
    @Body() body: { userId?: number; currentPassword: string; newPassword: string },
  ) {
    const userId = this.tenant.self(user, body?.userId);
    return this.authService.resetPassword(userId, body?.currentPassword, body?.newPassword);
  }
}
