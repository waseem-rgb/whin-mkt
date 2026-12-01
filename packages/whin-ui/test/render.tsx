// Renders a component inside the labels provider, as the app does; labels are short test words.
import { render, type RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { UiLabelsProvider, type UiLabels } from '../src/labels';

export const TEST_LABELS: UiLabels = {
  close: 'Close',
  dismiss: 'Dismiss',
  cancel: 'Cancel',
  loading: 'Loading',
  actions: 'Actions',
  rowActions: 'Actions for {name}',
  selectRow: 'Select {name}',
  selectAll: 'Select all',
  selected: '{count} selected',
  exportCsv: 'Export CSV',
  columns: 'Columns',
  density: 'Compact rows',
  moreFilters: 'More filters',
  listOptions: 'List options',
  showing: 'Showing {shown} of {total}',
  showMore: 'Show {count} more',
  unsavedTitle: 'Discard unsaved changes?',
  unsavedText: 'Your changes are lost if you close now.',
  keepEditing: 'Keep editing',
  discard: 'Discard',
  reference: 'Ref {id}',
  breadcrumbs: 'Breadcrumbs',
  notifications: 'Notifications',
  typeToConfirm: 'Type {value} to confirm',
  addLine: 'Add line',
  removeLine: 'Remove line {number}',
  restricted: 'Restricted · you do not have permission to view this value',
  stepDone: 'done',
  stepCurrent: 'current step',
  pickDate: 'Choose from the calendar',
};

function Wrapper({ children }: { children: ReactNode }) {
  return <UiLabelsProvider labels={TEST_LABELS}>{children}</UiLabelsProvider>;
}

export function renderUi(element: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return render(element, { wrapper: Wrapper, ...options });
}
