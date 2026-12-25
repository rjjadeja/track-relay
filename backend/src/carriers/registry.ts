import type { AdapterContext, AdapterFactory, CarrierAdapter } from './adapter.js';
import { bluedart } from './adapters/bluedart.adapter.js';
import { DelhiveryAdapter } from './adapters/delhivery.adapter.js';
import { shadowfax } from './adapters/shadowfax.adapter.js';
import { ShiprocketAdapter } from './adapters/shiprocket.adapter.js';
import { SimulatorAdapter } from './adapters/simulator.adapter.js';

/** One line adds a carrier. Everything else reads the adapter. */
export const ADAPTERS: AdapterFactory[] = [
  (context) => new SimulatorAdapter(context),
  (context) => new ShiprocketAdapter(context),
  (context) => new DelhiveryAdapter(context),
  bluedart,
  shadowfax,
];

export const ADAPTER_FACTORIES = Symbol('ADAPTER_FACTORIES');

export class CarrierRegistry {
  private readonly byCode: Map<string, CarrierAdapter>;

  constructor(factories: AdapterFactory[], context: AdapterContext) {
    this.byCode = new Map(
      factories
        .map((create) => create(context))
        .sort((left, right) => (left.code < right.code ? -1 : 1))
        .map((adapter) => [adapter.code, adapter]),
    );
  }

  /** All adapters ordered by code. */
  all(): CarrierAdapter[] {
    return [...this.byCode.values()];
  }

  find(code: string): CarrierAdapter | undefined {
    return this.byCode.get(code);
  }

  get(code: string): CarrierAdapter {
    const adapter = this.byCode.get(code);
    if (!adapter) throw new Error(`There is no adapter for carrier ${code}.`);
    return adapter;
  }

  findBySlug(slug: string): CarrierAdapter | undefined {
    return this.all().find((adapter) => adapter.meta.hookSlug === slug);
  }

  refOf(code: string): { code: string; name: string } {
    return { code, name: this.get(code).meta.name };
  }
}
