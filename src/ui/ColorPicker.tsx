import type { CSSProperties } from 'react';
import { COLORS, colorHex, type ColorKey } from '../colors';

/**
 * Выбор цвета кружками (как списки в «Напоминаниях» iPhone).
 * inherit — цвет контейнера: появляется вариант «Как у контейнера» (value = null).
 */
export function ColorPicker({ value, onChange, inherit, label = 'Цвет' }: {
  value: ColorKey | null; onChange: (v: ColorKey | null) => void; inherit?: ColorKey; label?: string;
}) {
  return (
    <div className="color-picker" role="group" aria-label={label}>
      {inherit && (
        <button type="button" className={'color-inherit' + (value == null ? ' is-on' : '')} aria-pressed={value == null} onClick={() => onChange(null)}>
          <i className="color-inherit-dot" style={{ background: colorHex(inherit) }} />Как у контейнера
        </button>
      )}
      <div className="swatches">
        {COLORS.map((c) => (
          <button key={c.key} type="button" className={'swatch' + (value === c.key ? ' is-on' : '')} aria-pressed={value === c.key}
            aria-label={c.label} title={c.label} data-color={c.key} style={{ '--sw': c.hex } as CSSProperties} onClick={() => onChange(c.key)} />
        ))}
      </div>
    </div>
  );
}
