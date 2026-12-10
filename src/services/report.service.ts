/**
 * Reports Service - Financial and Inventory reports
 */
import api from './api';
import { API_ENDPOINTS } from '../constants/api';
import { toDayStartISO, toDayEndISO } from '../utils/dates';
import type { ApiResponse, FinancialReport, InventoryReport } from '../types';

export const reportService = {
  async getFinancialReport(params?: {
    dateFrom?: string;
    dateTo?: string;
    period?: 'daily' | 'weekly' | 'monthly';
  }): Promise<ApiResponse<FinancialReport>> {
    try {
      const searchParams = new URLSearchParams();
      // QA fix M-31: sama seperti sales — tanggal saja dinormalisasi ke
      // batas hari lokal, supaya laporan satu hari tidak kehilangan data.
      if (params?.dateFrom) searchParams.append('dateFrom', toDayStartISO(params.dateFrom));
      if (params?.dateTo) searchParams.append('dateTo', toDayEndISO(params.dateTo));
      if (params?.period) searchParams.append('period', params.period);

      const response = await api.get<ApiResponse<any>>(
        `${API_ENDPOINTS.REPORT_FINANCIAL}?${searchParams.toString()}`
      );

      if (response.data.success && response.data.data) {
        const { summary } = response.data.data;
        const mappedData: FinancialReport = {
          totalRevenue: summary?.totalRevenue || 0,
          // Ronde 3 (D-51): netProfit 0 yang sah (laba bersih memang 0)
          // JANGAN jatuh ke grossProfit — `||` menganggap 0 falsy.
          // `??` hanya jatuh bila netProfit benar-benar tidak ada.
          totalProfit: summary?.netProfit ?? summary?.grossProfit ?? 0,
          totalTransactions: summary?.transactionCount || 0,
          totalCustomerDebt: summary?.totalCustomerDebt || 0,
          averageTransaction: summary?.totalRevenue && summary?.transactionCount
            ? summary.totalRevenue / summary.transactionCount
            : 0,
          salesByDate: [],
          salesByPayment: [],
        };
        return {
          ...response.data,
          data: mappedData,
        };
      }
      return response.data;
    } catch (error: any) {
      return { success: false, error: error.response?.data?.error || 'Gagal memuat laporan' };
    }
  },

  async getInventoryReport(): Promise<ApiResponse<InventoryReport>> {
    try {
      const response = await api.get<ApiResponse<InventoryReport>>(API_ENDPOINTS.REPORT_INVENTORY);
      return response.data;
    } catch (error: any) {
      return { success: false, error: error.response?.data?.error || 'Gagal memuat laporan inventori' };
    }
  },
};
