import { firstValueFrom, of } from 'rxjs';
import { VenueMutationCacheInterceptor } from './venues.controller';

describe('VenueMutationCacheInterceptor', () => {
  it('waits for cache invalidation before a successful mutation completes', async () => {
    let release!: () => void;
    const invalidated = new Promise<void>((resolve) => { release = resolve; });
    const cache = { invalidateTags: jest.fn(() => invalidated) };
    const interceptor = new VenueMutationCacheInterceptor(cache as any);
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'PATCH', user: { id: 'partner' } }) }),
    } as any;

    let completed = false;
    const result = firstValueFrom(interceptor.intercept(context, { handle: () => of({ id: 'venue' }) } as any))
      .then((value) => { completed = true; return value; });
    await Promise.resolve();
    expect(completed).toBe(false);
    release();
    await expect(result).resolves.toEqual({ id: 'venue' });
    expect(cache.invalidateTags).toHaveBeenCalledWith('venues', 'admin:venues', 'partner:partner:venues');
  });
});
