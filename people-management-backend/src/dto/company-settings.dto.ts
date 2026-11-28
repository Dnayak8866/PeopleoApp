import { ApiProperty } from '@nestjs/swagger';

/** Every field is optional: send only what you want to change. `null` for the office coordinates clears the office. */
export class CompanySettingsDto {
  @ApiProperty({ required: false, example: 'Asia/Kolkata', description: 'IANA time zone; decides the attendance day and the late rule' })
  timezone?: string;

  @ApiProperty({ required: false, example: [0, 6], description: 'Weekly off days, 0 = Sunday … 6 = Saturday (at least one working day)' })
  weeklyOff?: number[];

  @ApiProperty({ required: false, example: '09:00', description: 'Default start of the working day (HH:MM)' })
  workStartTime?: string;

  @ApiProperty({ required: false, example: 30, description: 'Minutes after the start of the shift before a punch-in is late (0-480)' })
  lateGraceMinutes?: number;

  @ApiProperty({ required: false, nullable: true, example: 12.9716 })
  officeLatitude?: number | null;

  @ApiProperty({ required: false, nullable: true, example: 77.5946 })
  officeLongitude?: number | null;

  @ApiProperty({ required: false, example: 200, description: 'Metres around the office that count as "in the office" (10-10000)' })
  officeRadiusMeters?: number;

  @ApiProperty({ required: false, enum: ['off', 'flag', 'block'], description: 'off = no check, flag = record it, block = refuse punches outside' })
  geofenceMode?: 'off' | 'flag' | 'block';

  @ApiProperty({ required: false, example: 1, description: 'Day of the month salary is paid (1-31)' })
  salaryDay?: number;
}
