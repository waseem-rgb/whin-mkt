'use client';

import { Button, Modal, SelectField, TextField } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { ACCEPTED_FILES, type AssetDetail, type Folder, folderTree, readBase64 } from '@/lib/content';

/** Most bytes sent (the API checks each type's own limit: images 10 MB, SVG 1 MB, video 15 MB). */
const MAX_BYTES = 15 * 1024 * 1024;

/**
 * M05-02: upload one file: name, brand (Agency members must pick one of theirs), folder and tags.
 * The API checks the file's first bytes and size; its message is shown as it comes.
 */
export function AssetUpload(props: {
  open: boolean;
  onClose: () => void;
  onUploaded: (asset: AssetDetail) => void;
  brands: { id: string; name: string }[];
  folders: Folder[];
  folderId: string;
  brandRequired: boolean;
}) {
  const { t } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [brandId, setBrandId] = useState(props.brandRequired ? (props.brands[0]?.id ?? '') : '');
  const [folderId, setFolderId] = useState(props.folderId && props.folderId !== 'none' ? props.folderId : '');
  const [tags, setTags] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function pick(next: File | null) {
    setFile(next);
    setProblem(null);
    if (next && !name) setName(next.name.replace(/\.[^.]*$/, ''));
  }

  async function send() {
    if (!file) {
      setErrors({ content: t('content.upload.chooseFile') });
      return;
    }
    if (file.size > MAX_BYTES) {
      setProblem(t('content.upload.tooLarge'));
      return;
    }
    setBusy(true);
    setErrors({});
    setProblem(null);
    const result = await api<AssetDetail>('/v1/assets', {
      method: 'POST',
      body: {
        fileName: file.name,
        content: await readBase64(file),
        name: name.trim() || undefined,
        brandId: brandId || null,
        folderId: folderId || null,
        tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('content.loadFailed'));
      return;
    }
    setFile(null);
    setName('');
    setTags('');
    props.onUploaded(result.data);
  }

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('content.upload.title')}
      description={t('content.upload.limits')}
      footer={
        <>
          <Button onClick={props.onClose} disabled={busy}>
            {t('content.cancel')}
          </Button>
          <Button variant="primary" icon="upload" onClick={() => void send()} loading={busy}>
            {t('content.upload.send')}
          </Button>
        </>
      }
    >
      <div className="content-form">
        <label className="content-drop">
          <span className="content-drop-title">{file ? file.name : t('content.upload.choose')}</span>
          <span className="content-muted">{t('content.upload.types')}</span>
          <input type="file" accept={ACCEPTED_FILES} aria-label={t('content.upload.choose')} onChange={(event) => pick(event.target.files?.[0] ?? null)} />
        </label>
        {errors.content && (
          <p className="field-error" role="alert">
            {errors.content}
          </p>
        )}
        <TextField label={t('content.field.name')} value={name} maxLength={120} error={errors.name} onChange={(event) => setName(event.target.value)} />
        <SelectField
          label={t('content.field.brand')}
          value={brandId}
          required={props.brandRequired}
          error={errors.brandId}
          options={[...(props.brandRequired ? [] : [{ value: '', label: t('content.allBrands') }]), ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
          onChange={(event) => setBrandId(event.target.value)}
        />
        <SelectField
          label={t('content.field.folder')}
          value={folderId}
          error={errors.folderId}
          options={[{ value: '', label: t('content.folder.none') }, ...folderTree(props.folders).map(({ folder, depth }) => ({ value: folder.id, label: `${'— '.repeat(depth)}${folder.name}` }))]}
          onChange={(event) => setFolderId(event.target.value)}
        />
        <TextField label={t('content.field.tags')} help={t('content.field.tagsHelp')} value={tags} error={errors.tags} onChange={(event) => setTags(event.target.value)} />
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}
