import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { createHash } from 'node:crypto';

import { PrismaClient } from '../generated/prisma/client';
import { getDatabaseUrl, getPrismaLogLevels } from '../config/database.config';
import { ResilientPgPool } from './resilient-pg-pool';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(private readonly configService: ConfigService) {
    const connectionString = getDatabaseUrl(configService);
    const pool = new ResilientPgPool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 10000,
      maxLifetimeSeconds: 300,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });
    const adapter = new PrismaPg(pool, {
      disposeExternalPool: true,
      onPoolError: () => new Logger(PrismaService.name).warn(
        'An idle database connection was lost; the pool will replace it.',
      ),
    });

    super({
      adapter,
      log: getPrismaLogLevels(configService),
    });
  }

  async onModuleInit() {
    const target = new URL(getDatabaseUrl(this.configService));
    const host = target.hostname || 'unknown';
    const port = target.port || '5432';
    const database = target.pathname.replace(/^\//, '') || 'unknown';
    // Include the configured role in the digest so Supabase pooler URLs for
    // different projects remain distinguishable without logging that role.
    const fingerprint = createHash('sha256')
      .update(`${host}:${port}/${database}|role=${target.username}`)
      .digest('hex')
      .slice(0, 12);
    new Logger(PrismaService.name).log(`Database target: host=${host} port=${port} database=${database} target_fingerprint=${fingerprint}`);
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
