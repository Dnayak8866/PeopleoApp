import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { UserService } from './services/user.service';
import { UserController } from './controllers/user.controller';
import { User } from './entities/user.entity';
import { Role } from './entities/role.entity';
import { RoleService } from './services/role.service';

import { LeaveTypeService } from './services/leave-type.service';
import { LeaveType } from './entities/leave-type.entity';
import { LeaveTypeController } from './controllers/leave-type.controller';

import { ShiftTimingService } from './services/shift-timing.service';
import { ShiftTiming } from './entities/shift-timing.entity';
import { ShiftTimingController } from './controllers/shift-timing.controller';

import { HolidayService } from './services/holiday.service';
import { Holiday } from './entities/holiday.entity';
import { HolidayController } from './controllers/holiday.controller';

import { DepartmentService } from './services/department.service';
import { Department } from './entities/department.entity';
import { DepartmentController } from './controllers/department.controller';

import { DesignationService } from './services/designation.service';
import { Designation } from './entities/designation.entity';
import { DesignationController } from './controllers/designation.controller';

import { AttendanceService } from './services/attendance.service';
import { AttendanceController } from './controllers/attendance.controller';
import { Attendance } from './entities/attendance.entity';
import { LeaveApplication } from './entities/leave-application.entity';
import { Company } from './entities/company.entity';
import { LeaveBalance } from './entities/leave-balance.entity';
import { CompanyService } from './services/company.service';
import { CompanyController } from './controllers/company.controller';

import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { TenantAccessService } from './auth/tenant-access.service';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './controllers/auth.controller';
import { AuthService } from './services/auth.service';
import { SalaryCountdownController } from './controllers/salary-countdown.controller';
import { SalaryCountdownService } from './services/salary-countdown.service';
import { UserDetails } from './entities/user-details.entity';
import { LeaveApplicationService } from './services/leaves.service';
import { LeaveApplicationController } from './controllers/leaves.controller';
import { Notification } from './entities/notification.entity';
import { NotificationService } from './services/notification.service';
import { NotificationController } from './controllers/notification.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService) => ({
        global: true,
        secret: configService.get('JWT_SECRET_KEY'),
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forRootAsync({
      useFactory: (configService: ConfigService) => {
        const isSSL = configService.get<string>('DB_SSL') !== 'false';
        return {
          type: 'postgres',
          host: configService.get<string>('DB_HOST'),
          port: parseInt(configService.get<string>('DB_PORT') || '5432', 10),
          username: configService.get<string>('DB_USERNAME'),
          password: configService.get<string>('DB_PASSWORD'),
          database: configService.get<string>('DB_NAME'),
          autoLoadEntities: true,
          synchronize: true,
          ssl: isSSL ? { rejectUnauthorized: false } : false,
          // Connection pool (node-postgres). The driver default is 10; raise it with DB_POOL_MAX (keep
          // instances x pool below the database's max_connections). A request that cannot get a connection
          // fails after 5 s instead of hanging forever.
          extra: {
            max: parseInt(configService.get<string>('DB_POOL_MAX') || '20', 10),
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 5_000,
          },
        };
      },
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([User, Role, Company, LeaveType, ShiftTiming, Holiday, Department, Designation, Attendance, LeaveApplication, UserDetails, LeaveBalance, Notification]),
  ],

  controllers: [UserController, AuthController, LeaveTypeController, ShiftTimingController, HolidayController, DepartmentController, DesignationController, AttendanceController, SalaryCountdownController, LeaveApplicationController, NotificationController, CompanyController],
  providers: [
    UserService, AuthService, CompanyService, RoleService, LeaveTypeService, ShiftTimingService, HolidayService,
    DepartmentService, DesignationService, AttendanceService, SalaryCountdownService, LeaveApplicationService,
    NotificationService, TenantAccessService,
    // Every route is authenticated by default; opt out explicitly with @Public() (login and token refresh only).
    // Order matters: authentication first (sets req.user), then @Roles checks.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],

})
export class AppModule {}