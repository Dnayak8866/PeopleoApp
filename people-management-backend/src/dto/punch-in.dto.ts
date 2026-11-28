import { IsNumber, IsOptional, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * The attendance day and the "in the office" result are decided by the server (company time zone + office location).
 * Fields the client used to send for them (`attendance_date`, `is_punch_in_from_office`) are ignored.
 */
export class PunchInDto {
  @IsNumber()
  employee_id: number;

  @IsOptional()
  @IsNumber()
  punch_in_latitude?: number;

  @IsOptional()
  @IsNumber()
  punch_in_longitude?: number;

  @IsOptional()
  @IsBoolean()
  @ApiProperty({ required: false, description: 'True when the device reports a mock (fake) location' })
  is_mock_location?: boolean;

  @IsOptional()
  @IsNumber()
  shift_id?: number;

  /** @deprecated ignored: the server uses the company's calendar day. */
  attendance_date?: string;

  /** @deprecated ignored: the server compares the coordinates with the company's office. */
  is_punch_in_from_office?: boolean;
}
