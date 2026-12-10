import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PartnerDocumentUpload } from './PartnerDocumentUpload';
import { partnersApi, type PartnerDocumentKind } from '../../api/partners.api';
import { Link } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { useToast } from '../../hooks/useToast';
import { formatIndiaDateTime } from '../../utils/indiaDate';

const groups = [
  { title: 'Owner and login', fields: [['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Login email'], ['phone', 'Login phone'], ['avatarUrl', 'Profile photo URL']] },
  { title: 'Business details', fields: [['ownerName', 'Business owner name'], ['businessEmail', 'Business email'], ['contactPhone', 'Business contact phone'], ['businessAddress', 'Address line 1'], ['city', 'City'], ['state', 'State'], ['zipCode', 'Postal code']] },
  {
    title: 'Documents and verification',
    fields: [
      ['panNumber', 'PAN number'],
      ['panCardUrl', 'PAN document URL'],
      ['gstNumber', 'GST number'],
      ['gstinDocUrl', 'GST document URL'],
      ['aadhaarNumber', 'Aadhaar number'],
      ['aadhaarCardUrl', 'Aadhaar document URL'],
      ['rejectionReason', 'Verification rejection reason'],
    ],
  },
];

const accountStatusOptions = [
  { value: 'PENDING', label: 'Pending', color: 'amber' },
  { value: 'ACTIVE', label: 'Active', color: 'emerald' },
  { value: 'SUSPENDED', label: 'Suspended', color: 'red' },
];

const kycStatusOptions = [
  { value: 'PENDING', label: 'Pending', color: 'amber' },
  { value: 'APPROVED', label: 'Approved', color: 'emerald' },
  { value: 'REJECTED', label: 'Rejected', color: 'red' },
];

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PHONE_REGEX = /^\+?[0-9]{10,15}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const formatAadhaar = (val: string): string => {
  const digits = val.replace(/\D/g, '').slice(0, 12);
  let formatted = '';
  for (let i = 0; i < digits.length; i++) {
    formatted += digits[i];
    if ((i + 1) % 4 === 0 && i + 1 !== digits.length) {
      formatted += '-';
    }
  }
  return formatted;
};

export const validateField = (key: string, val: string): string | null => {
  if (!val || !val.trim()) return null;
  const trimmed = val.trim();
  if (key === 'panNumber') {
    if (!PAN_REGEX.test(trimmed)) {
      return 'PAN must be 10 characters in ABCDE1234F format';
    }
  } else if (key === 'gstNumber') {
    if (!GST_REGEX.test(trimmed)) {
      return 'GST must be 15 characters in 27AAPFU0939F1ZV format';
    }
  } else if (key === 'aadhaarNumber') {
    const raw = trimmed.replace(/\D/g, '');
    if (raw.length !== 12) {
      return 'Aadhaar number must be exactly 12 digits';
    }
  } else if (key === 'phone' || key === 'contactPhone') {
    if (!PHONE_REGEX.test(trimmed.replace(/[\s-]/g, ''))) {
      return 'Phone number must be 10 to 15 digits (e.g. +919876543210)';
    }
  } else if (key === 'email' || key === 'businessEmail') {
    if (!EMAIL_REGEX.test(trimmed)) {
      return 'Please enter a valid email address';
    }
  }
  return null;
};

export const PartnerEditor: React.FC<{ id: string; onClose: () => void; section?: 'profile' | 'bank'; venueDefaults?: Record<string, string | undefined> }> = ({ id, onClose, section, venueDefaults }) => {
  const submitting = useRef(false);
  const uploadingRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const onUploadBusyChange = (busy: boolean) => { uploadingRef.current = busy; setUploading(busy); };
  const queryClient = useQueryClient();
  const { success, error } = useToast();
  const [changes, setChanges] = useState<Record<string, string>>({});
  const query = useQuery({ queryKey: ['partner', id], queryFn: () => partnersApi.getById(id) });
  const partner = query.data?.data?.data;

  const mutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, any> = { ...changes };
      if (payload.aadhaarNumber !== undefined) {
        payload.aadhaarNumber = payload.aadhaarNumber ? payload.aadhaarNumber.replace(/\D/g, '') : '';
      }
      return partnersApi.update(id, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['partners'] });
      queryClient.invalidateQueries({ queryKey: ['venue'] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['partner', id] });
      queryClient.invalidateQueries({ queryKey: ['bank-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['bank-account'] });
      success('Partner details saved'); onClose();
    },
    onSettled: () => { submitting.current = false; },
    onError: (err: any) => {
      const message = err?.response?.data?.message;
      error(Array.isArray(message) ? message.join(', ') : message ?? 'Failed to save partner');
    },
  });

  const value = (key: string) => {
    if (changes[key] !== undefined) return changes[key];
    if (key === 'status') return partner?.status?.toUpperCase() ?? '';
    const rawVal = (partner?.[key] || venueDefaults?.[key]) ?? '';
    if (key === 'aadhaarNumber' && rawVal) {
      return formatAadhaar(String(rawVal));
    }
    return rawVal;
  };

  const handleInputChange = (key: string, rawVal: string) => {
    let nextVal = rawVal;
    if (key === 'panNumber') {
      nextVal = rawVal.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    } else if (key === 'gstNumber') {
      nextVal = rawVal.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    } else if (key === 'aadhaarNumber') {
      nextVal = formatAadhaar(rawVal);
    }
    setChanges(previous => ({ ...previous, [key]: nextVal }));
  };

  const close = () => { if (!mutation.isPending && !uploadingRef.current) onClose(); };

  const documentFields: Record<string, { kind: PartnerDocumentKind; label: string }> = {
    avatarUrl: { kind: 'avatar', label: 'profile photo' },
    panCardUrl: { kind: 'pan', label: 'PAN document' },
    gstinDocUrl: { kind: 'gst', label: 'GST document' },
    aadhaarCardUrl: { kind: 'aadhaar', label: 'Aadhaar document' },
  };

  const visibleGroups = section === 'bank' ? [] : section === 'profile' ? groups.slice(0, 2) : groups;
  const hasGroupErrors = visibleGroups.some(group =>
    group.fields.some(([key]) => Boolean(validateField(key, value(key))))
  );

  return <Modal open onClose={close} title={section === 'bank' ? 'Review bank accounts' : 'Partner details'} size="xl" subtitle={id}>
    {query.isLoading ? <p role="status">Loading partner details...</p> : query.isError ? <div role="alert">Could not load partner details. <button className="btn-secondary" onClick={() => query.refetch()}>Retry</button></div> : partner ?
      <form className="space-y-6" onSubmit={event => {
        event.preventDefault();
        if (section === 'bank' || submitting.current || uploadingRef.current) return;
        if (hasGroupErrors) {
          error('Please resolve validation errors before saving');
          return;
        }
        submitting.current = true;
        mutation.mutate();
      }}>
        <fieldset disabled={mutation.isPending || uploading} className="space-y-6">
          <p className="text-xs text-gray-500">Created: {formatIndiaDateTime(partner.createdAt)} | Updated: {formatIndiaDateTime(partner.updatedAt)} | Venues: {partner.venueCount ?? 0}</p>
          {visibleGroups.map(group => <section key={group.title} className="space-y-3">
            <h4 className="font-semibold text-gray-900">{group.title}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{group.fields.map(([key, label]) => {
              const val = value(key);
              const err = validateField(key, val);
              const maxLength = key === 'panNumber' ? 10 : key === 'gstNumber' ? 15 : key === 'aadhaarNumber' ? 14 : undefined;
              return <div key={key}>
                <label className="block text-sm text-gray-600 space-y-1">
                  <span>{label}</span>
                  <input
                    className={`input w-full ${err ? '!border-red-500 focus:!border-red-500 focus:!ring-red-200' : ''}`}
                    value={val}
                    maxLength={maxLength}
                    required={key === 'phone' || key === 'legalName'}
                    type={key.toLowerCase().includes('email') ? 'email' : 'text'}
                    placeholder={
                      key === 'panNumber'
                        ? 'ABCDE1234F'
                        : key === 'gstNumber'
                        ? '27AAPFU0939F1ZV'
                        : key === 'aadhaarNumber'
                        ? '1234-5678-9012'
                        : undefined
                    }
                    onChange={event => handleInputChange(key, event.target.value)}
                  />
                </label>
                {err && <p role="alert" className="text-xs text-red-600 mt-1">{err}</p>}
                {documentFields[key] && <PartnerDocumentUpload partnerId={id} {...documentFields[key]} onBusyChange={onUploadBusyChange} onUploaded={url => setChanges(previous => ({ ...previous, [key]: url }))} />}
              </div>;
            })}</div>
          </section>)}
          {section !== 'bank' && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {([
              ['status', 'Account status', accountStatusOptions],
              ['kycStatus', 'Verification status', kycStatusOptions],
            ] as const).map(([key, label, options]) => (
              <label key={key} className="text-sm text-gray-600 space-y-1 block">
                <span>{label}</span>
                <SelectMenu
                  ariaLabel={label}
                  value={value(key)}
                  placeholder={`Select ${label.toLowerCase()}`}
                  options={options}
                  onChange={val => setChanges(previous => ({ ...previous, [key]: val }))}
                  disabled={mutation.isPending || uploading}
                />
              </label>
            ))}
          </div>}
          {section !== 'profile' && <section className="space-y-3">
            <h4 className="font-semibold text-gray-900">Bank accounts</h4>
            <p className="text-sm text-gray-600">Review submitted accounts here. Partners submit corrections through the partner app.</p>
            {(partner.bankAccounts ?? []).map((bank: { id: string; bankName?: string; status?: string }) => (
              <div key={bank.id} className="flex items-center justify-between gap-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{bank.bankName || 'Bank account'}</span>
                  {bank.status && <Badge status={bank.status.toLowerCase()} />}
                </div>
                <Link to={`/bank-accounts/${bank.id}`} className="text-sm font-medium text-primary-700">Review bank account</Link>
              </div>
            ))}
            {!partner.bankAccounts?.length && <p className="text-sm text-gray-500">No bank accounts submitted.</p>}
          </section>}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={mutation.isPending || uploading} onClick={close}>
            {section === 'bank' ? 'Close' : 'Cancel'}
          </button>
          {section !== 'bank' && <button type="submit" className="btn-primary"
            disabled={mutation.isPending || uploading || !Object.keys(changes).length || hasGroupErrors}>
            {mutation.isPending ? 'Saving...' : 'Save changes'}
          </button>}
        </div>
      </form> : <p>Partner not found.</p>}
  </Modal>;
};
