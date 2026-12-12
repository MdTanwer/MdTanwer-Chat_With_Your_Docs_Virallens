import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SafeMarkdown } from '../SafeMarkdown';

describe('SafeMarkdown', () => {
  afterEach(() => {
    cleanup();
  });

  it('strips dangerous HTML tags and blocks javascript: links', () => {
    const { container } = render(
      <SafeMarkdown
        content={`Hello <script>alert(1)</script><img src="https://evil.test/x.png" /><iframe src="https://evil.test"></iframe> [click](javascript:alert(1)) and [safe](https://example.com)`}
      />
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();

    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://example.com');
    expect(screen.getByText(/click/)).toBeTruthy();
    expect(container.textContent).not.toContain('alert(1)');
  });

  it('renders markdown tables and triggers citation click callbacks', () => {
    const onSelectCitation = vi.fn();

    const { container } = render(
      <SafeMarkdown
        content={`Revenue grew by **15%** [1].\n\n| Year | Revenue |\n| --- | --- |\n| 2025 | \$10M |`}
        onSelectCitation={onSelectCitation}
      />
    );

    expect(container.querySelector('table')).not.toBeNull();
    expect(screen.getByText('2025')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '[1]' }));
    expect(onSelectCitation).toHaveBeenCalledWith(1);
  });
});
