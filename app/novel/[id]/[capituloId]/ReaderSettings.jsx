"use client";

import { DEFAULT_PREFS, FONT_SIZE, LINE_HEIGHT } from "@/lib/readerStorage";

const WIDTH_OPTIONS = [
  ["narrow", "Estrecho"],
  ["medium", "Medio"],
  ["wide", "Ancho"],
];
const THEME_OPTIONS = [
  ["dark", "Oscuro"],
  ["light", "Claro"],
];

function Stepper({ label, value, display, onDec, onInc, decDisabled, incDisabled }) {
  return (
    <div className="rd-setting">
      <span className="rd-setting-label">{label}</span>
      <div className="rd-stepper">
        <button type="button" onClick={onDec} disabled={decDisabled} aria-label={`Reducir ${label.toLowerCase()}`}>
          −
        </button>
        <output aria-live="polite" aria-label={label}>
          {display ?? value}
        </output>
        <button type="button" onClick={onInc} disabled={incDisabled} aria-label={`Aumentar ${label.toLowerCase()}`}>
          +
        </button>
      </div>
    </div>
  );
}

function Segmented({ label, options, value, onChange }) {
  return (
    <div className="rd-setting">
      <span className="rd-setting-label">{label}</span>
      <div className="rd-segmented" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function ReaderSettings({ prefs, onChange, panelRef }) {
  const lh = Math.round(prefs.lineHeight * 10) / 10;
  return (
    <div className="rd-settings" role="dialog" aria-label="Preferencias de lectura" ref={panelRef}>
      <Stepper
        label="Tamaño de letra"
        value={prefs.fontSize}
        display={`${prefs.fontSize}px`}
        onDec={() => onChange({ fontSize: prefs.fontSize - FONT_SIZE.step })}
        onInc={() => onChange({ fontSize: prefs.fontSize + FONT_SIZE.step })}
        decDisabled={prefs.fontSize <= FONT_SIZE.min}
        incDisabled={prefs.fontSize >= FONT_SIZE.max}
      />
      <Stepper
        label="Interlineado"
        value={lh}
        display={lh.toFixed(1)}
        onDec={() => onChange({ lineHeight: lh - LINE_HEIGHT.step })}
        onInc={() => onChange({ lineHeight: lh + LINE_HEIGHT.step })}
        decDisabled={lh <= LINE_HEIGHT.min}
        incDisabled={lh >= LINE_HEIGHT.max}
      />
      <Segmented
        label="Ancho de lectura"
        options={WIDTH_OPTIONS}
        value={prefs.width}
        onChange={(width) => onChange({ width })}
      />
      <Segmented
        label="Tema"
        options={THEME_OPTIONS}
        value={prefs.theme}
        onChange={(theme) => onChange({ theme })}
      />
      <button
        type="button"
        className="rd-link-btn rd-settings-reset"
        onClick={() =>
          onChange({
            fontSize: DEFAULT_PREFS.fontSize,
            lineHeight: DEFAULT_PREFS.lineHeight,
            width: DEFAULT_PREFS.width,
            theme: DEFAULT_PREFS.theme,
          })
        }
      >
        Restablecer valores
      </button>
    </div>
  );
}
