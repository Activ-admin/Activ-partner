import { FormEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { financialPoliciesApi, PolicyScope, PolicyType } from '../../api/financial-policies.api';
import { venuesApi } from '../../api/venues.api';
import { useToast } from '../../hooks/useToast';

const unwrap = (response: any) => response?.data?.data ?? response?.data ?? response;

export function FinancialPoliciesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [policyType, setPolicyType] = useState<PolicyType>('PARTNER_COMMISSION');
  const [scope, setScope] = useState<PolicyScope>('GLOBAL');
  const [locationKey, setLocationKey] = useState('');
  const [venueId, setVenueId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [previewVenueId, setPreviewVenueId] = useState('');
  const [venueSearch, setVenueSearch] = useState('');
  const [venuePage, setVenuePage] = useState(1);
  const [ratePercent, setRatePercent] = useState('2');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [reason, setReason] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayReason, setHolidayReason] = useState('');

  const options = useQuery({
    queryKey: ['financial-policies', 'options'],
    queryFn: financialPoliciesApi.options,
  });
  const optionData = unwrap(options.data) ?? {};
  const partnerPolicyScopeApproved = optionData.partnerPolicyScopeApproved === true;
  const locations: any[] = optionData.locations ?? [];
  const partners: any[] = optionData.partners ?? [];
  const selectedLocation = locations.find(item => `${item.countryCode}|${item.stateCode}|${item.cityCode}` === locationKey);
  const maxRateBps = Number(optionData.maxRateBps ?? 10_000);
  const target = useMemo(() => ({
    policyType,
    scope,
    ...(scope === 'CITY' && selectedLocation ? {
      countryCode: selectedLocation.countryCode,
      stateCode: selectedLocation.stateCode,
      cityCode: selectedLocation.cityCode,
    } : {}),
    ...(scope === 'VENUE' ? { venueId } : {}),
    ...(scope === 'PARTNER' ? { partnerId } : {}),
  }), [policyType, scope, selectedLocation, venueId, partnerId]);

  const history = useQuery({
    queryKey: ['financial-policies', target],
    queryFn: () => financialPoliciesApi.list(target),
    enabled: scope === 'GLOBAL' || (scope === 'CITY' ? Boolean(selectedLocation)
      : scope === 'PARTNER' ? Boolean(partnerId) : Boolean(venueId)),
  });
  const venues = useQuery({
    queryKey: ['venues', 'financial-policy-picker', venueSearch, venuePage],
    queryFn: () => venuesApi.getAll({ page: venuePage, limit: 20, search: venueSearch || undefined }),
  });
  const effectiveVenueId = scope === 'VENUE' ? venueId : previewVenueId;
  const preview = useQuery({
    queryKey: ['financial-policies', 'preview', effectiveVenueId],
    queryFn: () => financialPoliciesApi.preview(effectiveVenueId),
    enabled: Boolean(effectiveVenueId),
  });
  const venueItems: any[] = unwrap(venues.data)?.items ?? [];
  const venuePagination = unwrap(venues.data) ?? {};
  const revisions: any[] = unwrap(history.data) ?? [];
  const effective = unwrap(preview.data);
  const holidays = useQuery({
    queryKey: ['financial-policies', 'banking-holidays'],
    queryFn: financialPoliciesApi.holidays,
  });
  const holidayItems: any[] = unwrap(holidays.data) ?? [];

  const save = useMutation({
    mutationFn: () => financialPoliciesApi.create({
      ...target,
      rateBps: Math.round(Number(ratePercent) * 100),
      ...(effectiveFrom ? { effectiveFrom: new Date(effectiveFrom).toISOString() } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-policies'] });
      toast.success('Policy revision saved');
      setReason('');
    },
    onError: (error: any) => toast.error(error?.response?.data?.message ?? 'Policy could not be saved'),
  });
  const reset = useMutation({
    mutationFn: (mode: 'current' | 'all') => financialPoliciesApi.reset({ ...target, mode, reason: reason.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-policies'] });
      toast.success('Override reset to inheritance');
    },
    onError: (error: any) => toast.error(error?.response?.data?.message ?? 'Override could not be reset'),
  });
  const addHoliday = useMutation({
    mutationFn: () => financialPoliciesApi.addHoliday({ date: holidayDate, name: holidayName.trim(), reason: holidayReason.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-policies', 'banking-holidays'] });
      setHolidayDate(''); setHolidayName(''); setHolidayReason('');
      toast.success('Banking holiday added');
    },
    onError: (error: any) => toast.error(error?.response?.data?.message ?? 'Banking holiday could not be added'),
  });
  const removeHoliday = useMutation({
    mutationFn: ({ date, reason }: { date: string; reason: string }) => financialPoliciesApi.removeHoliday(date, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-policies', 'banking-holidays'] });
      toast.success('Banking holiday removed');
    },
    onError: (error: any) => toast.error(error?.response?.data?.message ?? 'Banking holiday could not be removed'),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const bps = Number(ratePercent) * 100;
    if (!Number.isInteger(bps) || bps < 0 || bps > maxRateBps) {
      toast.error(`Enter a percentage from 0 to ${maxRateBps / 100} with at most two decimals`);
      return;
    }
    if (!reason.trim()) return toast.error('Audit reason is required');
    if (scope === 'PARTNER' && !partnerPolicyScopeApproved) return toast.error('Partner policy scope is awaiting business approval');
    if (effectiveFrom && Number.isNaN(new Date(effectiveFrom).getTime())) return toast.error('Enter a valid effective date');
    save.mutate();
  };

  const runReset = (mode: 'current' | 'all') => {
    if (!reason.trim()) return toast.error('Audit reason is required');
    reset.mutate(mode);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Financial policies</h1>
        <p className="text-sm text-gray-500">Partner commission and customer platform fee are versioned independently. Proposed precedence: venue, partner, city, global. Business approval is required before production activation.</p>
      </div>

      <form onSubmit={submit} className="rounded-xl bg-white p-5 shadow-sm space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <label className="text-sm">Policy
            <select className="mt-1 w-full rounded border p-2" value={policyType} onChange={e => setPolicyType(e.target.value as PolicyType)}>
              <option value="PARTNER_COMMISSION">Partner commission</option>
              <option value="CUSTOMER_PLATFORM_FEE">Customer platform fee</option>
            </select>
          </label>
          <label className="text-sm">Scope
            <select className="mt-1 w-full rounded border p-2" value={scope} onChange={e => setScope(e.target.value as PolicyScope)}>
              <option value="GLOBAL">Global</option><option value="CITY">City</option><option value="PARTNER">Partner</option><option value="VENUE">Venue</option>
            </select>
          </label>
          <label className="text-sm">Rate (%)
            <input className="mt-1 w-full rounded border p-2" type="number" min="0" max={maxRateBps / 100} step="0.01" value={ratePercent} onChange={e => setRatePercent(e.target.value)} />
          </label>
        </div>
        {scope === 'CITY' && <label className="block text-sm">City and state
          <select className="mt-1 w-full rounded border p-2" value={locationKey} onChange={e => setLocationKey(e.target.value)} required>
            <option value="">Select an operating city</option>
            {locations.map(item => <option key={`${item.countryCode}|${item.stateCode}|${item.cityCode}`} value={`${item.countryCode}|${item.stateCode}|${item.cityCode}`}>{item.label}</option>)}
          </select>
        </label>}
        {scope === 'PARTNER' && <label className="block text-sm">Partner
          <select className="mt-1 w-full rounded border p-2" value={partnerId} onChange={e => setPartnerId(e.target.value)} required>
            <option value="">Select partner</option>
            {partners.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>}
        <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto_auto]">
          <input aria-label="Search venues" className="rounded border p-2" value={venueSearch} onChange={e => { setVenueSearch(e.target.value); setVenuePage(1); }} placeholder="Search venues" />
          <label className="text-sm">{scope === 'VENUE' ? 'Venue' : 'Preview venue'}
          <select className="mt-1 w-full rounded border p-2" value={scope === 'VENUE' ? venueId : previewVenueId} onChange={e => scope === 'VENUE' ? setVenueId(e.target.value) : setPreviewVenueId(e.target.value)} required={scope === 'VENUE'}>
            <option value="">Select venue</option>
            {venueItems.map(venue => <option key={venue.id} value={venue.id}>{venue.name} · {venue.city ?? venue.cityCode ?? venue.city_code}</option>)}
          </select>
          </label>
          <button type="button" className="rounded border px-3" disabled={venuePage <= 1} onClick={() => setVenuePage(page => page - 1)}>Previous</button>
          <button type="button" className="rounded border px-3" disabled={venueItems.length < 20 || venuePage >= Number(venuePagination.totalPages ?? Infinity)} onClick={() => setVenuePage(page => page + 1)}>Next</button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="text-sm">Effective from (optional)
            <input className="mt-1 w-full rounded border p-2" type="datetime-local" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} />
          </label>
          <label className="text-sm">Audit reason
            <input className="mt-1 w-full rounded border p-2" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why is this changing?" required />
          </label>
        </div>
        <div className="flex gap-3">
          <button className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50" disabled={save.isPending || (scope === 'PARTNER' && !partnerPolicyScopeApproved)}>Save revision</button>
          {scope !== 'GLOBAL' && <button type="button" className="rounded border px-4 py-2" onClick={() => runReset('current')} disabled={reset.isPending}>Reset current</button>}
          {scope !== 'GLOBAL' && <button type="button" className="rounded border px-4 py-2" onClick={() => runReset('all')} disabled={reset.isPending}>Reset current and cancel scheduled</button>}
        </div>
      </form>

      {effective && effectiveVenueId && <section className="rounded-xl bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Effective preview for {effective.venue?.name}</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {[['Partner commission', effective.partnerCommission], ['Customer platform fee', effective.customerPlatformFee]].map(([label, item]: any) =>
            <div key={label} className="rounded border p-3"><div className="text-sm text-gray-500">{label}</div><div className="text-xl font-semibold">{(item.rate_bps / 100).toFixed(2)}%</div><div className="text-xs text-gray-500">{item.scope === 'VENUE' ? 'Venue override' : item.scope === 'PARTNER' ? 'Inherited from partner' : item.scope === 'CITY' ? 'Inherited from city' : 'Inherited from global'} · version {item.version}</div></div>)}
        </div>
      </section>}

      <section className="rounded-xl bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Revision history</h2>
        <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Version</th><th className="p-2">Rate</th><th className="p-2">Effective</th><th className="p-2">Status</th><th className="p-2">Reason</th></tr></thead><tbody>
          {revisions.map(item => <tr className="border-b" key={item.id}><td className="p-2">{item.version}</td><td className="p-2">{(item.rate_bps / 100).toFixed(2)}%</td><td className="p-2">{new Date(item.effective_from).toLocaleString()}</td><td className="p-2">{item.cancelled_at ? `Cancelled · ${new Date(item.cancelled_at).toLocaleString()}` : new Date(item.effective_from) > new Date() ? 'Scheduled' : item.effective_to ? `Ended · ${new Date(item.effective_to).toLocaleString()}` : 'Current'}</td><td className="p-2">{item.cancel_reason || item.reason || '—'}</td></tr>)}
          {!revisions.length && <tr><td className="p-4 text-gray-500" colSpan={5}>Select a target to view its history.</td></tr>}
        </tbody></table></div>
      </section>

      <section className="rounded-xl bg-white p-5 shadow-sm space-y-4">
        <div><h2 className="font-semibold">Banking holidays</h2><p className="text-sm text-gray-500">Approved IST accounting dates excluded from T+2 working-day settlement eligibility.</p></div>
        <form className="grid gap-3 md:grid-cols-[10rem_1fr_1fr_auto]" onSubmit={event => {
          event.preventDefault();
          if (!holidayDate || !holidayName.trim() || !holidayReason.trim()) return toast.error('Date, description and audit reason are required');
          addHoliday.mutate();
        }}>
          <input aria-label="Holiday date" type="date" className="rounded border p-2" value={holidayDate} onChange={event => setHolidayDate(event.target.value)} required />
          <input aria-label="Holiday description" className="rounded border p-2" placeholder="Holiday description" value={holidayName} onChange={event => setHolidayName(event.target.value)} required />
          <input aria-label="Holiday audit reason" className="rounded border p-2" placeholder="Approval / audit reason" value={holidayReason} onChange={event => setHolidayReason(event.target.value)} required />
          <button className="btn-primary" disabled={addHoliday.isPending}>Add</button>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Accounting date</th><th className="p-2">Description</th><th className="p-2">Approval reason</th><th className="p-2">Action</th></tr></thead><tbody>
          {holidayItems.map(item => { const date = String(item.holidayDate).slice(0, 10); return <tr className="border-b" key={date}><td className="p-2">{date}</td><td className="p-2">{item.name}</td><td className="p-2">{item.reason}</td><td className="p-2"><button type="button" className="btn-secondary" disabled={removeHoliday.isPending} onClick={() => { const reason = window.prompt('Audit reason for removing this holiday'); if (reason?.trim()) removeHoliday.mutate({ date, reason: reason.trim() }); }}>Remove</button></td></tr>; })}
          {!holidayItems.length && <tr><td colSpan={4} className="p-4 text-gray-500">No approved banking holidays.</td></tr>}
        </tbody></table></div>
      </section>
    </div>
  );
}
