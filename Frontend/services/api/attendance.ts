import { PunchInData, PunchOutData, DailySummary, AttendanceEmployee } from '../types/attendance';
import api from './apiService';
import * as Location from 'expo-location';

export const getLocalDateString = (date: Date = new Date()): string => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export const getTodaySessionStatus = async (employeeId: number): Promise<any> => {
    try {
        // The server finds the open session itself (by state, so night shifts work); no date is sent.
        const response = await api.get(`/attendance/session-status/${employeeId}`);
        return response.data;
    } catch (error) {
        console.error('Failed to get session status:', error);
        throw error;
    }
};

const getLocationFast = async (): Promise<Location.LocationObject | null> => {
    try {
        // Check permission without showing dialog every time
        const { status } = await Location.getForegroundPermissionsAsync();

        if (status !== 'granted') {
            // Only show the permission dialog if not yet granted
            const { status: newStatus } = await Location.requestForegroundPermissionsAsync();
            if (newStatus !== 'granted') return null;
        }

        // Try last-known position first — it's instant (cached by OS)
        const lastKnown = await Location.getLastKnownPositionAsync({
            maxAge: 5 * 60 * 1000, // Accept if not older than 5 minutes
            requiredAccuracy: 500,  // Within 500 meters is good enough
        });
        if (lastKnown) return lastKnown;

        // Fall back to live location with a 5-second timeout to avoid hanging
        const locationPromise = Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
        });
        const timeoutPromise = new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), 5000)
        );
        return await Promise.race([locationPromise, timeoutPromise]);
    } catch (locationError) {
        console.warn('Failed to get location:', locationError);
        return null;
    }
};

/** True when the device says the position comes from a mock-location app (Android only reports this). */
const isMocked = (location: Location.LocationObject | null): boolean => (location as any)?.mocked === true;

export interface LocationStatus {
    /** false: the company has not set an office location (or turned the check off), so nothing is shown or enforced. */
    configured: boolean;
    mode: 'off' | 'flag' | 'block';
    /** null when it could not be decided. */
    withinRange: boolean | null;
    distanceMeters: number | null;
    radiusMeters: number;
    reason: 'ok' | 'not_configured' | 'no_location' | 'mock_location' | 'outside';
}

/**
 * Asks the SERVER whether this device is inside the company's office area. The app only reports raw coordinates:
 * the decision (and the office location itself) never lives on the device.
 */
export const getLocationStatus = async (): Promise<LocationStatus> => {
    const location = await getLocationFast();
    const response = await api.get('/attendance/location-check', {
        params: {
            latitude: location?.coords.latitude,
            longitude: location?.coords.longitude,
            mock: isMocked(location) ? 'true' : undefined,
        },
    });
    return response.data;
};

// The server decides the attendance day (the company's time zone) and whether the punch counts as "in the office";
// the app sends only who and where.
export const punchIn = async (data: PunchInData): Promise<any> => {
    try {
        const location = await getLocationFast();

        const punchInPayload = {
            employee_id: data.employee_id,
            punch_in_latitude: location?.coords.latitude ?? data.punch_in_latitude,
            punch_in_longitude: location?.coords.longitude ?? data.punch_in_longitude,
            is_mock_location: isMocked(location) || undefined,
            shift_id: data.shift_id,
        };

        const response = await api.post('/attendance/punch-in', punchInPayload);
        return response.data;
    } catch (error) {
        console.error('Failed to punch in:', error);
        throw error;
    }
};

export const punchOut = async (data: PunchOutData): Promise<any> => {
    try {
        const location = await getLocationFast();

        const punchOutPayload = {
            employee_id: data.employee_id,
            punch_out_latitude: location?.coords.latitude ?? data.punch_out_latitude,
            punch_out_longitude: location?.coords.longitude ?? data.punch_out_longitude,
            is_mock_location: isMocked(location) || undefined,
        };

        const response = await api.post('/attendance/punch-out', punchOutPayload);
        return response.data;
    } catch (error) {
        console.error('Failed to punch out:', error);
        throw error;
    }
};

export const getDailyAttendanceSummary = async (date: string, companyId: number): Promise<DailySummary> => {
    try {
        const response = await api.get('/attendance/daily-summary', {
            params: { date, company_id: companyId },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch daily summary:', error);
        throw error;
    }
};

export const getAttendanceByDate = async (date: string, companyId: number): Promise<AttendanceEmployee[]> => {
    try {
        const response = await api.get('/attendance/by-date', {
            params: { date, company_id: companyId },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch attendance by date:', error);
        throw error;
    }
};

export const getEmployeeAttendancePercentage = async (
    employeeId: number,
    month: number,
    year: number,
    companyId?: number,
): Promise<{ percentage: number; presentDays: number; absentDays: number; totalDays: number }> => {
    try {
        const response = await api.get('/attendance/percentage', {
            params: { employeeId, month, year, companyId },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch attendance percentage:', error);
        throw error;
    }
};

export const getEmployeeStats = async (
    employeeId: number,
    month: number,
    year: number
): Promise<any> => {
    try {
        const response = await api.get('/attendance/employee-stats', {
            params: { employeeId, month, year },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch employee stats:', error);
        throw error;
    }
};

export const getCompanyStats = async (
    companyId: number,
    month: number,
    year: number
): Promise<any> => {
    try {
        const response = await api.get('/attendance/company-stats', {
            params: { companyId, month, year },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch company stats:', error);
        throw error;
    }
};

export const getEmployeeAttendanceHistory = async (
    employeeId: number,
    month: number,
    year: number
): Promise<{
    date: string;
    punchIn: string | null;
    punchOut: string | null;
    workedHours: string;
    status: string;
    leaveType: string | null;
}[]> => {
    try {
        const response = await api.get('/attendance/employee-history', {
            params: { employeeId, month, year },
        });
        return response.data;
    } catch (error) {
        console.error('Failed to fetch attendance history:', error);
        throw error;
    }
};
