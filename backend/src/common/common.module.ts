import { Global, Module } from '@nestjs/common';
import { AccessGuard } from '../http/access.js';
import { ProblemFilter } from '../http/problem.filter.js';
import { TrafficReport } from '../http/traffic-report.js';
import { Clock, SystemClock } from './clock.js';
import { APP_CONFIG, AppConfig, loadConfig } from './config.js';
import { AppLogger } from './logger.js';
import { RandomSource, SystemRandom } from './random.js';
import { RateLimiter } from './rate-limiter.js';
import { SecretBox } from './secret-box.js';

@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    { provide: Clock, useClass: SystemClock },
    { provide: RandomSource, useClass: SystemRandom },
    {
      provide: AppLogger,
      useFactory: (config: AppConfig) => new AppLogger(config.logLevel),
      inject: [APP_CONFIG],
    },
    {
      provide: SecretBox,
      useFactory: (config: AppConfig, random: RandomSource) =>
        new SecretBox(config.encryptionKey, config.previousEncryptionKey, (length) =>
          random.bytes(length),
        ),
      inject: [APP_CONFIG, RandomSource],
    },
    RateLimiter,
    ProblemFilter,
    AccessGuard,
    TrafficReport,
  ],
  exports: [
    APP_CONFIG,
    Clock,
    RandomSource,
    AppLogger,
    SecretBox,
    RateLimiter,
    ProblemFilter,
    AccessGuard,
    TrafficReport,
  ],
})
export class CommonModule {}
