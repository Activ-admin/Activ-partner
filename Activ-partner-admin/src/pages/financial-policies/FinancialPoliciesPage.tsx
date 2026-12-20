import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { DateTimePicker } from '../../components/ui/DateTimePicker';
import { financialPoliciesApi, PolicyScope } from '../../api/financial-policies.api';
import { venuesApi } from '../../api/venues.api';
import { useToast } from '../../hooks/useToast';

const unwrap = (response: any) => response?.data?.data ?? response?.data ?? response;

export function FinancialPoliciesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [scope, setScope] = useState<PolicyScope>('GLOBAL');
  const [locationKey, setLocationKey] = useState('');
  const [venueId, setVenueId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [previewVenueId, setPreviewVenueId] = useState('');
  const [venueSearch, setVenueSearch] = useState('');
  const [venuePage, setVenuePage] = useState(1);
  const [ratePercent, setRatePercent] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [reason, setReason] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayReason, setHolidayReason] = useState('');

  const options = useQuery({
    queryKey: ['financial-policies', 'options', venueId],
    queryFn: () => financialPoliciesApi.options(venueId || undefined),
  });
  const optionData = unwrap(options.data) ?? {};
  const partnerPolicyScopeApproved = optionData.partnerPolicyScopeApproved === true;
  const locations: any[] = optionData.locations ?? [];
  const partners: any[] = optionData.partners ?? [];
  const activities: any[] = optionData.activities ?? [];
  const selectedLocation = locations.find(item => `${item.countryCode}|${item.stateCode}|${item.cityCode}` === locationKey);
  const maxRateBps = Number(optionData.maxRateBps ?? 10_000);
  const target = useMemo(() => ({
    policyType: 'PARTNER_COMMISSION' as const,
    scope,
    ...(scope === 'CITY' && selectedLocation ? {
      countryCode: selectedLocation.countryCode,
      stateCode: selectedLocation.stateCode,
      cityCode: selectedLocation.cityCode,
    } : {}),
    ...(scope === 'VENUE' || scope === 'ACTIVITY' ? { venueId } : {}),
    ...(scope === 'PARTNER' ? { partnerId } : {}),
    ...(scope === 'ACTIVITY' ? { activityId } : {}),
  }), [scope, selectedLocation, venueId, partnerId]);

  const history = useQuery({
    queryKey: ['financial-policies', target],
    queryFn: () => financialPoliciesApi.list(target),
    enabled: scope === 'GLOBAL' || (scope === 'CITY' ? Boolean(selectedLocation)
      : scope === 'PARTNER' ? Boolean(partnerId) : scope === 'ACTIVITY' ? Boolean(venueId && activityId) : Boolean(venueId)),
  });
  const venues = useQuery({
    queryKey: ['venues', 'financial-policy-picker', venueSearch, venuePage],
    queryFn: () => venuesApi.getAll({ page: venuePage, limit: 20, search: venueSearch || undefined }),
  });
  const effectiveVenueId = scope === 'VENUE' ? venueId : previewVenueId;
  const preview = useQuery({
    queryKey: ['financial-policies', 'preview', effectiveVenueId],
    queryFn: () => financialPoliciesApi.preview(effectiveVenueId, scope === 'ACTIVITY' ? activityId : undefined),
    enabled: Boolean(effectiveVenueId) && (scope !== 'ACTIVITY' || Boolean(activityId)),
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

  useEffect(() => {
    const now = new Date();
    const current = revisions.find(
      item => !item.cancelled_at && new Date(item.effective_from) <= now && !item.effective_to,
    );
    if (current && current.rate_bps !== undefined && current.rate_bps !== null) {
      setRatePercent(String(current.rate_bps / 100));
    }
  }, [revisions]);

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
    mutationFn: () => financialPoliciesApi.addHoliday({
      date: holidayDate,
      name: holidayName.trim(),
      reason: holidayReason.trim(),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-policies', 'banking-holidays'] });
      setHolidayDate('');
      setHolidayName('');
      setHolidayReason('');
      toast.success('Banking holiday added');
    },
    onError: (error: any) => toast.error(error?.response?.data?.message ?? 'Banking holiday could not be added'),
  });
  const removeHoliday = useMutation({
    mutationFn: ({ date, reason: removalReason }: { date: string; reason: string }) =>
      financialPoliciesApi.removeHoliday(date, removalReason),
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

  useEffect(() => {
    if (scope !== 'ACTIVITY') setActivityId('');
  }, [scope]);

  const runReset = (mode: 'current' | 'all') => {
    if (!reason.trim()) return toast.error('Audit reason is required');
    reset.mutate(mode);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">ACTIV Partner Commission</h1>
        <p className="text-sm text-gray-500">Configure the commission deducted by ACTIV from partner booking earnings. New revisions apply to eligible future quotes; historical bookings retain their frozen financial snapshots. Precedence is venue, then approved partner scope, city and global.</p>
      </div>

      <form onSubmit={submit} className="rounded-xl bg-white p-5 shadow-sm space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <span className="label">Scope</span>
            <SelectMenu
              ariaLabel="Scope"
              placeholder="Select scope"
              value={scope}
              options={[
                { value: 'GLOBAL', label: 'Global' },
                { value: 'CITY', label: 'City' },
                { value: 'PARTNER', label: 'Partner' },
                { value: 'VENUE', label: 'Venue' },
                { value: 'ACTIVITY', label: 'Activity' },
              ]}
              onChange={val => setScope(val as PolicyScope)}
            />
          </div>
          <label className="text-sm">Rate (%)
            <input className="input mt-1" type="number" min="0" max={maxRateBps / 100} step="0.01" value={ratePercent} onChange={e => setRatePercent(e.target.value)} />
          </label>
        </div>
        {scope === 'CITY' && <div>
          <span className="label">City and state</span>
          <SelectMenu
            ariaLabel="City and state"
            placeholder="Select an operating city"
            value={locationKey}
            options={locations.map(item => ({
              value: `${item.countryCode}|${item.stateCode}|${item.cityCode}`,
              label: item.label,
            }))}
            onChange={setLocationKey}
          />
        </div>}
        {scope === 'PARTNER' && <div>
          <span className="label">Partner</span>
          <SelectMenu
            ariaLabel="Partner"
            placeholder="Select partner"
            value={partnerId}
            options={partners.map(item => ({ value: item.id, label: item.label }))}
            onChange={setPartnerId}
          />
        </div>}
        <div>
          <span className="label">Active Venues</span>
          <SelectMenu
            ariaLabel="Active Venues"
            placeholder="Select active venue"
            searchable
            value={scope === 'VENUE' || scope === 'ACTIVITY' ? venueId : previewVenueId}
            options={venueItems
              .filter(v => ['published', 'approved'].includes(String(v.status || '').toLowerCase()))
              .map(venue => ({
                value: venue.id,
                label: `${venue.name} · ${venue.city ?? venue.cityCode ?? venue.city_code ?? ''}`,
              }))}
            onChange={val => {
              if (scope === 'VENUE' || scope === 'ACTIVITY') {
                setVenueId(val);
                setActivityId('');
              } else setPreviewVenueId(val);
            }}
          />
        </div>
        {scope === 'ACTIVITY' && <div>
          <span className="label">Venue activity</span>
          <SelectMenu
            ariaLabel="Venue activity"
            placeholder="Select an approved activity"
            value={activityId}
            options={activities.map(activity => ({ value: activity.id, label: `${activity.name} · ${activity.category}` }))}
            onChange={setActivityId}
          />
          {!venueId && <p className="text-xs text-gray-500">Select a venue first.</p>}
          {venueId && !activities.length && <p className="text-xs text-gray-500">No approved activities are available for this venue.</p>}
        </div>}
        <div className="grid gap-4 md:grid-cols-2">
          <label className="text-sm">Effective from (optional)
            <DateTimePicker value={effectiveFrom} onChange={setEffectiveFrom} />
          </label>
          <label className="text-sm">Audit reason
            <input className="input mt-1" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why is this changing?" required />
          </label>
        </div>
        <div className="flex gap-3">
          <button className="btn-primary disabled:opacity-50" disabled={save.isPending || (scope === 'PARTNER' && !partnerPolicyScopeApproved)}>Save revision</button>
          {scope !== 'GLOBAL' && <button type="button" className="btn-secondary" onClick={() => runReset('current')} disabled={reset.isPending}>Reset current</button>}
          {scope !== 'GLOBAL' && <button type="button" className="btn-secondary" onClick={() => runReset('all')} disabled={reset.isPending}>Reset current and cancel scheduled</button>}
        </div>
      </form>

      {effective && effectiveVenueId && <section className="rounded-xl bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Effective preview for {effective.venue?.name}</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {[['Partner commission', effective.partnerCommission], ['Resolved customer platform fee (read-only)', effective.customerPlatformFee]].map(([label, item]: any) =>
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
        <div>
          <h2 className="font-semibold">Banking holidays</h2>
          <p className="text-sm text-gray-500">Approved IST accounting dates excluded from T+2 working-day settlement eligibility.</p>
        </div>
        <form className="grid gap-3 md:grid-cols-[10rem_1fr_1fr_auto]" onSubmit={event => {
          event.preventDefault();
          if (!holidayDate || !holidayName.trim() || !holidayReason.trim()) {
            toast.error('Date, description and audit reason are required');
            return;
          }
          addHoliday.mutate();
        }}>
          <DateTimePicker showTime={false} placeholder="dd-mm-yyyy" value={holidayDate} onChange={setHolidayDate} />
          <input aria-label="Holiday description" className="input" placeholder="Holiday description" value={holidayName} onChange={event => setHolidayName(event.target.value)} required />
          <input aria-label="Holiday audit reason" className="input" placeholder="Approval / audit reason" value={holidayReason} onChange={event => setHolidayReason(event.target.value)} required />
          <button className="btn-primary disabled:opacity-50" disabled={addHoliday.isPending}>Add</button>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Accounting date</th><th className="p-2">Description</th><th className="p-2">Approval reason</th><th className="p-2">Action</th></tr></thead><tbody>
          {holidayItems.map(item => {
            const date = String(item.holidayDate ?? item.holiday_date).slice(0, 10);
            return <tr className="border-b" key={date}>
              <td className="p-2">{date}</td>
              <td className="p-2">{item.name}</td>
              <td className="p-2">{item.reason}</td>
              <td className="p-2"><button type="button" className="btn-secondary" disabled={removeHoliday.isPending} onClick={() => {
                const removalReason = window.prompt('Audit reason for removing this holiday');
                if (removalReason?.trim()) removeHoliday.mutate({ date, reason: removalReason.trim() });
              }}>Remove</button></td>
            </tr>;
          })}
          {!holidayItems.length && <tr><td colSpan={4} className="p-4 text-gray-500">No approved banking holidays.</td></tr>}
        </tbody></table></div>
      </section>
    </div>
  );
}
