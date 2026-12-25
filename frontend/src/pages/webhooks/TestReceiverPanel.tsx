import { useQuery } from '@tanstack/react-query';
import { api, unwrap } from '../../api/client';
import { toApiError } from '../../api/errors';
import { queries, useAction } from '../../api/queries';
import type { TestReceiverMode } from '../../api/types';
import { CopyButton } from '../../components/CopyButton';
import { Choice } from '../../components/Field';
import { Pager } from '../../components/Pager';
import { EmptyState, QueryView, RowsLoading } from '../../components/States';
import { RelativeTime } from '../../components/Time';
import { toast } from '../../components/toast';
import { describeWebhook, prettyJson } from '../../lib/json';
import { RECEIVER_MODE } from '../../lib/status';
import { usePager } from '../../lib/usePager';

const MODES = (Object.keys(RECEIVER_MODE) as TestReceiverMode[]).map((value) => ({
  value,
  ...RECEIVER_MODE[value],
}));

function MessageTitle({ body }: { body: string }) {
  const { type, trackingNumber } = describeWebhook(body);
  return (
    <span className="two-line">
      <strong>{type}</strong>
      {trackingNumber && <small className="mono">{trackingNumber}</small>}
    </span>
  );
}

function Messages() {
  const pager = usePager('messages');
  const messages = useQuery(queries.testMessages(pager.cursor));
  return (
    <QueryView query={messages} loading={<RowsLoading rows={3} />}>
      {({ data, page }) =>
        data.length === 0 ? (
          <EmptyState title="No messages yet">
            <p>Point an endpoint at this URL and send a test.</p>
          </EmptyState>
        ) : (
          <>
            <ul className="messages">
              {data.map((message) => (
                <li key={message.id}>
                  <details>
                    <summary>
                      <MessageTitle body={message.body} />
                      <span className="status">
                        <span
                          className="mark"
                          data-tone={message.signatureValid ? 'good' : 'bad'}
                          aria-hidden="true"
                        />
                        {message.signatureValid ? 'Signature valid' : 'Signature invalid'}
                      </span>
                      <span>Answered {message.respondedWith}</span>
                      <RelativeTime iso={message.receivedAt} />
                    </summary>
                    {message.webhookId && (
                      <p>
                        Event <code>{message.webhookId}</code>
                      </p>
                    )}
                    <pre tabIndex={0}>{prettyJson(message.body)}</pre>
                  </details>
                </li>
              ))}
            </ul>
            <Pager page={page} pager={pager} count={data.length} />
          </>
        )
      }
    </QueryView>
  );
}

export function TestReceiverPanel({ mayWrite }: { mayWrite: boolean }) {
  const receiver = useQuery(queries.testReceiver());
  const change = useAction(
    (mode: TestReceiverMode) => unwrap(api.PUT('/test-receiver', { body: { mode } })),
    ['test-receiver'],
  );
  return (
    <section className="panel" aria-labelledby="receiver-title">
      <header>
        <h2 id="receiver-title">Test receiver</h2>
        <p>Keeps the newest 50 messages</p>
      </header>
      <QueryView query={receiver} loading={<RowsLoading rows={2} />}>
        {(data) => (
          <div className="panel-body receiver">
            <div className="secret">
              <span className="eyebrow">Receiver URL</span>
              <code>{data.url}</code>
              <CopyButton value={data.url} label="Copy URL" />
            </div>
            {mayWrite ? (
              <Choice
                legend="How it answers"
                name="receiver-mode"
                value={change.isPending ? change.variables : data.mode}
                options={MODES}
                onValue={(mode) => {
                  change.mutate(mode, {
                    onError: (error) => {
                      toast(toApiError(error).detail, 'problem');
                    },
                  });
                }}
              />
            ) : (
              <p>
                Mode: <strong>{RECEIVER_MODE[data.mode].label}</strong>.{' '}
                {RECEIVER_MODE[data.mode].help}
              </p>
            )}
          </div>
        )}
      </QueryView>
      <Messages />
    </section>
  );
}
