import { delay } from 'msw';
import { http, HttpResponse } from 'msw/http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../test/server';
import { ServerStatus } from './serverStatus';
import { serverStatus, transport } from './transport';

const URL_CONFIG = 'http://api.test/api/v1/public/config';
const health = http.get('http://api.test/health', () => HttpResponse.json({ status: 'ok' }));
const errorPage = () =>
  new HttpResponse('<h1>Bad gateway</h1>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('AC-27.4 waking state', () => {
  it('waits for a sleeping server and then repeats a read', async () => {
    let calls = 0;
    const states: string[] = [];
    const stop = serverStatus.subscribe(() => states.push(serverStatus.get().state));
    server.use(
      health,
      http.get(URL_CONFIG, () => {
        calls += 1;
        return calls === 1 ? errorPage() : HttpResponse.json({ demoEnabled: true });
      }),
    );
    const response = await transport(new Request(URL_CONFIG));
    stop();
    expect(response.status).toBe(200);
    expect(calls).toBe(2);
    expect(states).toEqual(['waking', 'ready']);
  });

  it('treats a page that is not JSON and a network error as a sleeping server', async () => {
    let calls = 0;
    server.use(
      health,
      http.get(URL_CONFIG, () => {
        calls += 1;
        if (calls === 1) return HttpResponse.html('<p>Starting</p>');
        return HttpResponse.json({});
      }),
    );
    await transport(new Request(URL_CONFIG));
    serverStatus.reset();
    calls = 5;
    let failed = false;
    server.use(
      http.get(URL_CONFIG, () => {
        if (failed) return HttpResponse.json({});
        failed = true;
        return HttpResponse.error();
      }),
    );
    expect((await transport(new Request(URL_CONFIG))).status).toBe(200);
  });

  it('repeats a read when its answer got lost', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(300));
    let calls = 0;
    server.use(
      health,
      http.get(URL_CONFIG, async () => {
        calls += 1;
        if (calls === 1) await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    expect((await transport(new Request(URL_CONFIG))).status).toBe(200);
    expect(calls).toBe(2);
  });

  it('never repeats a write by itself', async () => {
    let calls = 0;
    server.use(
      health,
      http.post('http://api.test/api/v1/shipments', () => {
        calls += 1;
        return errorPage();
      }),
    );
    const request = new Request('http://api.test/api/v1/shipments', { method: 'POST', body: '{}' });
    await expect(transport(request)).rejects.toMatchObject({ code: 'server-starting' });
    expect(calls).toBe(1);
  });

  it('shows the waking state when the first answer takes longer than 3 seconds', async () => {
    vi.useFakeTimers();
    let answer: (response: Response) => void = () => undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) =>
      input instanceof Request
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.reject(new TypeError('asleep')),
    );
    const pending = transport(new Request(URL_CONFIG));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(serverStatus.get().state).toBe('unknown');
    await vi.advanceTimersByTimeAsync(200);
    expect(serverStatus.get().state).toBe('waking');
    answer(Response.json({}));
    await pending;
    expect(serverStatus.get().state).toBe('ready');
  });

  it('asks every 3 seconds and gives up after 5 minutes', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(() => Promise.resolve(false));
    const status = new ServerStatus(probe);
    status.markWaking();
    status.markWaking();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(probe).toHaveBeenCalledTimes(4);
    const settled = status.settled();
    await vi.advanceTimersByTimeAsync(250_000);
    expect(status.get().state).toBe('waking');
    await vi.advanceTimersByTimeAsync(42_000);
    expect(status.get().state).toBe('unreachable');
    await expect(settled).resolves.toBe(false);
  });
});
