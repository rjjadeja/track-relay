import { Link } from 'react-router';
import type { Shipment } from '../api/types';
import { TRACKING_STATE } from '../lib/status';
import { ShipmentStatus } from './Status';
import { RelativeTime } from './Time';

export function ShipmentLink({ shipment }: { shipment: Shipment }) {
  return (
    <span className="shipment-link">
      <Link to={`/shipments/${shipment.id}`}>{shipment.trackingNumber}</Link>
      <small>{shipment.reference ?? shipment.title ?? 'No reference'}</small>
    </span>
  );
}

function Flags({ shipment }: { shipment: Shipment }) {
  const state = TRACKING_STATE[shipment.trackingState];
  const quiet = shipment.trackingState === 'ACTIVE' || shipment.trackingState === 'COMPLETED';
  return (
    <span className="flags">
      {shipment.openInsights.includes('STUCK') && <span className="tag alert">Stuck</span>}
      {shipment.openInsights.includes('FAILED_DELIVERY') && (
        <span className="tag warn">Failed delivery</span>
      )}
      <span className={quiet ? 'muted' : 'tag warn'} title={state.help}>
        {state.label}
      </span>
    </span>
  );
}

export function ShipmentTable({ shipments, caption }: { shipments: Shipment[]; caption: string }) {
  return (
    <div className="table-scroll">
      <table className="data stack">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Shipment</th>
            <th scope="col">Status</th>
            <th scope="col">Last seen</th>
            <th scope="col">Carrier</th>
            <th scope="col">Tracking</th>
            <th scope="col">Registered</th>
          </tr>
        </thead>
        <tbody>
          {shipments.map((shipment) => (
            <tr key={shipment.id}>
              <th scope="row">
                <ShipmentLink shipment={shipment} />
              </th>
              <td data-label="Status">
                <ShipmentStatus shipment={shipment} />
              </td>
              <td data-label="Last seen">
                {shipment.lastEventAt ? (
                  <span className="two-line">
                    <span>{shipment.lastLocation ?? 'Location not given'}</span>
                    <small>
                      <RelativeTime iso={shipment.lastEventAt} />
                    </small>
                  </span>
                ) : (
                  <span className="muted">Nothing yet</span>
                )}
              </td>
              <td data-label="Carrier">
                <span className="two-line">
                  <span>{shipment.carrier.name}</span>
                  {shipment.simulated && (
                    <small>
                      {shipment.timeScale > 1 ? `${shipment.timeScale}× speed` : 'Real speed'}
                    </small>
                  )}
                </span>
              </td>
              <td data-label="Tracking">
                <Flags shipment={shipment} />
              </td>
              <td data-label="Registered">
                <RelativeTime iso={shipment.createdAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
