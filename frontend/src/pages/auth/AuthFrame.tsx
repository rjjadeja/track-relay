import type { ReactNode } from 'react';
import type { CanonicalStatus } from '../../api/types';
import { Brand } from '../../components/Brand';
import { StatusText } from '../../components/Status';

/** Phrases that the keyword rules of the API resolve, written the way carriers write them. */
const EXAMPLES: { raw: string; status: CanonicalStatus }[] = [
  { raw: 'AWB ASSIGNED', status: 'INFO_RECEIVED' },
  { raw: 'Pickup done', status: 'PICKED_UP' },
  { raw: 'DEPARTED  ORIGIN HUB.', status: 'IN_TRANSIT' },
  { raw: 'With delivery executive', status: 'OUT_FOR_DELIVERY' },
  { raw: 'Shipment not delivered', status: 'FAILED_ATTEMPT' },
  { raw: 'RTO Undelivered', status: 'RTO_INITIATED' },
];

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth-form">
        <Brand />
        {children}
      </main>
      <aside className="auth-aside" aria-label="What Track Relay does">
        <h2>
          Every carrier words it differently.
          <br />
          You read one status.
        </h2>
        <table>
          <thead>
            <tr>
              <th scope="col">The carrier writes</th>
              <th scope="col">You read</th>
            </tr>
          </thead>
          <tbody>
            {EXAMPLES.map(({ raw, status }) => (
              <tr key={raw}>
                <td>
                  <code>{raw}</code>
                </td>
                <td>
                  <StatusText status={status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Shipments are polled on a schedule and updated by carrier webhooks. Repeated and late
          events do no harm, and your own systems hear about every change through signed webhooks.
        </p>
      </aside>
    </div>
  );
}
