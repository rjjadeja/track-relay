import { Controller, Get, Inject, Param } from '@nestjs/common';
import { SIMULATOR_CODE } from '../carriers/adapters/simulator.adapter.js';
import { CarrierRegistry } from '../carriers/registry.js';
import { LlmGateway } from '../ai/llm-gateway.service.js';
import { APP_CONFIG, type AppConfig } from '../common/config.js';
import { notFound } from '../common/problem.js';
import { PrismaService } from '../database/prisma.service.js';
import { Public } from '../http/access.js';

const PUBLIC_ID = /^[A-Za-z0-9_-]{22}$/;
const MAX_EVENTS = 100;
const VISIBLE_DIGITS = 4;
const HIDDEN_DIGITS = 6;

/** Reads that need no sign in. */
@Controller('api/v1/public')
export class PublicController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly registry: CarrierRegistry,
    private readonly gateway: LlmGateway,
  ) {}

  @Public()
  @Get('config')
  getPublicConfig() {
    return { demoEnabled: this.config.demoMode, aiMode: this.gateway.mode };
  }

  @Public()
  @Get('track/:publicId')
  async trackPublic(@Param('publicId') publicId: string) {
    const shipment = PUBLIC_ID.test(publicId)
      ? await this.prisma.shipment.findUnique({
          where: { publicId },
          include: {
            tenant: { select: { name: true } },
            events: { orderBy: [{ eventTime: 'desc' }, { arrivalSeq: 'desc' }], take: MAX_EVENTS },
          },
        })
      : null;
    if (!shipment) throw notFound('The shipment');
    return {
      publicId,
      senderName: shipment.tenant.name,
      carrierName: this.registry.get(shipment.carrierCode).meta.name,
      trackingNumberMasked: maskNumber(shipment.trackingNumber),
      title: shipment.title,
      status: shipment.currentStatus,
      lastEventAt: shipment.lastEventAt,
      simulated: shipment.carrierCode === SIMULATOR_CODE,
      // Remarks stay out, because they can hold personal details.
      events: shipment.events.map((event) => ({
        status: event.canonicalStatus,
        description: event.rawStatus,
        location: event.location,
        eventTime: event.eventTime,
      })),
    };
  }
}

/** The length is hidden too. A number of four characters shows nothing. */
function maskNumber(trackingNumber: string): string {
  const visible =
    trackingNumber.length > VISIBLE_DIGITS ? trackingNumber.slice(-VISIBLE_DIGITS) : '';
  return '•'.repeat(HIDDEN_DIGITS) + visible;
}
