import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { DateTimePicker } from '../../components/ui/DateTimePicker';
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
  const [ratePercent, setRatePercent] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [reason, setReason] = useState('');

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
        <p className="text-sm text-gray-500">Partner commission and customer platform fee are versioned independently. New revisions apply to eligible future quotes; historical bookings retain their frozen financial snapshots. Precedence is venue, then approved partner scope, city and global. Partner-specific policies remain unavailable until explicitly approved in both backends.</p>
      </div>

      <form onSubmit={submit} className="rounded-xl bg-white p-5 shadow-sm space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <span className="label">Policy</span>
            <SelectMenu
              ariaLabel="Policy"
              placeholder="Select policy"
              value={policyType}
              options={[
                { value: 'PARTNER_COMMISSION', label: 'Partner commission' },
                { value: 'CUSTOMER_PLATFORM_FEE', label: 'Customer platform fee' },
              ]}
              onChange={val => setPolicyType(val as PolicyType)}
            />
          </div>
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
            value={scope === 'VENUE' ? venueId : previewVenueId}
            options={venueItems
              .filter(v => ['published', 'approved'].includes(String(v.status || '').toLowerCase()))
              .map(venue => ({
                value: venue.id,
                label: `${venue.name} · ${venue.city ?? venue.cityCode ?? venue.city_code ?? ''}`,
              }))}
            onChange={val => scope === 'VENUE' ? setVenueId(val) : setPreviewVenueId(val)}
          />
        </div>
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
    </div>
  );
}
