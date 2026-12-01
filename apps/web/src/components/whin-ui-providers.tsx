'use client';

import { ToastProvider, type UiLabels, UiLabelsProvider } from '@whinora/whin-ui';
import { useMemo, type ReactNode } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';

/** The words whin-ui components show on their own, from the translation files. */
export function uiLabels(t: Translate): UiLabels {
  return {
    close: t('ui.close'),
    dismiss: t('ui.dismiss'),
    cancel: t('ui.cancel'),
    loading: t('ui.loading'),
    actions: t('ui.actions'),
    rowActions: t('ui.rowActions'),
    selectRow: t('ui.selectRow'),
    selectAll: t('ui.selectAll'),
    selected: t('ui.selected'),
    exportCsv: t('ui.exportCsv'),
    columns: t('ui.columns'),
    density: t('ui.density'),
    moreFilters: t('ui.moreFilters'),
    listOptions: t('ui.listOptions'),
    showing: t('ui.showing'),
    showMore: t('ui.showMore'),
    unsavedTitle: t('ui.unsavedTitle'),
    unsavedText: t('ui.unsavedText'),
    keepEditing: t('ui.keepEditing'),
    discard: t('ui.discard'),
    reference: t('ui.reference'),
    breadcrumbs: t('ui.breadcrumbs'),
    notifications: t('ui.notifications'),
    pickDate: t('ui.pickDate'),
    typeToConfirm: t('ui.typeToConfirm'),
    addLine: t('ui.addLine'),
    removeLine: t('ui.removeLine'),
    restricted: t('ui.restricted'),
    stepDone: t('ui.stepDone'),
    stepCurrent: t('ui.stepCurrent'),
  };
}

/** whin-ui's labels and the toast region, once for every page. */
export function WhinUiProviders(props: { children: ReactNode }) {
  const { t } = useI18n();
  const labels = useMemo(() => uiLabels(t), [t]);
  return (
    <UiLabelsProvider labels={labels}>
      <ToastProvider>{props.children}</ToastProvider>
    </UiLabelsProvider>
  );
}
