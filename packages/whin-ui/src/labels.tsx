'use client';

// Every word a component shows on its own (Close, Dismiss, "Showing 10 of 64"…) comes from the
// app's translation files through this provider; the components never hard-code text.
import { createContext, useContext, type ReactNode } from 'react';

export type UiLabels = {
  close: string;
  dismiss: string;
  cancel: string;
  loading: string;
  actions: string;
  /** "Actions for {name}" */
  rowActions: string;
  /** "Select {name}" */
  selectRow: string;
  selectAll: string;
  /** "{count} selected" */
  selected: string;
  exportCsv: string;
  columns: string;
  density: string;
  /** The "…" button holding a list's less-used filters */
  moreFilters: string;
  /** The toolbar's "…" on tablets and phones: density, Export CSV and Columns. */
  listOptions: string;
  /** "Showing {shown} of {total}" */
  showing: string;
  /** "Show {count} more" */
  showMore: string;
  unsavedTitle: string;
  unsavedText: string;
  keepEditing: string;
  discard: string;
  /** "Ref {id}" */
  reference: string;
  breadcrumbs: string;
  notifications: string;
  /** "Type {value} to confirm" */
  typeToConfirm: string;
  addLine: string;
  /** "Remove line {number}" */
  removeLine: string;
  restricted: string;
  stepDone: string;
  stepCurrent: string;
  /** The calendar button of a date box: "Choose from the calendar". */
  pickDate: string;
};

const UiLabelsContext = createContext<UiLabels | null>(null);

export function UiLabelsProvider(props: { labels: UiLabels; children: ReactNode }) {
  return <UiLabelsContext.Provider value={props.labels}>{props.children}</UiLabelsContext.Provider>;
}

export function useUiLabels(): UiLabels {
  const labels = useContext(UiLabelsContext);
  if (!labels) throw new Error('whin-ui components need <UiLabelsProvider> around them');
  return labels;
}
