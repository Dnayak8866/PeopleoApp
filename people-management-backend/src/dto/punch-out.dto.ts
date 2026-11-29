import { IsNumber, IsOptional, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PunchOutDto {
  @IsNumber()
  employee_id: number;

  @IsOptional()
  @IsNumber()
  punch_out_latitude?: number;

  @IsOptional()
  @IsNumber()
  punch_out_longitude?: number;

  @IsOptional()
  @IsBoolean()
  @ApiProperty({ required: false, description: 'True when the device reports a mock (fake) location' })
  is_mock_location?: boolean;

  /** @deprecated ignored: the open session is found by state, not by date. */
  attendance_date?: string;

  /** @deprecated ignored: the server compares the coordinates with the company's office. */
  is_punch_out_from_office?: boolean;
}
