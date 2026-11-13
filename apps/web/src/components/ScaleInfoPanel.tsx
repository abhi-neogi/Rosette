// "About this scale": an expandable panel with the theory behind the generator's choice (data from packages/core).

import type { ScaleInfo } from '@rosette/core';
import { Fragment } from 'react';

import './ScaleInfoPanel.css';

export default function ScaleInfoPanel({ info }: { info: ScaleInfo }) {
  const chords = info.chords && (
    <>
      {info.chords.heading && <p className="si-sub">{info.chords.heading}</p>}
      <div className="si-chords">
        {info.chords.list.map((c) => (
          <span key={c.numeral}>
            <small>{c.numeral}</small>
            <b>{c.name}</b>
          </span>
        ))}
      </div>
    </>
  );
  return (
    <details className="scaleinfo">
      <summary>
        <span className="si-i" aria-hidden="true">
          i
        </span>{' '}
        {info.title}
      </summary>
      <div className="si-body">
        <p>{info.intro}</p>
        {!info.chords?.afterFacts && chords}
        {info.rows.map((r, k) => (
          <Fragment key={k}>
            {r.caption && <p className="si-legend">{r.caption}</p>}
            <div className="si-row">
              {r.notes.map((n, i) => (
                <Fragment key={i}>
                  <span className="si-note">
                    <b>{n.name}</b>
                    <small>{n.degree}</small>
                  </span>
                  {n.step && (
                    <span className="si-step" title={`${n.semitones} semitone${(n.semitones ?? 0) > 1 ? 's' : ''}`}>
                      {n.step}
                    </span>
                  )}
                </Fragment>
              ))}
            </div>
            {k === 0 && info.legend && <p className="si-legend">{info.legend}</p>}
          </Fragment>
        ))}
        <dl className="si-facts">
          {info.facts.map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
        </dl>
        {info.chords?.afterFacts && chords}
      </div>
    </details>
  );
}
