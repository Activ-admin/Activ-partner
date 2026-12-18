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
      partners: { findUnique: jest.fn().mockResolvedValue({ id: 'partner' }) },
      partner_bank_accounts: { findFirst: jest.fn().mockResolvedValue({ id: 'bank' }) },
      $queryRaw: jest.fn().mockResolvedValue([canonical]) };
    service = new PayoutsService(prisma);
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
    const file = await service.generateExport('partner', { ...query, format: 'csv' });
    const csv = Buffer.from(file.base64, 'base64').toString('utf8');
    expect(csv).toContain("'=REFERENCE");
    expect(csv).toContain('125.50');
    expect(csv).toContain('10/10/2026');
    expect(csv).not.toContain('1234567890');
    expect(file.mimeType).toBe('text/csv');
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('generates a valid PDF and an empty report without sample payouts', async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    const pdf = await service.generateExport('partner', { ...query, format: 'pdf' });
    expect(Buffer.from(pdf.base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const csv = await service.generateExport('partner', { ...query, format: 'csv' });
    expect(Buffer.from(csv.base64, 'base64').toString().split('\r\n')).toHaveLength(1);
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
