import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { buttonClass } from './buttons';
import { HistoryList, Stepper, TaskList, TaskRow, WorkletTile } from './process';
import { Amount, Breadcrumbs, FactList, PageHeader, ProfileHeader } from './page';
import { EmptyState, ErrorState, NoPermission, NoResults, OfflineNotice, Skeleton } from './states';
import { StatusChip } from './chips';

describe('system states (handbook §9)', () => {
  it('empty: a glyph in a soft circle, a title, one sentence and one action', () => {
    const { container } = renderUi(
      <EmptyState
        title="No invoices yet"
        text="Invoices you create appear here."
        action={
          <a className={buttonClass('primary')} href="/sales/invoices/new">
            New invoice
          </a>
        }
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'No invoices yet' })).toBeInTheDocument();
    expect(container.querySelector('.state-glyph svg')).toHaveClass('lucide-folder-open');
    expect(screen.getByRole('link', { name: 'New invoice' })).toHaveClass('btn-primary');
  });

  it('no results: offers Clear search', () => {
    const onClear = vi.fn();
    renderUi(
      <NoResults
        title="No customer matches “Zed”"
        text="Check the spelling or clear the search."
        clearLabel="Clear search"
        onClear={onClear}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('error: shows "Ref <request id>" inside the sentence and offers Try again', () => {
    const onRetry = vi.fn();
    const { container } = renderUi(
      <ErrorState
        title="We couldn't load the invoices"
        text="Your data is safe. {ref}. Try again, or contact support if this continues."
        requestId="8f2c-41"
        retryLabel="Try again"
        onRetry={onRetry}
      />,
    );
    expect(container.querySelector('.state-text')).toHaveTextContent(
      'Your data is safe. Ref 8f2c-41. Try again, or contact support if this continues.',
    );
    expect(screen.getByText('Ref 8f2c-41')).toHaveClass('ltr');
    expect(container.querySelector('.state')).toHaveClass('state-error');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('error: puts the reference after the message when there is no {ref}; offline has its own glyph', () => {
    const { container } = renderUi(
      <ErrorState title="You're offline" text="Check your connection." requestId="ab12" offline />,
    );
    expect(container.querySelector('.state-text')).toHaveTextContent(
      'Check your connection. Ref ab12',
    );
    expect(container.querySelector('.state-glyph svg')).toHaveClass('lucide-wifi-off');
    expect(container.querySelector('.state')).not.toHaveClass('state-error');
  });

  it('no permission: a lock, who to ask, and Back to Home, as the page title', () => {
    const { container } = renderUi(
      <NoPermission
        titleAs="h1"
        title="You don't have access to this page"
        text="Ask your company's Owner if you need it."
        action={<a href="/">Back to Home</a>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access");
    expect(container.querySelector('.state-glyph svg')).toHaveClass('lucide-lock');
  });

  it('loading: grey lines with a hidden "Loading" for screen readers', () => {
    const { container } = renderUi(<Skeleton lines={3} blocks={1} />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Loading')).toHaveClass('sr-only');
    expect(container.querySelectorAll('.skeleton-line')).toHaveLength(3);
    expect(container.querySelectorAll('.skeleton-block')).toHaveLength(1);
  });
});

describe('stepper, history, task rows and tiles', () => {
  it('marks done steps with a check and the current step', () => {
    renderUi(
      <Stepper
        label="Approval route"
        current={1}
        steps={[
          { id: 'submitted', label: 'Submitted' },
          { id: 'accountant', label: 'Accountant' },
          { id: 'owner', label: 'Owner' },
        ]}
      />,
    );
    const steps = screen.getAllByRole('listitem');
    expect(steps[0]).toHaveClass('done');
    expect(steps[0]).toHaveTextContent('Submitteddone');
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(steps[2]).toHaveClass('future');
    expect(steps[2]).toHaveTextContent('3Owner');
  });

  it('lists who did what and when', () => {
    renderUi(
      <HistoryList
        entries={[
          { id: '1', who: 'Omar', what: 'Submitted', when: '3 Nov 2026', comment: 'October rent' },
        ]}
      />,
    );
    expect(screen.getByRole('listitem')).toHaveTextContent(
      'Omar · Submitted3 Nov 2026October rent',
    );
  });

  it('a task row is a link with a chevron, or holds inline actions', () => {
    renderUi(
      <TaskList>
        <TaskRow
          icon="journals"
          hue="violet"
          title="Journal approval"
          subject="JE-2026-00012"
          href="/inbox/1"
        />
        <TaskRow
          icon="bills"
          hue="amber"
          title="Bill approval"
          subject="BILL-0042"
          chip={<StatusChip tone="warning">4 d</StatusChip>}
          actions={<button type="button">Approve</button>}
          chevron
        />
      </TaskList>,
    );
    const link = screen.getByRole('link', { name: /Journal approval · JE-2026-00012/ });
    expect(link).toHaveClass('task-row');
    expect(link.querySelector('.icon-dir')).not.toBeNull();
    const second = screen.getByRole('button', { name: 'Approve' }).closest('.task-row')!;
    expect(second.tagName).toBe('DIV');
    expect(second.querySelector('.icon-dir')).not.toBeNull();
  });

  it('a worklet tile is an app with its hint', () => {
    renderUi(
      <WorkletTile
        icon="invoices"
        hue="amber"
        name="Invoices"
        hint="Bill your customers"
        href="/sales/invoices"
      />,
    );
    const tile = screen.getByRole('link', { name: /Invoices/ });
    expect(tile).toHaveClass('worklet');
    expect(tile).toHaveTextContent('Bill your customers');
  });
});

describe('page header, breadcrumbs, profile and money', () => {
  it('has breadcrumbs, one H1 with a count, a subtitle and the actions', () => {
    renderUi(
      <PageHeader
        title="Invoices"
        count={57}
        subtitle="Bill your customers"
        breadcrumbs={[{ label: 'Sales', href: '/sales' }, { label: 'Invoices' }]}
        actions={<button type="button">New invoice</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Invoices' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Breadcrumbs' });
    expect(nav.querySelector('a')).toHaveAttribute('href', '/sales');
    expect(screen.getAllByText('Invoices')[0]).toHaveAttribute('aria-current', 'page');
    expect(nav.querySelector('svg')).toHaveClass('icon-dir');
    expect(screen.getByText('57')).toHaveClass('badge');
  });

  it('uses the app link component when given', () => {
    function AppLink(props: { href: string; children: React.ReactNode }) {
      return (
        <a data-app-link href={props.href}>
          {props.children}
        </a>
      );
    }
    renderUi(
      <Breadcrumbs
        linkAs={AppLink}
        items={[{ label: 'Home', href: '/' }, { label: 'Customers' }]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('data-app-link');
  });

  it('shows a profile header with facts', () => {
    renderUi(
      <ProfileHeader
        avatar={<span>AT</span>}
        name="Al Noor Trading LLC"
        subtitle="Customer · Dubai"
        facts={[{ id: 'trn', icon: 'document', value: '100234567800003', ltr: true }]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Al Noor Trading LLC' })).toHaveClass(
      'card',
      'profile-header',
    );
    expect(screen.getByText('100234567800003')).toHaveClass('ltr');
  });

  it("keeps a profile header's actions together, so on phones they move under the name", () => {
    renderUi(
      <ProfileHeader
        avatar={<span>VAT</span>}
        name="Standard rated 5% VAT on sales"
        actions={<button type="button">Edit</button>}
      />,
    );
    const actions = screen.getByRole('button', { name: 'Edit' }).parentElement!;
    expect(actions).toHaveClass('profile-actions');
    expect(actions.previousElementSibling).toHaveClass('profile-main');
  });

  it('shows an em dash for an empty fact', () => {
    renderUi(
      <FactList
        facts={[
          { id: 'a', label: 'Manager' },
          { id: 'b', label: 'Location', value: 'Pune' },
        ]}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Pune')).toBeInTheDocument();
  });

  it('shows amounts as sent, with the currency, and negatives in red or brackets', () => {
    const { container } = renderUi(
      <>
        <Amount value="12,500.00" currency="AED" />
        <Amount value="-250.000" currency="KWD" />
        <Amount value="-250.00" currency="AED" brackets />
      </>,
    );
    const [plain, negative, report] = container.querySelectorAll('.money');
    expect(plain).toHaveClass('num', 'ltr');
    expect(plain).toHaveTextContent('AED12,500.00');
    expect(negative).toHaveClass('negative');
    expect(report).toHaveTextContent('(250.00)');
    expect(report).not.toHaveClass('negative');
  });
});

describe('offline state (handbook §9)', () => {
  it('shows the strip only while the browser is offline', async () => {
    const { act } = await import('@testing-library/react');
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    renderUi(<OfflineNotice title="You're offline" text="Changes can't be saved yet." />);
    expect(screen.queryByText("You're offline")).not.toBeInTheDocument();
    onLine.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toHaveTextContent("You're offline");
    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText("You're offline")).not.toBeInTheDocument();
    onLine.mockRestore();
  });
});
