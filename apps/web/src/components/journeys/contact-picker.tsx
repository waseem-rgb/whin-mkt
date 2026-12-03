'use client';

import { SearchField } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Contact, ContactPage } from '@/lib/contacts';

/** Finds a contact by name, email or phone (the person's own access applies) and picks one. */
export function ContactPicker(props: { value: Contact | null; onChange: (contact: Contact | null) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Contact[] | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setFound(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      const result = await api<ContactPage>(`/v1/contacts?q=${encodeURIComponent(query.trim())}&limit=8`);
      setFound(result.ok ? result.data.items : []);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div className="journey-picker">
      <SearchField label={t('journeys.test.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
      {found && found.length === 0 && <p className="muted">{t('journeys.enrol.noResults')}</p>}
      {found && found.length > 0 && (
        <ul className="journey-picker-list">
          {found.map((contact) => (
            <li key={contact.id}>
              <button type="button" aria-pressed={props.value?.id === contact.id} onClick={() => props.onChange(contact)}>
                <bdi>{contact.displayName}</bdi>
                {contact.email && (
                  <span className="muted" dir="ltr">
                    {contact.email}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
