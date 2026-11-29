export interface PunchInData {
  employee_id: number;
  /** Ignored by the server (it uses the company's calendar day); kept so existing callers still compile. */
  attendance_date?: Date;
  punch_in_latitude?: number;
  punch_in_longitude?: number;
  shift_id?: number;
}

export interface PunchOutData {
  employee_id: number;
  /** Ignored by the server (the open session is found by state). */
  attendance_date?: Date;
  punch_out_latitude?: number;
  punch_out_longitude?: number;
}

export interface DailySummary {
  date: string;
  totalEmployees: number;
  present: number;
  absent: number;
  onLeave: number;
  lateCheckIns: number;
  avgWorkingHours: number;
}

export interface AttendanceEmployee {
  id: number;
  name: string;
  designation: string;
  avatar: string | null;
  status: 'Present' | 'Absent' | 'Late' | 'Leave' | 'Holiday' | 'Weekly Off';
  entryTime: string | null;
  exitTime: string | null;
  duration: string;
}
