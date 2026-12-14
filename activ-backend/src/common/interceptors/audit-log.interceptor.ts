import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditLogInterceptor.name);

  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    if (!request?.user) {
      return next.handle();
    }

    const method: string = request.method;
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const path: string = `${request.baseUrl || ''}${request.route?.path || request.path}`;
    const segments = path.split('/').filter(Boolean).filter((part) => part !== 'api' && !/^v\d+$/.test(part));
    const resource = segments[0] === 'admin' ? segments[1] || 'admin' : segments[0] || 'system';
    const { id, role, userId } = request.user;
    const actorId = userId || (role === 'partner' || role === 'team_member' ? null : id);
    const requestedStatus = typeof request.body?.status === 'string' ? request.body.status.toLowerCase() : '';
    const decision = ['approved', 'rejected', 'pending', 'suspended', 'verified', 'active', 'inactive']
      .includes(requestedStatus) ? requestedStatus : undefined;
    const write = (outcome: 'success' | 'failed', statusCode: number, result?: any) => {
      const activityId = request.params?.serviceId || request.params?.activityId ||
        (segments.includes('activities') ? request.params?.id : undefined);
      const directTargetId = request.params?.venueId || request.params?.partnerId ||
        result?.data?.venueId || result?.venueId ||
        (!activityId
          ? request.params?.id || result?.data?.id || result?.id
          : '');
      void this.prisma.$transaction(async (tx) => {
        let targetId = directTargetId;
        if (!targetId && resource === 'venues' && typeof activityId === 'string') {
          const service = await tx.partner_venue_services.findUnique({
            where: { id: activityId },
            select: { venue_id: true },
          });
          targetId = service?.venue_id || '';
        }
        // The request may have deleted its own actor. Lock an existing user
        // until the audit insert completes so concurrent deletions are safe too.
        const [actor] = actorId
          ? await tx.$queryRaw<Array<{ id: string }>>`
              SELECT id FROM users WHERE id = ${actorId}::uuid FOR KEY SHARE`
          : [];
        await tx.audit_events.create({
          data: {
            id: randomUUID(),
            actor_id: actor?.id ?? null,
            action: `${method} ${path}`,
            entity_type: resource,
            entity_id: typeof targetId === 'string' ? targetId : '',
            after_json: { outcome, statusCode, ...(decision ? { decision } : {}) },
          },
        });
      }).catch((error) => this.logger.warn(`Could not record activity: ${error.message}`));
    };

    // FinancialPoliciesService records these successes in the mutation transaction.
    const auditedByService = resource === 'financial-policies' && (
      (method === 'POST' && (segments.length === 1 || segments[1] === 'banking-holidays')) ||
      (method === 'DELETE' && ['current', 'banking-holidays'].includes(segments[1]))
    );
    return next.handle().pipe(tap({
      next: (result) => { if (isMutation && !auditedByService) write('success', context.switchToHttp().getResponse().statusCode, result); },
      error: (error) => {
        const status = typeof error.getStatus === 'function' ? error.getStatus() : 500;
        if (isMutation || status >= 500) write('failed', status);
      },
    }));
  }
}
