import type { JourneyStep } from '../carriers/adapter.js';
import type { SimulatorScenario } from '../generated/prisma/enums.js';
import { scenarioOf } from './scripts.js';

export interface JourneyPlan {
  scenario: SimulatorScenario;
  seed: number;
  startedAt: Date;
  timeScale: number;
}

/** A report of one event. The same event can be reported more than once. */
export interface JourneyReport extends JourneyStep {
  reportedAt: Date;
  inUtc: boolean;
}

/** The mulberry32 generator: numbers in [0, 1) that depend only on the seed. */
export function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Offsets in whole journey seconds. Seed 0 keeps the script, other seeds vary every gap. */
export function varyOffsets(hours: number[], seed: number): number[] {
  if (seed === 0) return hours.map((hour) => Math.round(hour * 3600));
  const random = mulberry32(seed);
  let previous = hours[0] ?? 0;
  let offset = previous;
  return hours.map((hour, index) => {
    if (index > 0) {
      offset += (hour - previous) * (0.8 + 0.4 * random());
      previous = hour;
    }
    return Math.round(offset * 3600);
  });
}

/** Every report of the journey in the order in which the carrier sends them. */
export function planReports(plan: JourneyPlan): JourneyReport[] {
  const { steps } = scenarioOf(plan.scenario);
  const offsets = varyOffsets(
    steps.map((step) => step.hour),
    plan.seed,
  );
  const at = (journeySeconds: number) =>
    new Date(plan.startedAt.getTime() + Math.round((journeySeconds * 1000) / plan.timeScale));

  return steps
    .flatMap((step, index): JourneyReport[] => {
      const offset = offsets[index]!;
      const occurredAt = at(offset);
      const report: JourneyReport = {
        status: step.status,
        location: step.location,
        note: step.note ?? null,
        occurredAt,
        reportedAt: at(offset + (step.reportDelay ?? 0) * 3600),
        inUtc: false,
      };
      if (!step.repeat) return [report];
      const repeated: JourneyReport = {
        ...report,
        status: step.repeat.status ?? step.status,
        location: step.repeat.withoutLocation ? null : step.location,
        reportedAt: at(offset + step.repeat.reportDelay * 3600),
        inUtc: step.repeat.inUtc ?? false,
      };
      return [report, repeated];
    })
    .sort((left, right) => left.reportedAt.getTime() - right.reportedAt.getTime());
}

export function endOf(plan: JourneyPlan): Date {
  return planReports(plan).at(-1)!.reportedAt;
}
