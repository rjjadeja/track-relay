import type { CanonicalStatus, DeliveryStatus, Shipment } from '../api/types';
import { stationOf } from '../lib/journey';
import { DELIVERY_LABEL, shipmentStatusLabel, STATUS_LABEL } from '../lib/status';

export function StatusMark({ status }: { status: CanonicalStatus }) {
  return <span className="mark" data-status={status} aria-hidden="true" />;
}

export function StatusText({ status }: { status: CanonicalStatus }) {
  return (
    <span className="status">
      <StatusMark status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}

const STATIONS = [0, 1, 2, 3, 4];

/** Five stops as in a line map: where the parcel is, or which way it is going back. */
export function JourneyLine({ status }: { status: CanonicalStatus }) {
  const station = stationOf(status);
  const returning = status === 'RTO_INITIATED' || status === 'RTO_DELIVERED';
  return (
    <span
      className={returning ? 'journey-line returning' : 'journey-line'}
      data-status={status}
      aria-hidden="true"
    >
      {STATIONS.map((stop) => (
        <i
          key={stop}
          className={
            station === null
              ? ''
              : stop === station
                ? 'here'
                : (returning ? stop > station && stop < 4 : stop < station)
                  ? 'passed'
                  : ''
          }
        />
      ))}
    </span>
  );
}

export function ShipmentStatus({
  shipment,
}: {
  shipment: Pick<Shipment, 'status' | 'lastEventAt'>;
}) {
  return (
    <span className="shipment-status">
      <span>{shipmentStatusLabel(shipment)}</span>
      <JourneyLine status={shipment.status} />
    </span>
  );
}

export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  return (
    <span className="status">
      <span className="mark" data-delivery={status} aria-hidden="true" />
      {DELIVERY_LABEL[status]}
    </span>
  );
}
