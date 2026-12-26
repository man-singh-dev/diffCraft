import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { ApiWaking, ApiWakingView } = await import('./api-waking.js');

describe('ApiWaking', () => {
  it('starts by saying the server is waking up, not that it failed', () => {
    const html = renderToStaticMarkup(<ApiWaking reason="This operation was aborted" />);
    expect(html).toContain('Waking up the server');
    expect(html).not.toContain('Unreachable');
    expect(html).not.toContain('aborted');
  });

  it('shows the failure and its reason after giving up', () => {
    const html = renderToStaticMarkup(<ApiWakingView gaveUp reason="HTTP 503" />);
    expect(html).toContain('Unreachable');
    expect(html).toContain('HTTP 503');
  });
});
