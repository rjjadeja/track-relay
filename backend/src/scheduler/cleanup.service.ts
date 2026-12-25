import { Injectable } from '@nestjs/common';
import { addSeconds, Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';

const DAY = 86_400;

/** Removes data that nobody needs any more. */
@Injectable()
export class CleanupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async run(): Promise<void> {
    const now = this.clock.now();
    const weekAgo = addSeconds(now, -7 * DAY);
    await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } });
    await this.prisma.$executeRaw`
      DELETE FROM simulator_journey j
       WHERE j.ends_at < ${weekAgo}::timestamptz
         AND NOT EXISTS (SELECT 1 FROM shipment s WHERE s.tracking_number = j.tracking_number
                            AND s.carrier_code = 'simulator')`;
    await this.prisma.rawPayload.deleteMany({
      where: {
        source: 'WEBHOOK',
        state: { not: 'PENDING' },
        receivedAt: { lt: weekAgo },
        events: { none: {} },
      },
    });
    await this.prisma.aiRequest.deleteMany({
      where: { createdAt: { lt: addSeconds(now, -90 * DAY) } },
    });
  }
}
