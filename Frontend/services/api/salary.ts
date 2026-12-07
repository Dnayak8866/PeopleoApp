import api from './apiService';

export interface SalaryCountdown {
    salaryDay: number;
    /** `YYYY-MM-DD` */
    nextSalaryDate: string;
    daysRemaining: number;
}

/** The salary day is a company setting; the server answers for the signed-in user's company. */
export const getSalaryCountdown = async (): Promise<SalaryCountdown> => {
    try {
        const response = await api.get('/salary-countdown');
        return response.data;
    } catch (error) {
        console.error('Failed to fetch salary countdown:', error);
        throw error;
    }
};
