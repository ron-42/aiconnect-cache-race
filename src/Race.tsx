// The recorded race: the same chat on Claude with caching off and on, played question by question, its chart, and the
// table by chat length.

import { useEffect, useState } from 'react';
import { Chart } from './Chart.tsx';
import { cents, date, expiredSaving, five, oneCall, percent, race, range, rows, whole } from './recorded.ts';
import type { Arm } from './recorded.ts';

const LAST = race.length - 1;
const STEP_MS = 1100;

function Column({ title, name, arm }: { title: string; name: 'off' | 'on'; arm: Arm }) {
  return (
    <section className={`arm ${name}`} aria-label={title}>
      <h2><i aria-hidden="true" />{title}</h2>
      <p className="cost" data-testid={`${name}-cost`}>{cents(arm.inputCost)}</p>
      <p className="unit">of input so far</p>
      <dl>
        <div><dt>Input tokens</dt><dd>{whole(arm.inputTokens)}</dd></div>
        <div><dt>Read from cache</dt><dd>{whole(arm.cachedTokens)}</dd></div>
      </dl>
    </section>
  );
}

export function Race() {
  // The finished race shows at load, and the button plays it again from the start.
  const [shown, setShown] = useState(LAST);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) {
      return undefined;
    }
    if (shown === LAST) {
      setPlaying(false);
      return undefined;
    }
    const timer = setTimeout(() => setShown(shown + 1), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, shown]);

  const point = race[shown];
  return (
    <>
      <header>
        <h1>On Claude, the input of the same 5&#8209;question chat costs {percent(five.inputSaving.median)} less with caching on</h1>
        <p className="lead">
          A chat sends the whole conversation again on every model call. With prompt caching, Claude Sonnet 5.6 reads
          the part it has already seen for a twentieth of the input price.
        </p>
      </header>

      <div className="stage">
        <div className="controls">
          <button type="button" disabled={playing} onClick={() => { setShown(0); setPlaying(true); }}>Play the recorded run</button>
          <p role="status">{shown === 0 ? 'Start' : `After question ${shown} of ${LAST}`}</p>
        </div>
        <div className="arms">
          <Column title="Caching off" name="off" arm={point.off} />
          <Column title="Caching on" name="on" arm={point.on} />
        </div>
        <Chart shown={shown} />
        <p className="label">Recorded run, {date}. Claude Sonnet 5.6, Claude API directly. The middle one of {five.repeats} runs by its saving.</p>
      </div>

      <section className="loses">
        <h2>When caching costs more</h2>
        <p>
          A chat that ends after one model call costs {percent(-oneCall!.inputSaving.median)} more input, because writing the
          cache has a price and nothing reads it back.
          {expiredSaving && <> The cache lives 5 minutes. After a 6 minute break before question 3, the saving over 3 questions
            was {percent(expiredSaving.median)}.</>}
        </p>
      </section>

      <section>
        <h2>By chat length</h2>
        <table>
          <thead><tr><th>Questions</th><th>Input cost, off</th><th>Input cost, on</th><th>Input saving</th></tr></thead>
          <tbody>
            {rows.map(({ questions, repeats, off, on, inputSaving }) => (
              <tr key={questions}>
                <td>{questions} <small>{repeats} {repeats === 1 ? 'run' : 'runs'}</small></td>
                <td>{cents(off.inputCost.median)}</td><td>{cents(on.inputCost.median)}</td>
                <td>{range(inputSaving, percent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">
          Median of the runs, with the range in brackets. Input cost only: caching does not make the answers cheaper. One
          model, one docs assistant with two tools, few runs. The requests came from AI Connect 0.1.29. The caching column
          sends the same requests again.
        </p>
      </section>
    </>
  );
}
