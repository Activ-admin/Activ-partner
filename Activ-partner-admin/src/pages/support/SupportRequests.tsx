import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Mail, Paperclip, Search } from 'lucide-react';
import { supportApi } from '../../api/support.api';
import { Pagination } from '../../components/ui/Pagination';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { Badge } from '../../components/ui/Badge';
import { resolveAssetUrl } from '../../utils/documents';
import { formatIndiaDateTime } from '../../utils/indiaDate';

export const SupportRequests: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'All' | 'Pending' | 'In Progress' | 'Resolved' | 'Cancelled'>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [reason, setReason] = useState('');
  const limit = 15;
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const statusMutation = useMutation({
    mutationFn: (payload: { status: string; adminNotes?: string }) =>
      supportApi.updateRequest(id!, payload),
    onSuccess: () => {
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['support-request', id] });
      queryClient.invalidateQueries({ queryKey: ['support-requests'] });
    },
  });
  const list = useQuery({
    queryKey: ['support-requests', page, debouncedSearch],
    queryFn: () => supportApi.getRequests({ page, limit, search: debouncedSearch || undefined }),
    enabled: !id,
  });
  const detail = useQuery({
    queryKey: ['support-request', id],
    queryFn: () => supportApi.getRequestById(id!),
    enabled: !!id,
    retry: false,
  });
  const query = id ? detail : list;
  const request = detail.data?.data.data;
  const requests = list.data?.data.data;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          {id && <Link to="/support/requests" className="mb-3 inline-flex items-center gap-2 text-sm text-primary-700"><ArrowLeft size={16} /> All support requests</Link>}
          <h2 className="text-xl font-bold text-gray-900">{id ? 'Support Request' : 'Support Requests'}</h2>
          <p className="text-sm text-gray-500 mt-1">Messages submitted by partners</p>
        </div>
        {!id && (
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search by Email and Subject."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="input pl-9 w-72"
            />
          </div>
        )}
      </div>

      {query.isLoading ? <p className="py-12 text-center text-gray-500">Loading...</p> : query.isError ? (
        <div role="alert" className="card p-6 text-center">
          <p className="text-gray-600">Could not load this {id ? 'request. It may have been deleted.' : 'list.'}</p>
          <button type="button" onClick={() => query.refetch()} className="btn-secondary mt-3">Try again</button>
        </div>
      ) : id && request ? (
        <article className="card p-5 sm:p-7 space-y-5">
          <div className="flex justify-between gap-4 flex-wrap">
            <h3 className="text-lg font-semibold text-gray-900 break-words"><Mail size={18} className="inline mr-2" />{request.subject}</h3>
            <div className="w-44">
              <SelectMenu
                ariaLabel="Request status"
                placeholder="Select status"
                value={selectedStatus || (request.status || 'pending').toLowerCase()}
                disabled={statusMutation.isPending || (request.status || '').toLowerCase() === 'resolved'}
                options={[
                  { value: 'pending', label: 'Pending' },
                  { value: 'in_progress', label: 'In Progress' },
                  { value: 'resolved', label: 'Resolved' },
                  { value: 'cancelled', label: 'Cancelled' },
                ]}
                onChange={(val) => setSelectedStatus(val)}
              />
            </div>
          </div>
          <p className="text-xs text-gray-500">Submitted {formatIndiaDateTime(request.created_at)}</p>
          <p className="whitespace-pre-wrap break-words text-sm text-gray-800">{request.message}</p>
          {Array.isArray(request.attachments) && request.attachments.length > 0 && (
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <h4 className="text-sm font-semibold">Attachments</h4>
              {request.attachments.map((attachment, index) => (
                <a key={index} href={resolveAssetUrl(attachment.url)} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-sm text-primary-700 underline break-all"><Paperclip size={14} />{attachment.originalName || `Attachment ${index + 1}`}</a>
              ))}
            </div>
          )}
          {(request.status || '').toLowerCase() !== 'resolved' && (
            <div className="border-t border-gray-100 pt-4 space-y-3">
              <label className="block">
                <span className="label">Reason / Resolution note</span>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Add a reason or resolution note for the vendor..."
                  className="input"
                  disabled={statusMutation.isPending}
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={statusMutation.isPending}
                  onClick={() =>
                    statusMutation.mutate({
                      status: selectedStatus || (request.status || 'pending').toLowerCase(),
                      ...(reason.trim() ? { adminNotes: reason.trim() } : {}),
                    })
                  }
                >
                  {statusMutation.isPending ? 'Updating...' : 'Update status'}
                </button>
              </div>
            </div>
          )}
        </article>
      ) : !id ? (() => {
        const tabMap: Record<string, string | undefined> = {
          All: undefined,
          Pending: 'pending',
          'In Progress': 'in_progress',
          Resolved: 'resolved',
          Cancelled: 'cancelled',
        };
        const items = requests?.items ?? [];
        const tabFiltered = tabMap[activeTab]
          ? items.filter((item) => item.status?.toLowerCase() === tabMap[activeTab])
          : items;
        const filtered = tabFiltered;

        return (
          <div className="bg-white rounded-xl border border-gray-100">
            <div className="flex gap-1 px-5 border-b border-gray-100 overflow-x-auto">
              {(['All', 'Pending', 'In Progress', 'Resolved', 'Cancelled'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => { setActiveTab(tab); setPage(1); }}
                  className={`px-3 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                    activeTab === tab
                      ? 'border-primary-600 text-primary-700'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto" role="region" aria-label="Scrollable table" tabIndex={0}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-50">
                    {['Partner', 'Venue', 'Subject', 'Message', 'Status', 'Submitted', ''].map((h) => (
                      <th
                        key={h}
                        className="text-left px-5 py-3 text-xs font-medium text-gray-400 uppercase tracking-wide"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center py-16 text-gray-400 text-sm">
                        No support requests found
                      </td>
                    </tr>
                  ) : (
                    filtered.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => navigate(`/support/requests/${encodeURIComponent(item.id)}`)}
                        className="border-b border-gray-50 hover:bg-gray-50/50 cursor-pointer"
                      >
                        <td className="px-5 py-3.5 text-gray-700">
                          {(item as any).partners?.partner_business_profiles?.owner_name ??
                            (item as any).partner?.ownerName ??
                            (item as any).partner?.name ??
                            '—'}
                          {(item as any).partners?.partner_business_profiles?.email && (
                            <p className="text-xs text-gray-400 mt-0.5">
                              {(item as any).partners.partner_business_profiles.email}
                            </p>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-gray-700">
                          {(item as any).partners?.venues?.[0]?.name ??
                            (item as any).venue?.name ??
                            (item as any).partner?.venues?.[0]?.name ??
                            '—'}
                        </td>
                        <td className="px-5 py-3.5 font-medium text-gray-900">
                          {item.subject}
                        </td>
                        <td className="px-5 py-3.5 text-gray-600 max-w-xs truncate">
                          {item.message}
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge status={item.status} />
                        </td>
                        <td className="px-5 py-3.5 text-gray-400 text-xs whitespace-nowrap">
                          {formatIndiaDateTime(item.created_at)}
                        </td>
                        <td className="px-5 py-3.5">
                          <Link to={`/support/requests/${encodeURIComponent(item.id)}`}>
                            <ArrowRight size={14} className="text-gray-300" />
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {(requests?.total ?? 0) > limit && (
              <div className="border-t p-4">
                <Pagination page={page} limit={limit} total={requests!.total} onPageChange={setPage} />
              </div>
            )}
          </div>
        );
      })() : null}
    </div>
  );
};
