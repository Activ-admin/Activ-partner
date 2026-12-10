import api from './axios';

export const venuesApi = {
  adminCreate: (data: {
    partnerId: string;
    categoryIds: string[];
    name: string;
    description?: string;
    phone?: string;
    venuePhone?: string;
    locationUrl?: string;
    flatBuilding?: string;
    address?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    latitude?: number;
    longitude?: number;
    commission?: number;
    amenities?: string[];
    answers?: Array<{ questionId: string; answer: any }>;
  }) => api.post('/venues/admin/create', data),
  uploadImages: (venueId: string, files: File[], serviceName: string, categoryId: string) => {
    const formData = new FormData();
    formData.append('serviceName', serviceName);
    formData.append('categoryId', categoryId);
    files.forEach(f => formData.append('images', f));
    return api.post(`/venues/${venueId}/services/images`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  getAll: (params?: { page?: number; limit?: number; search?: string; status?: string; categoryId?: string; partnerId?: string; city?: string; state?: string; sort?: 'newest' | 'oldest' | 'updated' }) =>
    api.get('/venues/admin/all', { params }),
  getPending: (params?: { page?: number; limit?: number }) =>
    api.get('/venues/admin/pending', { params }),
  getStats: () => api.get('/venues/admin/stats'),
  getById: (id: string) => api.get(`/venues/admin/${id}`),
  update: (id: string, data: object) => api.patch(`/venues/${id}`, data),
  updateCategories: (id: string, data: FormData) =>
    api.patch(`/venues/admin/${id}/categories`, data, { headers: { 'Content-Type': 'multipart/form-data' } }),
  getActiveAmenities: () => api.get('/amenities/active'),
  updateService: (id: string, data: object) => api.patch(`/venues/services/${id}`, data),
  updateAnswer: (venueId: string, answerId: string, answer: unknown) =>
    api.patch(`/venues/admin/${venueId}/answers/${answerId}`, { answer }),
  uploadPhotos: (venueId: string, serviceId: string | undefined, files: File[]) => {
    const data = new FormData();
    files.forEach(file => data.append('images', file));
    return api.post(serviceId ? `/venues/activities/${serviceId}/images` : `/venues/admin/${venueId}/images`, data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  setPrimaryPhoto: (id: string) => api.patch(`/venues/images/${id}/set-primary`),
  removePhoto: (id: string) => api.delete(`/venues/images/${id}`),
  updateLegal: (id: string, data: FormData) => api.patch(`/venues/${id}/legal`, data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  approveLegalDocuments: (id: string, documentsUpdatedAt: string) =>
    api.patch(`/venues/admin/${id}/legal/approve`, { documentsUpdatedAt }),
  processApproval: (id: string, data: { status: string; reason?: string }) =>
    api.patch(`/venues/admin/${id}/approval`, data),
  approve: (id: string) =>
    api.patch(`/venues/admin/${id}/approval`, { status: 'approved' }),
  makeLive: (id: string) => api.patch(`/venues/admin/${id}/live`),
  requestLiveDetails: (id: string) => api.post(`/venues/admin/${id}/live-details-email`),
  reject: (id: string, reason: string) =>
    api.patch(`/venues/admin/${id}/approval`, { status: 'rejected', reason }),
  requestChanges: (id: string, reason: string) =>
    api.patch(`/venues/admin/${id}/approval`, { status: 'pending', reason }),
  submitLegal: (venueId: string, data: {
    aadhaarName: string;
    aadhaarNumber: string;
    panNumber: string;
    aadhaarCard: File;
    panCard: File;
    gstNumber?: string;
    gstinDoc?: File;
  }) => {
    const formData = new FormData();
    formData.append('aadhaarName', data.aadhaarName);
    formData.append('aadhaarNumber', data.aadhaarNumber);
    formData.append('panNumber', data.panNumber);
    formData.append('aadhaarCard', data.aadhaarCard);
    formData.append('panCard', data.panCard);
    if (data.gstNumber) formData.append('gstNumber', data.gstNumber);
    if (data.gstinDoc) formData.append('gstinDoc', data.gstinDoc);
    return api.patch(`/venues/${venueId}/legal`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  delete: (id: string) => api.delete(`/venues/${id}`),
};
