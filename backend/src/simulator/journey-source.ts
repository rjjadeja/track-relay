import { Injectable } from '@nestjs/common';
import type { JourneySource, JourneyStep } from '../carriers/adapter.js';
import { Clock } from '../common/clock.js';
import { PrismaService } from '../database/prisma.service.js';
import { planReports } from './journey.js';

/** Answers polls of the simulator adapter from the stored journeys. */
@Injectable()
export class StoredJourneys implements JourneySource {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async report(numbers: string[]): Promise<Map<string, JourneyStep[]>> {
    const journeys = await this.prisma.simulatorJourney.findMany({
      where: { trackingNumber: { in: numbers } },
    });
    const now = this.clock.now();
    return new Map(
      journeys.map((journey) => [
        journey.trackingNumber,
        journey.channel === 'WEBHOOK'
          ? []
          : planReports(journey)
              .filter((report) => report.reportedAt <= now)
              .map(({ status, occurredAt, location, note }) => ({
                status,
                occurredAt,
                location,
                note,
              })),
      ]),
    );
  }
}
