'use client';

import { type ReactNode, useId } from 'react';
import { StatusChip, type Tone } from '../components/chips';
import { Icon, type IconName } from '../icons';

/**
 * M05-01: a colour as a hex code with a colour picker beside it. The text box is the real value
 * (typed or pasted, "#1d4ed8"); the picker writes into it. The swatch is never the only cue: the
 * code is always written.
 */
export function ColourField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  help?: string;
  readOnly?: boolean;
  /** The spoken name of the picker ("Pick Primary"). */
  pickerLabel: string;
}) {
  const id = useId();
  const valid = /^#[0-9a-f]{6}$/i.test(props.value);
  const described = [props.help ? `${id}-help` : '', props.error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field mkt-colour-field${props.readOnly ? ' readonly' : ''}`}>
      <label htmlFor={id}>
        {props.label}
        {props.readOnly && <Icon name="lock" />}
      </label>
      <div className="mkt-colour-control">
        <input
          type="color"
          className="mkt-colour-picker"
          aria-label={props.pickerLabel}
          value={valid ? props.value.toLowerCase() : '#000000'}
          disabled={props.readOnly}
          onChange={(event) => props.onChange(event.target.value)}
        />
        <div className="control">
          <input
            id={id}
            dir="ltr"
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            value={props.value}
            readOnly={props.readOnly}
            aria-invalid={props.error ? true : undefined}
            aria-describedby={described}
            onChange={(event) => props.onChange(event.target.value)}
          />
        </div>
      </div>
      {props.error && (
        <p className="error" id={`${id}-error`} role="alert">
          <Icon name="alert" />
          <span>{props.error}</span>
        </p>
      )}
      {props.help && (
        <p className="help" id={`${id}-help`}>
          <Icon name="info" />
          <span>{props.help}</span>
        </p>
      )}
    </div>
  );
}

/**
 * M05-01: one colour pair of a contrast check: a sample ("Aa" in the foreground on the
 * background), the ratio written out, and the level in plain words as a status chip.
 */
export function ContrastRow(props: { label: string; foreground: string; background: string; sample: string; ratioText: string; levelText: string; tone: Tone; detail?: ReactNode; children?: ReactNode }) {
  return (
    <li className="mkt-contrast-row">
      <span className="mkt-contrast-sample" style={{ color: props.foreground, background: props.background }} aria-hidden="true">
        {props.sample}
      </span>
      <div className="mkt-contrast-text">
        <span className="mkt-contrast-label">{props.label}</span>
        <span className="mkt-contrast-ratio">
          <bdi dir="ltr">{props.ratioText}</bdi>
        </span>
        {props.detail && <span className="mkt-contrast-detail">{props.detail}</span>}
      </div>
      <StatusChip tone={props.tone}>{props.levelText}</StatusChip>
      {props.children && <div className="mkt-contrast-extra">{props.children}</div>}
    </li>
  );
}

/**
 * M05-02: one asset in the library grid: its picture (or a file icon), name, a short line and
 * chips. The whole tile is one link or button (40 px+ target), never a click on a picture alone.
 */
export function AssetTile(props: {
  name: string;
  thumbUrl: string | null;
  /** Shown for files without a picture (document, video). */
  icon?: IconName;
  meta?: ReactNode;
  chips?: ReactNode;
  href?: string;
  onSelect?: () => void;
  selected?: boolean;
  /** The link component (Next.js Link). */
  linkAs?: React.ElementType;
  /** Text for the picture (the asset's alt text, or empty when the name already says it). */
  alt?: string;
}) {
  const body = (
    <>
      <span className="mkt-asset-thumb">
        {props.thumbUrl ? <img src={props.thumbUrl} alt={props.alt ?? ''} loading="lazy" /> : <Icon name={props.icon ?? 'document'} size={32} />}
      </span>
      <span className="mkt-asset-name">
        <bdi>{props.name}</bdi>
      </span>
      {props.meta && <span className="mkt-asset-meta">{props.meta}</span>}
    </>
  );
  const Link = props.linkAs ?? 'a';
  return (
    <li className={`mkt-asset-tile${props.selected ? ' is-selected' : ''}`}>
      {props.href ? (
        <Link className="mkt-asset-open" href={props.href}>
          {body}
        </Link>
      ) : (
        <button type="button" className="mkt-asset-open" aria-pressed={props.selected} onClick={props.onSelect}>
          {body}
        </button>
      )}
      {props.chips && <span className="mkt-asset-chips">{props.chips}</span>}
    </li>
  );
}

export function AssetGrid(props: { label: string; children: ReactNode }) {
  return (
    <ul className="mkt-asset-grid" aria-label={props.label}>
      {props.children}
    </ul>
  );
}

export type FolderNode = { id: string; name: string; depth: number; count?: number };

/**
 * M05-02: the folder tree beside the library: "All assets", "Not in a folder", then each folder
 * indented by depth. One is current (aria-current); each is a button.
 */
export function FolderTree(props: { label: string; allLabel: string; noneLabel: string; folders: FolderNode[]; selected: string; onSelect: (id: string) => void; countLabel?: (count: number) => string }) {
  const item = (id: string, name: string, depth: number, count?: number, icon: IconName = 'folder') => (
    <li key={id}>
      <button type="button" className={`mkt-folder${props.selected === id ? ' is-current' : ''}`} aria-current={props.selected === id ? 'true' : undefined} style={{ paddingInlineStart: `calc(var(--sp-2) + ${depth} * var(--sp-4))` }} onClick={() => props.onSelect(id)}>
        <Icon name={icon} size={16} />
        <span className="mkt-folder-name">
          <bdi>{name}</bdi>
        </span>
        {count !== undefined && (
          <span className="mkt-folder-count" aria-label={props.countLabel?.(count)}>
            {count}
          </span>
        )}
      </button>
    </li>
  );
  return (
    <nav aria-label={props.label}>
      <ul className="mkt-folders">
        {item('', props.allLabel, 0, undefined, 'empty')}
        {item('none', props.noneLabel, 0, undefined, 'document')}
        {props.folders.map((folder) => item(folder.id, folder.name, folder.depth, folder.count))}
      </ul>
    </nav>
  );
}
