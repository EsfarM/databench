import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PlanDiffPage } from './PlanDiffPage';
import { RECOMMENDED_EXPLAIN_COMMAND } from './planInputParser';

describe('PlanDiffPage zero-trust UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays the privacy badge, renders default sample diff metrics, and makes zero network requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();

    render(<PlanDiffPage />);

    // Zero-trust privacy badge
    expect(
      screen.getByText('100% Local in Browser - No plan data leaves your device')
    ).toBeInTheDocument();

    // Sample 1 metrics & transitions rendered immediately
    expect(screen.getByText(/43\.96x faster/)).toBeInTheDocument();
    expect(screen.getByText('Disk sort eliminated')).toBeInTheDocument();
    expect(screen.getByText('Seq Scan -> Index Only Scan')).toBeInTheDocument();

    // Switch to Sample 2 (Row Estimate Misprediction -> Hash Join)
    await user.click(
      screen.getByRole('button', {
        name: /Row Estimate Misprediction \(Nested Loop\) -> Hash Join/i,
      })
    );

    expect(screen.getByText(/7\.36x faster/)).toBeInTheDocument();
    expect(screen.getByText('Nested Loop -> Hash Join')).toBeInTheDocument();
    expect(screen.getAllByText('Est off 160x').length).toBeGreaterThanOrEqual(1);

    // Zero network requests triggered during all local interactions
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows inline validation error with Copy EXPLAIN Command helper when plain-text EXPLAIN is pasted', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<PlanDiffPage />);

    const textareaA = screen.getByLabelText('Plan A EXPLAIN JSON input');
    await user.clear(textareaA);
    await user.type(
      textareaA,
      'Seq Scan on orders (cost=0.00..1500.00 rows=500 width=24) (actual time=0.02..14.50 rows=500 loops=1)'
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/plain-text EXPLAIN/i);

    const copyBtn = within(alert).getByRole('button', {
      name: /Copy EXPLAIN Command/i,
    });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith(RECOMMENDED_EXPLAIN_COMMAND);
  });

  it('opens PR Markdown preview modal, toggles SQL details checkbox, and copies Markdown', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<PlanDiffPage />);

    // Open PR Markdown modal
    await user.click(
      screen.getByRole('button', { name: /^Copy PR Markdown$/i })
    );

    const dialog = screen.getByRole('dialog');
    const preview = within(dialog).getByTestId('pr-markdown-preview');

    expect(preview).toHaveTextContent('| **Execution Time** | 184.62 ms | 4.20 ms |');
    expect(preview).toHaveTextContent('<details>');

    // Uncheck "Include SQL snippets"
    const checkbox = within(dialog).getByRole('checkbox');
    await user.click(checkbox);
    expect(preview.textContent).not.toContain('<details>');

    // Copy Markdown
    await user.click(
      within(dialog).getByRole('button', { name: /Copy Markdown/i })
    );
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('| **Execution Time** |');
  });

  it('handles structurally malformed Plan JSON inline without crashing the page', async () => {
    const user = userEvent.setup();
    render(<PlanDiffPage />);

    const textareaA = screen.getByLabelText('Plan A EXPLAIN JSON input');
    await user.clear(textareaA);
    await user.paste('{"Plan":{"Node Type":"X","Plans":"oops"}}');

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Plan/i);
    expect(
      screen.getByText('100% Local in Browser - No plan data leaves your device')
    ).toBeInTheDocument();
  });
});
