import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CAPTION_SIZE_RANGE, FONT_SIZE_RANGE, getConfig, readSize, subscribeConfig, type SizeSettings } from '../model/config';
import { TYPOGRAPHY } from '../model/typography';
import { resetSizes, runConfigCommand, saveSizes } from '../store/configFile';
import { Icons, Popover } from './controls';
import { MOD } from './Toolbar';

/** One number sets every key of its row: body text and ### have the same size. */
const ROWS: { label: string; mark: string; keys: (keyof SizeSettings)[]; usual: number; title: string }[] = [
  { label: '대제목', mark: '#', keys: ['heading1'], usual: TYPOGRAPHY.h1, title: '표지 제목, 섹션 제목, #' },
  { label: '제목', mark: '##', keys: ['heading2'], usual: TYPOGRAPHY.h2, title: '슬라이드 제목, ##' },
  { label: '본문 및 소제목', mark: '###', keys: ['bodySize', 'heading3'], usual: TYPOGRAPHY.body, title: '본문, 부제, 표, 도형 글자, ###' },
  { label: '캡션', mark: '', keys: ['captionSize'], usual: TYPOGRAPHY.caption, title: '캡션, 출처, 페이지 번호' },
];

/** Settings of the app (not of one presentation): the default text sizes, kept in config.txt. */
export function SettingsButton() {
  return <Popover title="설정: 기본 글자 크기" className="settings-btn" button={Icons.gear}>{(close) => <Panel close={close} />}</Popover>;
}

function Panel({ close }: { close: () => void }) {
  const config = useSyncExternalStore(subscribeConfig, getConfig);
  const usual = ROWS.every((r) => r.keys.every((k) => config[k] === r.usual));
  return (
    <div className="settings-panel">
      <div className="settings-head">기본 글자 크기</div>
      {ROWS.map((r) => <SizeRow key={r.label} row={r} value={config[r.keys[0]]} />)}
      <p>새 발표와 새로 추가하는 내용에 적용됩니다. 이미 만든 내용은 바뀌지 않습니다.</p>
      <button type="button" className="settings-reset" disabled={usual} onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); void resetSizes(); }}>기본값으로 되돌리기</button>
      <div className="menu" onClick={close}>
        <div className="menu-item" onClick={() => runConfigCommand('open')}>설정 파일 열기<span className="menu-kbd">{MOD},</span></div>
        <div className="menu-item" onClick={() => runConfigCommand('reload')}>설정 파일 다시 적용<span className="menu-kbd">{MOD}⇧,</span></div>
      </div>
    </div>
  );
}

function SizeRow({ row, value }: { row: (typeof ROWS)[number]; value: number }) {
  const [text, setText] = useState(String(value));
  const latest = useRef({ text, value }); latest.current = { text, value };
  useEffect(() => { setText(String(value)); }, [value]);
  const key = row.keys[0], size = readSize(text, key), [min, max] = key === 'captionSize' ? CAPTION_SIZE_RANGE : FONT_SIZE_RANGE;
  /** Enter, leaving the field or closing the popover: a valid new number is saved, anything else is put back. */
  const save = () => {
    const now = latest.current, n = readSize(now.text, key);
    if (n === null) { setText(String(now.value)); return; }
    setText(String(n));
    if (n === now.value) return;
    latest.current = { text: String(n), value: n }; // Enter and then leaving the field: once
    void saveSizes(Object.fromEntries(row.keys.map((k) => [k, n]))).then((ok) => { if (!ok) setText(String(now.value)); });
  };
  useEffect(() => () => save(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="settings-row" title={row.title}>
      <span>{row.label}{row.mark && <code>{row.mark}</code>}</span>
      <input inputMode="decimal" data-size={key} aria-label={row.label} aria-invalid={size === null} value={text} spellCheck={false}
        onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ''))} onFocus={(e) => e.target.select()} onBlur={save}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') save(); else if (e.key === 'Escape') { setText(String(value)); latest.current.text = String(value); (e.target as HTMLElement).blur(); } }} />
      <span className="settings-unit">px</span>
      {size === null && <span className="settings-error" role="alert">{min}~{max} 사이의 숫자</span>}
    </label>
  );
}
