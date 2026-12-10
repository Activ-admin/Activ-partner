import api from './axios';

export const bankAccountsApi = {
  submitForPartner: (partnerId: string, data: FormData) =>
    api.post(`/bank-accounts/admin/partners/${partnerId}`, data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  submit: (data: {
    accountHolderName: string;
    bankName: string;
    accountNumber: string;
    ifscCode: string;
    accountType: string;
    branchName?: string;
    cancelledCheque?: File;
  }) => {
    const formData = new FormData();
    formData.append('accountHolderName', data.accountHolderName);
    formData.append('bankName', data.bankName);
    formData.append('accountNumber', data.accountNumber);
    formData.append('ifscCode', data.ifscCode);
    formData.append('accountType', data.accountType);
    if (data.branchName) formData.append('branchName', data.branchName);
    if (data.cancelledCheque) formData.append('cancelledCheque', data.cancelledCheque);
    return api.post('/bank-accounts', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },

  getMy: () => api.get('/bank-accounts/my'),

  lookupIfsc: (code: string) => api.get(`/bank-accounts/ifsc/${code}`),

  getAll: (params?: { page?: number; limit?: number; status?: string }) =>
    api.get('/bank-accounts', { params }),

  getById: (id: string) => api.get(`/bank-accounts/${id}`),

  revealAccountNumber: (id: string) =>
    api.get<{ data: { accountNumber: string } }>(`/bank-accounts/${id}/account-number`),

  review: (id: string, data: { status: 'approved' | 'rejected'; rejectionReason?: string }) =>
    api.patch(`/bank-accounts/${id}/review`, data),
};
