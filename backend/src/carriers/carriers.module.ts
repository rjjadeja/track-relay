import { Module } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { StoredJourneys } from '../simulator/journey-source.js';
import type { AdapterFactory } from './adapter.js';
import { CarrierAccountsService } from './carrier-accounts.service.js';
import { CarrierHttp } from './carrier-http.js';
import { CarriersController } from './carriers.controller.js';
import { CarriersService } from './carriers.service.js';
import { CircuitBreaker } from './circuit-breaker.service.js';
import { RateBuckets } from './rate-buckets.service.js';
import { ADAPTER_FACTORIES, ADAPTERS, CarrierRegistry } from './registry.js';

@Module({
  controllers: [CarriersController],
  providers: [
    CarrierHttp,
    StoredJourneys,
    { provide: ADAPTER_FACTORIES, useValue: ADAPTERS },
    {
      provide: CarrierRegistry,
      useFactory: (
        factories: AdapterFactory[],
        http: CarrierHttp,
        clock: Clock,
        journeys: StoredJourneys,
      ) => new CarrierRegistry(factories, { http, clock, journeys }),
      inject: [ADAPTER_FACTORIES, CarrierHttp, Clock, StoredJourneys],
    },
    CarrierAccountsService,
    CarriersService,
    CircuitBreaker,
    RateBuckets,
  ],
  exports: [CarrierRegistry, CarrierAccountsService, CarriersService, CircuitBreaker, RateBuckets],
})
export class CarriersModule {}
