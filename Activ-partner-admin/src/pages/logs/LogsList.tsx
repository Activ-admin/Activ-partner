import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Eye, RefreshCw, RotateCcw, Search, ScrollText, X } from 'lucide-react';
import { logsApi, type ActivityLog } from '../../api/logs.api';
import { Pagination } from '../../components/ui/Pagination';
import { Modal } from '../../components/ui/Modal';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { DateTimePicker } from '../../components/ui/DateTimePicker';
import { actionLabel, localDateBoundary, resourceLabel } from './logPresentation';
import { formatIndiaDateTime } from '../../utils/indiaDate';

const limit = 25;

const targetLink = (log: ActivityLog): { label: string; path: string } | null => {
  const id = log.targetId ? encodeURIComponent(log.targetId) : '';
  const resource = log.resource.toLowerCase().replace(/_/g, '-');
  if (resource === 'financial-policies' || resource === 'financial-policy-revision') {
    return { label: 'View policies', path: '/financial-policies' };
  }
  const exactRoutes: Record<string, { label: string; path: string }> = {
    venue: { label: 'View venue', path: `/venues/${id}` },
    venues: { label: 'View venue', path: `/venues/${id}` },
    support: { label: 'View request', path: `/support/callback/${id}` },
    'bank-account': { label: 'View bank account', path: `/bank-accounts/${id}` },
    'bank-accounts': { label: 'View bank account', path: `/bank-accounts/${id}` },
    'partner-bank-account': { label: 'View bank account', path: `/bank-accounts/${id}` },
    'partner-bank-accounts': { label: 'View bank account', path: `/bank-accounts/${id}` },
    'gst-verification': { label: 'View GST request', path: `/gst-verification/${id}` },
    'partner-gst-verification-request': { label: 'View GST request', path: `/gst-verification/${id}` },
    'partner-gst-verification-requests': { label: 'View GST request', path: `/gst-verification/${id}` },
    'venue-request': { label: 'View venue request', path: `/venue-requests/${id}` },
    'venue-requests': { label: 'View venue request', path: `/venue-requests/${id}` },
  };
  if (id && exactRoutes[resource]) return exactRoutes[resource];

  const sectionRoutes: Record<string, { label: string; path: string }> = {
    categories: { label: 'View categories', path: '/categories' },
    questions: { label: 'View questions', path: '/questions' },
    users: { label: 'View users', path: '/users' },
    partners: { label: 'View partners', path: '/partners' },
    commission: { label: 'View commissions', path: '/commissions' },
    faqs: { label: 'View FAQs', path: '/faqs' },
    legal: { label: 'View legal', path: '/legal' },
  };
  return sectionRoutes[resource] ?? null;
};

export const LogsList: React.FC = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [resource, setResource] = useState('');
  const [outcome, setOutcome] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<ActivityLog | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!selectedLog) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedLog(null); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selectedLog]);

  const { data: resourcesData } = useQuery({
    queryKey: ['admin-log-resources'],
    queryFn: logsApi.getResources,
  });
  const resources: string[] = resourcesData?.data?.data ?? [];

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-logs', debouncedSearch, resource, outcome, from, to, page],
    queryFn: () => logsApi.getAll({ page, limit, search: debouncedSearch || undefined,
      resource: resource || undefined, outcome: outcome || undefined,
      from: localDateBoundary(from), to: localDateBoundary(to, true) }),
    refetchInterval: 30000,
  });
  const logs: ActivityLog[] = data?.data?.data?.items ?? [];
  const total: number = data?.data?.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Activity Logs</h2>
          <p className="text-sm text-gray-500 mt-0.5">{total.toLocaleString('en-IN')} recorded events, newest first</p>
        </div>
        <button type="button" onClick={() => void refetch()} disabled={isFetching}
          title="Refresh logs" aria-label="Refresh logs"
          className="h-9 w-9 flex items-center justify-center rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50">
          <RefreshCw size={16} className={isFetching ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="bg-white border border-gray-100 rounded-lg overflow-hidden">
        <div className="flex flex-wrap gap-3 p-4 border-b border-gray-100">
          <label className="relative flex-1 min-w-52">
            <span className="sr-only">Search logs</span>
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input className="input pl-9 w-full" placeholder="Search actions, people or IDs..." value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </label>
          <SelectMenu ariaLabel="Resource" className="w-full sm:w-44" value={resource}
            placeholder="All resources"
            options={[{ value: '', label: 'All resources' }, ...resources.map(item => ({ value: item, label: resourceLabel(item) }))]}
            onChange={(value) => { setResource(value); setPage(1); }} />
          <SelectMenu ariaLabel="Result" className="w-full sm:w-36" value={outcome}
            placeholder="All results"
            options={[{ value: '', label: 'All results' }, { value: 'success', label: 'Success' }, { value: 'failed', label: 'Failed' }]}
            onChange={(value) => { setOutcome(value); setPage(1); }} />
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>From</span>
            <div className="w-36">
              <DateTimePicker
                value={from}
                onChange={(val) => { setFrom(val); setPage(1); }}
                showTime={false}
                placeholder="From date"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>To</span>
            <div className="w-36">
              <DateTimePicker
                value={to}
                onChange={(val) => { setTo(val); setPage(1); }}
                showTime={false}
                placeholder="To date"
              />
            </div>
          </div>
          <button type="button" title="Reset filters" aria-label="Reset filters"
            onClick={() => { setSearch(''); setDebouncedSearch(''); setResource(''); setOutcome(''); setFrom(''); setTo(''); setPage(1); }}
            className="h-9 w-9 flex items-center justify-center rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50">
            <RotateCcw size={16} />
          </button>
        </div>

        <div className="overflow-x-auto" role="region" aria-label="Scrollable table" tabIndex={0}>
          <table className="w-full min-w-[68rem] text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                {['When', 'Action', 'Actor', 'Resource', 'Result', 'Target', ''].map((heading, index) =>
                  <th key={`${heading}-${index}`} className="text-left px-5 py-3 text-xs font-medium text-gray-400 uppercase">{heading}</th>)}
              </tr>
            </thead>
            <tbody>
              {isLoading ? <tr><td colSpan={7} className="text-center py-14 text-gray-400">Loading logs...</td></tr>
                : isError ? <tr><td colSpan={7} className="text-center py-14 text-red-500">Unable to load logs. Try refreshing.</td></tr>
                : logs.length === 0 ? <tr><td colSpan={7} className="text-center py-14 text-gray-400">
                  <ScrollText size={28} className="mx-auto mb-2 text-gray-300" />No activity found
                </td></tr>
                : logs.map((log) => {
                  const target = targetLink(log);
                  return <tr key={log.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                    <td className="px-5 py-3.5 text-gray-500 whitespace-nowrap" title={formatIndiaDateTime(log.createdAt)}>
                      {formatIndiaDateTime(log.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-gray-900 min-w-48">{actionLabel(log)}</td>
                    <td className="px-5 py-3.5 text-gray-600 min-w-40">{log.actor || 'System / unknown'}</td>
                    <td className="px-5 py-3.5 text-gray-600 capitalize min-w-40">{resourceLabel(log.resource)}</td>
                    <td className="px-5 py-3.5">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${log.details?.outcome === 'failed'
                        ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
                        {log.details?.outcome === 'failed' ? 'Failed' : 'Success'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-gray-500">
                      {target ? <button type="button" onClick={() => navigate(target.path)}
                        className="inline-flex items-center gap-1 text-primary-600 whitespace-nowrap hover:underline" title={log.targetId}>
                        {target.label} <ArrowUpRight size={13} />
                      </button> : <span title={log.targetId}>{!log.targetId ? '—' : log.targetId.length > 16 ? `${log.targetId.slice(0, 8)}...` : log.targetId}</span>}
                    </td>
                    <td className="px-5 py-3.5">
                      <button type="button" onClick={() => setSelectedLog(log)} title="View event details"
                        aria-label={`View details for ${actionLabel(log)}`}
                        className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900">
                        <Eye size={17} />
                      </button>
                    </td>
                  </tr>;
                })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-500 sm:hidden">Swipe sideways to view all columns and actions.</p>
        {total > limit && <Pagination page={page} limit={limit} total={total} onPageChange={setPage} />}
      </div>

      {selectedLog && <Modal open onClose={() => setSelectedLog(null)} title="Event details" size="lg">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-gray-900">{actionLabel(selectedLog)}</h3>
              <p className="text-sm text-gray-500 mt-1">{formatIndiaDateTime(selectedLog.createdAt, { dateStyle: 'full', timeStyle: 'medium' })}</p>
            </div>
          </div>
          <dl className="grid grid-cols-[100px_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm border-t border-gray-100 pt-4">
            <dt className="text-gray-500">Result</dt>
            <dd className="text-gray-900">
              {selectedLog.details.outcome === 'failed'
                ? `Failed${selectedLog.details.statusCode ? ` (error ${selectedLog.details.statusCode})` : ''}`
                : 'Success'}
            </dd>
            <dt className="text-gray-500">Actor</dt><dd className="text-gray-900 break-words">{selectedLog.actor || 'System / unknown'}</dd>
            <dt className="text-gray-500">Resource</dt><dd className="text-gray-900 capitalize">{resourceLabel(selectedLog.resource)}</dd>
            {selectedLog.details.decision && <><dt className="text-gray-500">Decision</dt><dd className="text-gray-900 capitalize">{selectedLog.details.decision}</dd></>}
            <dt className="col-span-2 text-gray-500 sm:col-span-1">Target</dt>
            <dd className="col-span-2 min-w-0 text-gray-900 sm:col-span-1">
              {targetLink(selectedLog) ? (
                <button
                  type="button"
                  onClick={() => navigate(targetLink(selectedLog)!.path)}
                  className="inline-flex items-center gap-1 text-primary-600 whitespace-nowrap hover:underline"
                  title={selectedLog.targetId}
                >
                  {targetLink(selectedLog)!.label} <ArrowUpRight size={13} />
                </button>
              ) : selectedLog.targetId ? (
                <code tabIndex={0} aria-label="Target ID" title={selectedLog.targetId}
                  className="block max-w-full overflow-x-auto whitespace-nowrap py-1 text-xs select-all">
                  {selectedLog.targetId}
                </code>
              ) : 'General operation'}
            </dd>
          </dl>
        </div>
      </Modal>}
    </div>
  );
};
