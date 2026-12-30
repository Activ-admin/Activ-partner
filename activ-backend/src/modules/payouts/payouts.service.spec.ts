import { PDFDocument, PDFPage } from 'pdf-lib';
import { PayoutsService } from './payouts.service';
import { PayoutQueryDto } from './dto/payout-query.dto';

describe('database payout history', () => {
  const record = { id: 'payout', reference: '=REFERENCE', amount_paise: 12550n,
    status: 'SUCCESS', payout_date: new Date('2026-10-09T20:00:00Z'), failure_reason: null,
    bank_account: { bank_name: 'Test Bank', account_number: '1234567890' } };
  const canonical = { id: 'payout', source: 'manual', reference: '=REFERENCE', amount_paise: 12550n,
    commission_paise: 0n, adjustments_paise: 0n, status: 'success', raw_status: 'SUCCESS',
    expected_at: new Date('2026-10-09T20:00:00Z'), payout_at: new Date('2026-10-09T20:00:00Z'),
    provider_reference: null, bank_utr: null, failure_reason: null, bank_name: 'Test Bank',
    account_last4: '7890', hold_reason: null, allocated_booking_count: 0,
    credited_paise: 12550n, total_count: 1n };
  let prisma: any, service: PayoutsService;
  beforeEach(() => {
    prisma = { partner_payouts: { findMany: jest.fn().mockResolvedValue([record]),
      count: jest.fn().mockResolvedValue(1), create: jest.fn().mockResolvedValue(record) },
      partner_business_profiles: { findUnique: jest.fn().mockResolvedValue({ owner_name: 'Owner' }) },
      partner_users: { findFirst: jest.fn().mockResolvedValue(null) },
      partners: { findUnique: jest.fn().mockResolvedValue({ id: 'partner' }) },
      partner_bank_accounts: { findFirst: jest.fn().mockResolvedValue({ id: 'bank' }) },
      $queryRaw: jest.fn().mockResolvedValue([canonical]) };
    service = new PayoutsService(prisma);
  });
  it('restricts the single statement to the partner and payout ID', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.statement('owner', 'selected')).rejects.toThrow('Payout not found');
    const sql = prisma.$queryRaw.mock.calls[0][0];
    expect(sql.text).toMatch(/WHERE partner_id = \$2::uuid\s+AND source IN \('automated', 'manual'\)\s+AND id = \$3::uuid/);
    expect(sql.values).toEqual(['owner', 'owner', 'selected', 1, 0]);
  });

  it.each([true, false, null])('renders one settlement with GST status %s', async gst => {
    prisma.$queryRaw.mockResolvedValueOnce([{ ...canonical, source: 'automated',
      amount_paise: 256000n, credited_paise: 256000n, commission_paise: 64000n,
      account_holder_name: 'Test Holder', ifsc_code: 'TEST0001234', bank_status: 'APPROVED',
      allocated_booking_count: 3, venue_gst_registered: gst, reference: 'REF-1' }]);
    const draw = jest.spyOn(PDFPage.prototype, 'drawText');
    try {
      const result = await service.statement('owner', 'payout');
      expect(result.filename).toBe('ACTIV_Transaction_REF-1.pdf');
      const pdf = await PDFDocument.load(Buffer.from(result.base64, 'base64'));
      expect(pdf.getPageCount()).toBe(1);
      const values = draw.mock.calls.map(([text]) => text);
      expect(values).toEqual(expect.arrayContaining(['3', 'Rs. 3200.00', 'Rs. 2560.00',
        'Test Holder', 'TEST0001234', 'Verified',
        'ACTIV Commission (20%)', 'XXXX XXXX 7890', gst == null ? 'Venue GST status unavailable'
          : gst ? ' | GST Registered Venue' : ' | Non-GST Registered Venue']));
    } finally {
      draw.mockRestore();
    }
  });

  const query = { startDate: '2026-10-10', endDate: '2026-10-10', status: 'success', page: 2, limit: 20 } as PayoutQueryDto;

  it('scopes pagination and inclusive Indian dates to authenticated ownership', async () => {
    const result = await service.history('partner', query);
    const values = prisma.$queryRaw.mock.calls[0][0].values;
    expect(values).toEqual(expect.arrayContaining([
      'partner', new Date('2026-10-09T18:30:00Z'), new Date('2026-10-10T18:30:00Z'),
      'success', 20,
    ]));
    expect(result.items[0]).toMatchObject({ amount: 125.5, status: 'success', accountLast4: '7890' });
    expect(JSON.stringify(result)).not.toContain('1234567890');
  });

  it('separates frozen upcoming entitlement from completed payout evidence', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.$queryRaw.mockResolvedValueOnce([{
      ...canonical,
      id: 'booking-id',
      source: 'booking',
      reference: 'ACT-261230-0095',
      amount_paise: 105840n,
      status: 'pending',
      raw_status: 'PENDING',
      gross_booking_amount_paise: 120000n,
      commission_paise: 12000n,
      commission_gst_paise: 2160n,
      credited_paise: 0n,
      payout_at: null,
      expected_at: null,
      recorded_at: new Date('2026-12-30T00:00:00Z'),
      total_count: 1n,
    }]);
    const pending = await service.history('partner', { ...query, status: 'all' });
    expect(pending.items).toEqual([]);
    expect(pending.upcoming).toMatchObject({ totalAmount: 1058.4, count: 1 });
    expect(pending.upcoming.items[0]).toMatchObject({
      amount: 1058.4,
      grossBookingAmount: 1200,
      commission: 120,
      commissionGst: 21.6,
      status: 'pending',
      isEstimatedUpcoming: true,
    });

    prisma.$queryRaw.mockResolvedValueOnce([{
      ...canonical,
      source: 'automated',
      amount_paise: 270000n,
      gross_booking_amount_paise: 300000n,
      credited_paise: 270000n,
      payout_at: new Date('2026-12-30T10:00:00Z'),
      venue_breakdown: [{ venueName: 'Venue A', amountPaise: 270000, bookingCount: 3 }],
      booking_allocations: [{ bookingId: 'booking-id', amountPaise: 270000 }],
      total_count: 1n,
    }]);
    const completed = await service.history('partner', query);
    expect(completed.items[0]).toMatchObject({
      amount: 2700,
      grossBookingAmount: 3000,
      creditedAmount: 2700,
      venueBreakdown: [{ venueName: 'Venue A', amountPaise: 270000 }],
    });
  });

  it('maps frozen consolidated TDS and net payout without recomputation', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{
      ...canonical,
      source: 'automated',
      amount_paise: 98661n,
      gross_entitlement_paise: 98760n,
      tds_rate_bps: 10,
      tds_paise: 99n,
      net_payout_paise: 98661n,
    }]);
    const result = await service.history('partner', query);
    expect(result.items[0]).toMatchObject({
      amount: 986.61,
      grossEntitlement: 987.6,
      tdsRateBps: 10,
      tdsAmount: 0.99,
      settlementAmount: 986.61,
    });
  });

  it('uses allocation-safe completion and reversal evidence while preserving null historical TDS', async () => {
    prisma.$queryRaw.mockReset().mockResolvedValueOnce([{
      ...canonical,
      source: 'automated',
      payout_at: new Date('2026-10-09T20:00:00Z'),
      reversal_at: new Date('2026-10-10T20:00:00Z'),
      gross_entitlement_paise: null,
      tds_rate_bps: null,
      tds_paise: null,
      net_payout_paise: null,
      allocated_booking_count: 3,
    }]);
    const result = await service.history('partner', query);
    expect(result.items[0]).toMatchObject({
      payoutCompletionDate: new Date('2026-10-09T20:00:00Z'),
      reversalDate: new Date('2026-10-10T20:00:00Z'),
      tdsRateBps: null,
      tdsAmount: null,
      allocatedBookingCount: 3,
    });
    const sql = prisma.$queryRaw.mock.calls[0][0].strings.join(' ');
    expect(sql).toContain('MIN(entry.occurred_at)');
    expect(sql).toContain("'payout_completed:' || attempt.id::text");
    expect(sql).toContain("'payout-completed:' || attempt.id::text");
    expect(sql).toContain("'payout_reversed:' || attempt.id::text");
    expect(sql).toContain("'payout-reversed:' || attempt.id::text");
    expect(sql).toContain('LIKE');
  });

  it('rejects reversed date ranges before querying', async () => {
    await expect(service.history('partner', { ...query, startDate: '2026-10-11' })).rejects.toThrow('valid date range');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('excludes only booking fallbacks represented by active unrecovered allocations', async () => {
    await service.history('partner', query);
    const sql = prisma.$queryRaw.mock.calls[0][0].strings.join(' ');
    expect(sql).toContain('allocation.booking_id = b.id');
    expect(sql).toContain('allocation.recovered_at IS NULL');
    expect(sql).toContain('allocated_booking_count');
  });

  it('returns safe settlement lifecycle evidence without full bank details', async () => {
    prisma.$queryRaw.mockResolvedValue([{ ...canonical, raw_status: 'HELD',
      hold_reason: 'SETTLEMENT_PROVIDER_DISABLED', allocated_booking_count: 5,
      amount_paise: 210000n, credited_paise: 0n }]);
    const result = await service.history('partner', query);
    expect(result.items[0]).toMatchObject({ rawStatus: 'HELD',
      holdReason: 'SETTLEMENT_PROVIDER_DISABLED', allocatedBookingCount: 5,
      settlementAmount: 2100, creditedAmount: 0 });
    expect(JSON.stringify(result)).not.toContain('1234567890');
  });

  it('exports real filtered CSV data, escapes spreadsheet formulas and masks accounts', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([canonical]).mockResolvedValueOnce([]);
    const file = await service.generateExport('partner', { ...query, format: 'csv' });
    const csv = Buffer.from(file.base64, 'base64').toString('utf8');
    expect(csv).toContain("'=REFERENCE");
    expect(csv).toContain('125.50');
    expect(csv).toContain('10-10-2026');
    expect(csv).toContain('XXXX7890');
    expect(csv).toContain('"Net Payable",125.50');
    expect(file.filename).toMatch(/\.csv$/);
    expect(csv).not.toContain('1234567890');
    expect(file.mimeType).toBe('text/csv');
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('expands only the selected payouts into venue statements and sums paise once', async () => {
    const booking = { id: 'payout', venue: 'VEN1', venue_name: 'Arena, "One"',
      gst_number: 'GST1', created_at: canonical.payout_at, commission_percent: 10,
      activity: 'Football', customer: '=NAME', total_paise: 50000n, transaction_id: 'TX1' };
    prisma.$queryRaw.mockResolvedValueOnce([{ ...canonical, source: 'automated' }])
      .mockResolvedValueOnce([
        { ...booking, booking_reference: 'B1', allocated: 44100n },
        { ...booking, booking_reference: 'B2', refunded: 10000n, allocated: 34100n },
        { ...booking, venue: 'VEN2', booking_reference: 'B3', allocated: 45000n,
          financial_snapshot: { financial: { partnerNetBasePaise: 50000,
            partnerCommission: { rateBps: 1000, amountPaise: 5000 } } } },
        { ...booking, id: 'other', booking_reference: 'UNSELECTED' },
      ]);
    const file = await service.generateExport('partner', { ...query, format: 'csv' });
    const csv = Buffer.from(file.base64, 'base64').toString('utf8');
    expect(csv).toContain('ACTIVPULSE BOOKING PRIVATE LIMITED');
    expect(csv).toContain('"Venue Owner Name","Owner"');
    expect(csv).toContain('"Venue Name","Arena, ""One"""');
    expect(csv).toContain('Venue Payout Statement Period: 10 Oct 2026 - 10 Oct 2026');
    expect(csv).toContain('"Booking Date","Booking ID","Transaction ID","Activity","Customer Name","Booking Amount","ACTIV Commission","GST on Commission","Net Before Refund","Refund Amount","Refund Reason","Final Net","Status"');
    expect(csv).toContain(`"10-10-2026","B2","TX1","Football","'=NAME",500.00,50.00,"Unavailable","Unavailable",100.00,"",341.00,"Partial Refund"`);
    expect(csv).toContain('"Gross Bookings",1000.00');
    expect(csv).toContain('"Net Payable",782.00');
    expect(csv).toContain('"Venue ID","VEN2"');
    expect(csv).toContain('"Net Payable",450.00');
    expect(csv).toContain('"GST on Commission (18%)"');
    expect(csv).not.toContain('UNSELECTED');
    expect(prisma.$queryRaw.mock.calls[1][0].values[1]).toBe('partner');
  });

  it('generates a valid PDF and an empty report without sample payouts', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    const pdf = await service.generateExport('partner', { ...query, format: 'pdf' });
    expect(Buffer.from(pdf.base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const csv = await service.generateExport('partner', { ...query, format: 'csv' });
    const report = Buffer.from(csv.base64, 'base64').toString();
    expect(report).toContain('"Booking Date","Booking ID"');
    expect(report).toContain('"Net Payable",0.00');
    expect(report).not.toContain('REFERENCE');
  });

  it('limits large exports', async () => {
    prisma.$queryRaw.mockResolvedValue([{ ...canonical, total_count: 10001n }]);
    await expect(service.generateExport('partner', query)).rejects.toThrow('smaller date range');
  });

  const dto = { partnerId: 'partner', bankAccountId: 'bank', reference: ' ref ', amount: 125.5,
    status: 'success' as const, payoutDate: '2026-10-10T12:00:00Z' };
  it('persists actual payout records in integer paise with an owned approved bank account', async () => {
    await service.record(dto);
    expect(prisma.partner_bank_accounts.findFirst).toHaveBeenCalledWith({ where: {
      id: 'bank', partner_id: 'partner', status: 'APPROVED',
    } });
    expect(prisma.partner_payouts.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      partner_id: 'partner', amount_paise: 12550n, reference: 'ref', status: 'SUCCESS',
    }) }));
  });

  it('rejects another partner bank account and duplicate references', async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValue(null);
    await expect(service.record(dto)).rejects.toThrow('belonging to this partner');
    expect(prisma.partner_payouts.create).not.toHaveBeenCalled();
    prisma.partner_bank_accounts.findFirst.mockResolvedValue({ id: 'bank' });
    prisma.partner_payouts.create.mockRejectedValue({ code: 'P2002' });
    await expect(service.record(dto)).rejects.toThrow('already been recorded');
  });
});
