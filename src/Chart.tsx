// The running input cost after each question, both arms on one axis. The table under it carries the same story in
// numbers, and each question can be read by pointing at it or with the arrow keys.

import { useEffect, useRef, useState } from 'react';
import { cents, race } from './recorded.ts';

const HEIGHT = 260;
const EDGE = { top: 18, right: 104, bottom: 30, left: 44 };
const LAST = race.length - 1;
const MOST = race[LAST].off.inputCost;
// The first of 1, 2 or 5 times a power of ten that gives at most 5 steps.
const STEP = [0.005, 0.01, 0.02, 0.05, 0.1].find((step) => MOST / step <= 5) ?? 0.2;
const TOP = Math.ceil(MOST / STEP) * STEP;
const TICKS = Array.from({ length: Math.round(TOP / STEP) + 1 }, (_, index) => index * STEP);
const ARMS = [{ name: 'off', title: 'Caching off' }, { name: 'on', title: 'Caching on' }] as const;

export function Chart({ shown }: { shown: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [read, setRead] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const right = width < 480 ? 84 : EDGE.right;
  const x = (question: number) => EDGE.left + (question / LAST) * (width - EDGE.left - right);
  const y = (cost: number) => HEIGHT - EDGE.bottom - (cost / TOP) * (HEIGHT - EDGE.top - EDGE.bottom);
  const near = (clientX: number) => {
    const at = clientX - box.current!.getBoundingClientRect().left;
    return Math.max(0, Math.min(shown, Math.round(((at - EDGE.left) / (width - EDGE.left - right)) * LAST)));
  };
  const point = read === null ? null : race[Math.min(read, shown)];

  return (
    <figure>
      <figcaption>Running input cost, in US cents</figcaption>
      <div
        ref={box} className="plot" tabIndex={0} role="group"
        aria-label="Chart of the running input cost. Use the left and right arrow keys to read each question."
        onPointerMove={(event) => setRead(near(event.clientX))} onPointerLeave={() => setRead(null)}
        onFocus={() => setRead(shown)} onBlur={() => setRead(null)}
        onKeyDown={(event) => {
          const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (move) {
            event.preventDefault();
            setRead(Math.max(0, Math.min(shown, (read ?? shown) + move)));
          }
        }}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {TICKS.map((tick) => (
            <g key={tick} className="tick">
              <line x1={EDGE.left} x2={width - right} y1={y(tick)} y2={y(tick)} />
              <text x={EDGE.left - 8} y={y(tick) + 4} textAnchor="end">{Number((tick * 100).toFixed(1))}¢</text>
            </g>
          ))}
          {race.map(({ question }) => (
            <text key={question} className="axis" x={x(question)} y={HEIGHT - 8} textAnchor="middle">{question ? `Q${question}` : 'Start'}</text>
          ))}
          {point && <line className="cross" x1={x(point.question)} x2={x(point.question)} y1={EDGE.top} y2={HEIGHT - EDGE.bottom} />}
          {ARMS.map(({ name, title }) => {
            const line = race.slice(0, shown + 1);
            const end = line.at(-1)!;
            return (
              <g key={name} className={name}>
                <polyline points={line.map((each) => `${x(each.question)},${y(each[name].inputCost)}`).join(' ')} />
                {line.map((each) => <circle key={each.question} cx={x(each.question)} cy={y(each[name].inputCost)} r={point === each ? 6 : 4} />)}
                {shown > 0 && <text className="name" x={x(end.question) + 11} y={y(end[name].inputCost) + 4}>{title}</text>}
              </g>
            );
          })}
        </svg>
        {point && point.question > 0 && (
          <div className={`tip ${point.question > 2 ? 'before' : 'after'}`} role="status" style={{ left: x(point.question) }}>
            <strong>After question {point.question}</strong>
            {ARMS.map(({ name, title }) => <span key={name} className={name}><i aria-hidden="true" />{title}: {cents(point[name].inputCost)}</span>)}
          </div>
        )}
      </div>
    </figure>
  );
}
