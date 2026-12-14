import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { AuditLogInterceptor } from './audit-log.interceptor';

describe('AuditLogInterceptor', () => {
  const create = jest.fn().mockResolvedValue({});
  const queryActor = jest.fn();
  const transaction = jest.fn((callback) => callback({ $queryRaw: queryActor, audit_events: { create } }));
  const interceptor = new AuditLogInterceptor({ $transaction: transaction } as any);
  const context = (request: any) => ({
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ statusCode: 201 }),
    }),
  }) as ExecutionContext;

  beforeEach(() => {
    create.mockClear();
    queryActor.mockReset().mockImplementation(async (_sql, id) => [{ id }]);
  });

  it('records an authenticated change without its body or query values', async () => {
    const request = {
      method: 'POST', baseUrl: '', route: { path: '/api/v1/venues/admin/create' },
      user: { id: 'admin-id', role: 'admin' }, params: {},
      body: { password: 'secret' }, query: { token: 'private' },
    };
    await new Promise<void>((resolve) => interceptor.intercept(context(request), { handle: () => of({ data: { id: 'venue-id' } }) }).subscribe({ complete: resolve }));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      actor_id: 'admin-id', action: 'POST /api/v1/venues/admin/create', entity_type: 'venues', entity_id: 'venue-id',
      after_json: { outcome: 'success', statusCode: 201 },
    }) });
    expect(JSON.stringify(create.mock.calls[0][0])).not.toMatch(/secret|private/);
  });

  it('uses the user ID behind a partner JWT and records failed actions', async () => {
    const request = {
      method: 'PATCH', baseUrl: '', route: { path: '/api/v1/venues/:id' },
      user: { id: 'partner-id', userId: 'owner-id', role: 'partner' }, params: { id: 'venue-id' },
    };
    await new Promise<void>((resolve) => interceptor.intercept(context(request), {
      handle: () => throwError(() => new HttpException('Bad data', HttpStatus.BAD_REQUEST)),
    }).subscribe({ error: () => resolve() }));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      actor_id: 'owner-id', entity_id: 'venue-id', after_json: { outcome: 'failed', statusCode: 400 },
    }) });
  });

  it.each([
    ['POST', ''], ['DELETE', '/current'],
    ['POST', '/banking-holidays'], ['DELETE', '/banking-holidays/:date'],
  ])('only records failures for %s financial-policies%s', async (method, suffix) => {
    const ctx = context({ method, path: '/api/v1/financial-policies' + suffix, user: { id: 'admin-id' } });
    interceptor.intercept(ctx, { handle: () => of({}) }).subscribe();
    await Promise.resolve();
    expect(create).not.toHaveBeenCalled();
    interceptor.intercept(ctx, { handle: () => throwError(() => new HttpException('Invalid', 400)) })
      .subscribe({ error: () => undefined });
    await Promise.resolve();
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      after_json: { outcome: 'failed', statusCode: 400 },
    }) });
  });

  it('does not record reads or unauthenticated requests', async () => {
    for (const request of [{ method: 'GET', user: { id: 'admin-id' } }, { method: 'POST' }]) {
      await new Promise<void>((resolve) => interceptor.intercept(context(request), { handle: () => of(null) }).subscribe({ complete: resolve }));
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('records successful self-deletion with a null actor after the user has been removed', async () => {
    const request = { method: 'DELETE', route: { path: '/api/v1/partners/account' },
      user: { id: 'partner-id', userId: 'owner-id', role: 'partner' } };
    queryActor.mockResolvedValueOnce([]);
    await new Promise<void>((resolve) => interceptor.intercept(context(request), {
      handle: () => of({ data: null }),
    }).subscribe({ complete: resolve }));
    expect(queryActor).toHaveBeenCalledWith(expect.anything(), 'owner-id');
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      actor_id: null, action: 'DELETE /api/v1/partners/account',
    }) });
  });

  it('does not use a partner or staff profile ID as a missing user ID', async () => {
    for (const role of ['partner', 'team_member']) {
      const request = { method: 'PATCH', route: { path: '/api/v1/team/:id' }, user: { id: 'profile-id', role } };
      await new Promise<void>((resolve) => interceptor.intercept(context(request), {
        handle: () => of(null),
      }).subscribe({ complete: resolve }));
    }
    expect(queryActor).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
    for (const [entry] of create.mock.calls) expect(entry.data.actor_id).toBeNull();
  });

  it('records a server error on an authenticated read', async () => {
    const request = { method: 'GET', route: { path: '/api/v1/venues/admin/:id' },
      user: { id: 'admin-id', role: 'admin' }, params: { id: 'venue-id' } };
    await new Promise<void>((resolve) => interceptor.intercept(context(request), {
      handle: () => throwError(() => new Error('database failed')),
    }).subscribe({ error: () => resolve() }));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: 'GET /api/v1/venues/admin/:id', entity_id: 'venue-id',
      after_json: { outcome: 'failed', statusCode: 500 },
    }) });
  });

  it('records only an allowed review decision, never the review body', async () => {
    const request = { method: 'PATCH', route: { path: '/api/v1/venues/admin/:id/approval' },
      user: { id: 'admin-id', role: 'admin' }, params: { id: 'venue-id' },
      body: { status: 'APPROVED', reason: 'private text' } };
    await new Promise<void>((resolve) => interceptor.intercept(context(request), { handle: () => of(null) }).subscribe({ complete: resolve }));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      after_json: { outcome: 'success', statusCode: 201, decision: 'approved' },
    }) });
    expect(JSON.stringify(create.mock.calls[0][0])).not.toContain('private text');
  });

  it('does not break the action when logging fails', async () => {
    create.mockRejectedValueOnce(new Error('database unavailable'));
    const request = { method: 'POST', route: { path: '/api/v1/venues' }, user: { id: 'admin-id' }, params: {} };
    await expect(new Promise((resolve, reject) => interceptor.intercept(context(request), {
      handle: () => of('saved'),
    }).subscribe({ next: resolve, error: reject }))).resolves.toBe('saved');
  });
});
