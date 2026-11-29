import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { User } from './user.entity';
import { ShiftTiming } from './shift-timing.entity';

// Every attendance query filters by employee and/or date. Without these two indexes each one scans the whole table
// (measured: employee screens 22-42 ms -> 2-3 ms at 830k rows, and the cost grows with every company added).
@Index('ix_attendance_employee_date', ['employeeId', 'attendance_date'])
@Index('ix_attendance_date', ['attendance_date'])
@Entity('attendance')
export class Attendance {
  @PrimaryGeneratedColumn('increment')
  attendance_id: number;

  @Column({ name: 'employee_id', type: 'int' })
  employeeId: number;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'employee_id' })
  employee: User;

  @Column({ name: 'shift_id', type: 'int', nullable: true })
  shiftId: number | null;

  @ManyToOne(() => ShiftTiming)
  @JoinColumn({ name: 'shift_id' })
  shift: ShiftTiming;

  @Column({ type: 'date' })
  attendance_date: Date;

  @Column({ type: 'int', default: 1 })
  session_number: number;

  // timestamptz: an absolute instant. (It used to be `timestamp` = the server's local wall clock, which breaks as soon as
  // the server and a company are in different time zones.) Day and time-of-day are derived in the company's zone.
  @Column({ type: 'timestamptz', nullable: true })
  punch_in: Date;

  @Column({ type: 'timestamptz', nullable: true })
  punch_out: Date;

  // double precision (numbers, full precision); decimal(10,8) cannot hold longitudes of 100° or more.
  @Column({ type: 'double precision', nullable: true })
  punch_in_latitude: number;

  @Column({ type: 'double precision', nullable: true })
  punch_in_longitude: number;

  // Decided by the server from the company's office location. null = no check applied (office not configured).
  @Column({ type: 'boolean', nullable: true })
  is_punch_in_from_office: boolean | null;

  @Column({ type: 'int', nullable: true })
  punch_in_distance_meters: number | null;

  @Column({ type: 'double precision', nullable: true })
  punch_out_latitude: number;

  @Column({ type: 'double precision', nullable: true })
  punch_out_longitude: number;

  @Column({ type: 'boolean', nullable: true })
  is_punch_out_from_office: boolean | null;

  @Column({ type: 'int', nullable: true })
  punch_out_distance_meters: number | null;

  @Column({ type: 'interval', nullable: true })
  working_hours: string;

  @Column({ length: 50, default: 'Present' })
  status: string;
}