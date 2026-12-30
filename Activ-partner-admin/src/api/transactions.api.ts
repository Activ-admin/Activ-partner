import type { ApiResponse, PaginatedData } from '../types';
import api from './axios';

export type TransactionView = 'payments' | 'refunds' | 'commissions' | 'payouts';

export interface Transaction {
  id: string;
  reference: string;
  amount: number;
  currency: string;
  status: string;
  date: string;
  partner: string;
  customer?: string;
  venueId?: string;
  venueName?: string;
  bookingReference?: string;
  provider?: string;
  source?: 'automated' | 'manual' | 'booking';
  utr?: string;
  failureReason?: string;
  bankName?: string;
  accountLast4?: string;
  expectedSettlementDate?: string;
  payoutCompletionDate?: string;
  reversalDate?: string;
  adjustments?: number;
  grossEntitlement?: number | null;
  tdsRateBps?: number | null;
  tdsAmount?: number | null;
  netPayout?: number | null;
  commission?: {
    commissionPercent: number;
    grossPlatformFee: number;
    gstOnCommission: number;
    totalCommissionInclGst?: number;
    partnerEntitlement: number;
    estimatedTdsRateBps?: number | null;
    estimatedTdsPaise?: number | null;
    estimatedNetPayoutPaise?: number | null;
    settlementStatus: 'NOT_TRACKED';
    financialAmountsVerified: boolean;
  };
}

export const transactionsApi = {
  list: async (view: TransactionView, page: number, limit: number) => {
    const response = await api.get<ApiResponse<PaginatedData<Transaction>>>('/admin/transactions', {
      params: { view, page, limit },
    });
    return response.data.data;
  },
};
