import {
    Entity,
    Column,
    PrimaryGeneratedColumn,
    CreateDateColumn,
    Check,
} from 'typeorm';

/**
 * A tenant. Besides contact details it carries the settings that make every calculation company-specific:
 * the time zone (what "today" and "9:30" mean), the working week, the late rule, the office location used to check
 * where an employee punches in from, and the salary day. All have defaults, so existing rows keep working.
 */
@Check('ck_companies_geofence_mode', `"geofence_mode" IN ('off', 'flag', 'block')`)
@Check('ck_companies_salary_day', `"salary_day" BETWEEN 1 AND 31`)
@Check('ck_companies_radius', `"office_radius_meters" BETWEEN 10 AND 10000`)
@Check('ck_companies_grace', `"late_grace_minutes" BETWEEN 0 AND 480`)
@Entity('companies')
export class Company {
    @PrimaryGeneratedColumn({ name: 'company_id' })
    id: number;

    @Column({ name: 'name', type: 'varchar', length: 255 })
    name: string;

    @Column({ name: 'email', type: 'varchar', length: 255, nullable: true })
    email: string;

    @Column({ name: 'contact_number', type: 'varchar', length: 20, nullable: true })
    contactNumber: string;

    @Column({ name: 'address', type: 'text', nullable: true })
    address: string;

    @CreateDateColumn({ name: 'created_at' })
    createdAt: Date;

    /** IANA zone, e.g. 'Asia/Kolkata'. Decides the attendance day and the late rule. */
    @Column({ name: 'timezone', type: 'varchar', length: 64, default: 'Asia/Kolkata' })
    timezone: string;

    /** Days of the week that are off, 0 = Sunday … 6 = Saturday. */
    @Column({ name: 'weekly_off', type: 'int', array: true, default: () => `'{0,6}'` })
    weeklyOff: number[];

    /** Default start of the working day for employees without a shift. */
    @Column({ name: 'work_start_time', type: 'time', default: '09:00:00' })
    workStartTime: string;

    /** An employee is late when they punch in later than (shift start or work start) + this many minutes. */
    @Column({ name: 'late_grace_minutes', type: 'int', default: 30 })
    lateGraceMinutes: number;

    @Column({ name: 'office_latitude', type: 'double precision', nullable: true })
    officeLatitude: number | null;

    @Column({ name: 'office_longitude', type: 'double precision', nullable: true })
    officeLongitude: number | null;

    @Column({ name: 'office_radius_meters', type: 'int', default: 200 })
    officeRadiusMeters: number;

    /** 'off' = do not check, 'flag' = record whether the punch was in range, 'block' = refuse punches out of range. */
    @Column({ name: 'geofence_mode', type: 'varchar', length: 10, default: 'flag' })
    geofenceMode: 'off' | 'flag' | 'block';

    /** Day of the month salary is paid (1-31; 31 means the last day of shorter months). */
    @Column({ name: 'salary_day', type: 'int', default: 1 })
    salaryDay: number;
}
